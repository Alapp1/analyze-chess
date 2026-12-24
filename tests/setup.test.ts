// setup.sh on made-up computers: every program it could run is a stand-in that writes down its
// arguments, so nothing is ever installed.
import { expect, test } from 'bun:test';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(import.meta.dir, '..', 'setup.sh');
const OS = {
  arch: 'ID=arch\nPRETTY_NAME="Arch Linux"',
  ubuntu: 'ID=ubuntu\nID_LIKE=debian\nPRETTY_NAME="Ubuntu 26.04"',
  mint: 'ID=linuxmint\nID_LIKE="ubuntu debian"\nPRETTY_NAME="Linux Mint"',
  fedora: 'ID=fedora\nPRETTY_NAME="Fedora Linux"',
  other: 'ID=void\nPRETTY_NAME="Void Linux"',
};

function computer(uname: string, has: string[], os?: keyof typeof OS) {
  const dir = mkdtempSync(join(tmpdir(), 'setup-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(join(dir, 'app'));
  copyFileSync(SCRIPT, join(dir, 'app', 'setup.sh'));
  for (const tool of ['sh', 'sed', 'dirname', 'cat', 'chmod']) symlinkSync(Bun.which(tool)!, join(bin, tool));
  const fake = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const log = join(dir, 'log');
  fake('uname', `echo ${uname}`);
  fake('id', 'echo 1000');
  // Package managers "install" by creating the programs they were asked for.
  const install = `echo "$(basename0 "$0") $*" >> "${log}"; for a in "$@"; do case $a in stockfish|zstd|bun|*/bun) n=\${a##*/}; printf '#!/bin/sh\\necho "%s $*" >> "${log}"\\n' "$n" > "${bin}/$n"; chmod +x "${bin}/$n";; esac; done`.replace('$(basename0 "$0")', '${0##*/}');
  for (const name of has) fake(name, ['brew', 'pacman', 'paru', 'yay', 'apt-get', 'dnf'].includes(name) ? install : name === 'sudo' ? '"$@"' : `echo "${name} $*" >> "${log}"`);
  if (os) writeFileSync(join(dir, 'os-release'), OS[os]);
  return (args: string[] = [], input = '') => {
    const r = Bun.spawnSync(['/bin/sh', join(dir, 'app', 'setup.sh'), ...args], {
      env: { PATH: bin, HOME: dir, SETUP_OS_RELEASE: join(dir, 'os-release'), SETUP_GAMES_DIR: join(dir, 'games') },
      stdin: Buffer.from(input),
    });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString(), ran: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [], dir };
  };
}

test('nothing runs without a yes', () => {
  for (const input of ['n\n', '\n', '', 'maybe\n']) {
    const r = computer('Darwin', ['brew'])([], input);
    expect(r.out).toContain('brew install oven-sh/bun/bun stockfish zstd');
    expect(r.code).toBe(1);
    expect(r.ran).toEqual([]);
  }
});

test('installs only what is missing, then sets up the app', () => {
  const r = computer('Darwin', ['brew', 'bun'])([], 'y\ny\nn\n');
  expect(r.ran).toEqual(['brew install stockfish zstd', 'bun install', 'bun run build']);
  expect(r.code).toBe(0);
  expect(r.out).toContain('bun run app');
});

test('agreeing to install is not agreeing to the rest', () => {
  const r = computer('Darwin', ['brew', 'bun', 'zstd'])([], 'y\nn\n');
  expect(r.ran).toEqual(['brew install stockfish']);
  expect(r.code).toBe(1);
});

test('puzzles are only downloaded when asked for, even with --yes', () => {
  expect(computer('Darwin', ['bun', 'stockfish', 'zstd'])([], 'y\ny\n').ran.at(-1)).toBe('bun run import-puzzles');
  expect(computer('Darwin', ['bun', 'stockfish', 'zstd'])(['--yes']).ran).toEqual(['bun install', 'bun run build']);
});

test('uses each system’s own package manager', () => {
  const plan = (has: string[], os: keyof typeof OS) => computer('Linux', ['sudo', ...has], os)(['--dry-run']);
  expect(plan(['pacman', 'paru'], 'arch').out).toContain('sudo pacman -S --needed bun zstd\n  paru -S stockfish');
  for (const os of ['ubuntu', 'mint'] as const) {
    expect(plan(['apt-get', 'curl', 'bash'], os).out).toContain('sudo apt-get update\n  sudo apt-get install -y stockfish zstd unzip\n  curl -fsSL https://bun.sh/install | bash');
  }
  const fedora = plan(['dnf', 'curl', 'unzip', 'bash'], 'fedora');
  expect(fedora.out).toContain('sudo dnf install -y stockfish zstd\n');
  expect(fedora.ran).toEqual([]);
  expect(fedora.out).toContain('nothing was changed');
});

test('runs several commands in order', () => {
  const r = computer('Linux', ['sudo', 'pacman', 'yay'], 'arch')(['--yes']);
  expect(r.ran).toEqual(['pacman -S --needed bun zstd', 'yay -S stockfish', 'bun install', 'bun run build']);
});

test('says what to do where it can’t install', () => {
  const run = (uname: string, has: string[], os?: keyof typeof OS) => {
    const r = computer(uname, has, os)(['--yes']);
    expect(r.code).toBe(1);
    expect(r.ran).toEqual([]);
    return r.out;
  };
  expect(run('Darwin', [])).toContain('https://brew.sh');
  expect(run('Linux', ['pacman'], 'arch')).toContain('AUR');
  expect(run('Linux', [], 'other')).toContain('https://stockfishchess.org');
  expect(run('MINGW64_NT-10.0', [])).toContain('WSL');
});

test('stops when a command fails', () => {
  const r = computer('Darwin', ['bun', 'zstd'])([], 'y\n');
  expect(r.code).toBe(1); // no Homebrew
  const failing = computer('Linux', ['sudo', 'bun', 'zstd'], 'ubuntu')(['--yes']); // no apt-get to run
  expect(failing.out).toContain('That command failed');
  expect(failing.ran).toEqual([]);
});

test('finds Stockfish where Debian puts it', () => {
  const run = computer('Linux', ['bun', 'zstd'], 'ubuntu');
  const { dir } = run(['--dry-run']);
  mkdirSync(join(dir, 'games'));
  writeFileSync(join(dir, 'games', 'stockfish'), '#!/bin/sh\n');
  chmodSync(join(dir, 'games', 'stockfish'), 0o755);
  const r = run(['--yes']);
  expect(r.code).toBe(0);
  expect(r.out).toContain(`PATH="$PATH:${join(dir, 'games')}" bun run app`);
});
