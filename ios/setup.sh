#!/bin/sh
# Prepares what the Xcode project needs, in ios/build (not in git): Stockfish for the iPhone and the
# simulator, and the chess code shared with the website. Run it with `bun run ios`, again after
# changing anything in packages/core, packages/web or ios/bridge. Stockfish is built only once.
set -eu
cd "$(dirname "$0")"

# A new version also needs a new ENGINE_ID in bridge/main.ts.
VERSION=sf_19
SOURCE_SHA256=519b653d0d1ffb96531d982ccbe5c6a19425e8388e0e3c2f70f34b424ab32d76
NET_SHA256=1a298aa575a085434d29027978dc36867fe9c5bcea9376654b7a8eba1e52dfc2
NET=nn-$(echo "$NET_SHA256" | cut -c1-12).nnue # Stockfish names its networks this way

mkdir -p build
bun build bridge/main.ts --target=browser --format=iife --minify --outfile=build/core.js

fetch() { # address, file, checksum
  [ -f "$2" ] || { echo "Downloading $(basename "$2")"; curl -fL --retry 3 -o "$2.part" "$1"; mv "$2.part" "$2"; }
  echo "$3  $2" | shasum -a 256 -c - >/dev/null || { echo "$2 isn't the expected file. Delete it and try again." >&2; exit 1; }
}

# Changes when anything the engine is built from does.
stamp=$(cat setup.sh Engine/* | shasum -a 256)
if [ "$(cat build/stamp 2>/dev/null || true)" = "$stamp" ]; then
  echo "Ready. Stockfish was built before."
  exit
fi

fetch "https://codeload.github.com/official-stockfish/Stockfish/tar.gz/refs/tags/$VERSION" "build/$VERSION.tar.gz" "$SOURCE_SHA256"
fetch "https://tests.stockfishchess.org/api/nn/$NET" "build/$NET" "$NET_SHA256"
rm -rf build/stockfish
mkdir build/stockfish
tar -xzf "build/$VERSION.tar.gz" -C build/stockfish --strip-components 1

root=$PWD
src=$root/build/stockfish/src
clang=$(xcrun --find clang++)
export root src clang

# The flags of Stockfish's own Makefile for ARCH=armv8-dotprod, which every iPhone with iOS 26 can run.
compile() { # sdk, target
  out=$root/build/$1
  sdk=$(xcrun --sdk "$1" --show-sdk-path)
  target=$2
  export out sdk target
  rm -rf "$out"
  mkdir -p "$out/o"
  echo "Building Stockfish for $1"
  # Everything but its main() and the parts for other computers. engine.cpp replaces main().
  find "$src" "$root/Engine" -name '*.cpp' ! -name main.cpp ! -path '*/universal/*' -print0 |
    xargs -0 -n 1 -P "$(sysctl -n hw.ncpu)" sh -c '
      cd "$root/build" # where the network is
      name=$(echo "${1#"$root/"}" | tr / _)
      "$clang" -isysroot "$sdk" -target "$target" -std=c++17 -O3 -fno-exceptions -DNDEBUG -DIS_64BIT -DUSE_POPCNT \
        -DUSE_NEON=8 -DUSE_NEON_DOTPROD -march=armv8.2-a+dotprod -DARCH=armv8-dotprod \
        -I"$src" -I"$root/Engine" -c "$1" -o "$out/o/$name.o"' sh
  xcrun libtool -static -o "$out/libstockfish.a" "$out"/o/*.o
  rm -rf "$out/o"
}
compile iphoneos arm64-apple-ios26.0
compile iphonesimulator arm64-apple-ios26.0-simulator

echo "$stamp" >build/stamp
echo "Ready. Open ios/Postblunder.xcodeproj in Xcode."
