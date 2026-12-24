#!/bin/sh
# Sets up Postblunder on this computer: finds out what's missing, shows the commands that install
# it, and runs them only after you agree.
#
#   ./setup.sh             ask before each step
#   ./setup.sh --dry-run   only show what it would do
#   ./setup.sh --yes       agree to everything, except the large puzzle download
set -u
cd "$(dirname "$0")" || exit 1

DRY_RUN=0
YES=0
for arg in "$@"; do
  case $arg in
    --dry-run) DRY_RUN=1 ;;
    --yes | -y) YES=1 ;;
    --help | -h) sed -n '2,7s/^# \{0,1\}//p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (see --help)" >&2; exit 2 ;;
  esac
done

have() { command -v "$1" >/dev/null 2>&1; }

# Asks a yes/no question. Anything but yes, including no answer at all, means no.
ask() {
  printf '%s [y/N] ' "$1"
  answer=
  read -r answer || echo
  case $answer in [Yy] | [Yy][Ee][Ss]) return 0 ;; *) return 1 ;; esac
}
agree() { if [ "$YES" = 1 ]; then return 0; fi; ask "$1"; }

run() {
  echo "\$ $1"
  sh -c "$1"
}

# ---- What kind of computer is this? ----
OS_RELEASE=${SETUP_OS_RELEASE:-/etc/os-release}
PLATFORM=unknown
NAME=$(uname -s)
case $NAME in
  Darwin) PLATFORM=macos NAME=macOS ;;
  Linux)
    if [ -r "$OS_RELEASE" ]; then
      ids=$(. "$OS_RELEASE" && echo "${ID:-} ${ID_LIKE:-}")
      NAME=$(. "$OS_RELEASE" && echo "${PRETTY_NAME:-Linux}")
      # Derived systems (Mint, Manjaro, ...) name the one they come from in ID_LIKE.
      for id in $ids; do
        case $id in
          arch) PLATFORM=arch ;;
          debian | ubuntu) PLATFORM=debian ;;
          fedora) PLATFORM=fedora ;;
          *) continue ;;
        esac
        break
      done
    fi
    ;;
  MINGW* | MSYS* | CYGWIN*)
    echo "On Windows, run this inside WSL: https://learn.microsoft.com/windows/wsl/install" >&2
    exit 1
    ;;
esac
echo "This computer: $NAME"

# The official Bun installer puts it here, which a shell opened earlier doesn't know yet.
if ! have bun && [ -x "$HOME/.bun/bin/bun" ]; then PATH="$HOME/.bun/bin:$PATH"; fi

# Debian and Ubuntu put Stockfish in a folder that isn't always on the PATH.
GAMES_DIR=${SETUP_GAMES_DIR:-/usr/games}
PATH_HINT=
find_stockfish() {
  if have stockfish; then return 0; fi
  if [ -x "$GAMES_DIR/stockfish" ]; then PATH_HINT=$GAMES_DIR; return 0; fi
  return 1
}

# ---- What's missing? ----
MISSING=
check() {
  if [ "$1" = stockfish ]; then find_stockfish; else have "$1"; fi
}
for tool in bun stockfish zstd; do
  if check "$tool"; then echo "  found    $tool"; else echo "  missing  $tool"; MISSING="$MISSING $tool"; fi
