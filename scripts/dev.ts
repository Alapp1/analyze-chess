// Development: the API server (port 4321) plus the Vite dev server with hot reload (port 5173).
const root = new URL('..', import.meta.url).pathname;
const procs = [
  Bun.spawn(['bun', '--watch', 'packages/server/src/main.ts', ...Bun.argv.slice(2)], { cwd: root, stdio: ['inherit', 'inherit', 'inherit'] }),
  Bun.spawn(['bunx', '--bun', 'vite'], { cwd: `${root}packages/web`, stdio: ['inherit', 'inherit', 'inherit'] }),
];
const stop = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
await Promise.race(procs.map((p) => p.exited));
stop();