done
missing() { case " $MISSING " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

# ---- Which commands install it? One per line. ----
SUDO=
if [ "$(id -u)" != 0 ]; then SUDO='sudo '; fi
COMMANDS=
add() { COMMANDS="$COMMANDS$1
"; }
BUN_INSTALLER='curl -fsSL https://bun.sh/install | bash'

if [ -n "$MISSING" ]; then
  packages=
  case $PLATFORM in
    macos)
      if ! have brew; then
        echo "Install Homebrew first (https://brew.sh), then run this again." >&2
        exit 1
      fi
      for tool in $MISSING; do
        if [ "$tool" = bun ]; then packages="$packages oven-sh/bun/bun"; else packages="$packages $tool"; fi
      done
      add "brew install$packages"
      ;;
    arch)
      if missing bun; then packages="$packages bun"; fi
      if missing zstd; then packages="$packages zstd"; fi
      if [ -n "$packages" ]; then add "${SUDO}pacman -S --needed$packages"; fi
      if missing stockfish; then
        if have paru; then add 'paru -S stockfish'
        elif have yay; then add 'yay -S stockfish'
        else
          echo "Stockfish is in the AUR. Install it with an AUR helper (paru or yay), or from https://stockfishchess.org/download/, then run this again." >&2
          exit 1
        fi
      fi
      ;;
    debian | fedora)
      if missing stockfish; then packages="$packages stockfish"; fi
      if missing zstd; then packages="$packages zstd"; fi
      if missing bun; then
        # What Bun's installer needs.
        for tool in curl unzip bash; do if ! have "$tool"; then packages="$packages $tool"; fi; done
      fi
      if [ -n "$packages" ]; then
        if [ "$PLATFORM" = debian ]; then
          add "${SUDO}apt-get update"
          add "${SUDO}apt-get install -y$packages"
        else
          add "${SUDO}dnf install -y$packages"
        fi
      fi
      if missing bun; then add "$BUN_INSTALLER"; fi
      ;;
    *)
      echo "This script doesn't know how to install programs on this system. Install these yourself, then run it again:" >&2
      if missing bun; then echo "  Bun: https://bun.sh" >&2; fi
      if missing stockfish; then echo "  Stockfish: https://stockfishchess.org/download/" >&2; fi
      if missing zstd; then echo "  zstd: https://github.com/facebook/zstd" >&2; fi
      exit 1
      ;;
  esac

  echo
  echo "To install what's missing, this will run:"
  printf '%s' "$COMMANDS" | sed 's/^/  /'
  if [ "$DRY_RUN" = 0 ]; then
    if ! agree "Run these commands?"; then echo "Nothing was installed."; exit 1; fi
    # Read from a separate input, so the commands can still ask their own questions.
    while IFS= read -r command <&3; do
      if [ -z "$command" ]; then continue; fi
      if ! run "$command"; then echo "That command failed. Fix the problem above, then run this again." >&2; exit 1; fi
    done 3<<END
$COMMANDS
END
    if [ -x "$HOME/.bun/bin/bun" ]; then PATH="$HOME/.bun/bin:$PATH"; fi
    for tool in $MISSING; do
      if ! check "$tool"; then echo "$tool still can't be found. Open a new terminal and run this again." >&2; exit 1; fi
    done
  fi
fi

# ---- The app itself ----
echo
echo "To set up the app, this will run:"
echo "  bun install"
echo "  bun run build"
if [ "$DRY_RUN" = 0 ]; then
  if ! agree "Run these commands?"; then echo "Stopped before setting up the app."; exit 1; fi
  for command in 'bun install' 'bun run build'; do
    if ! run "$command"; then echo "That command failed. Fix the problem above, then run this again." >&2; exit 1; fi
  done
fi

if [ ! -e "${CHESS_DATA_DIR:-.data}/puzzles.db" ]; then
  echo
  echo "Puzzles are optional: a download of a few hundred MB, about 1.2 GB on disk once imported."
  if [ "$DRY_RUN" = 1 ]; then echo "It would ask before running: bun run import-puzzles"
  elif [ "$YES" = 1 ]; then echo "To get them: bun run import-puzzles"
  elif ask "Download them now?"; then run 'bun run import-puzzles' || echo "The puzzles weren't imported. Try again with: bun run import-puzzles" >&2
  else echo "To get them later: bun run import-puzzles"; fi
fi

if [ "$DRY_RUN" = 1 ]; then echo; echo "Dry run: nothing was changed."; exit 0; fi
echo
echo "Done. Start the app with:"
if [ -n "$PATH_HINT" ]; then echo "  PATH=\"\$PATH:$PATH_HINT\" bun run app   # Stockfish is in $PATH_HINT, which isn't on your PATH"
else echo "  bun run app"; fi
echo "Then open http://localhost:4321"
