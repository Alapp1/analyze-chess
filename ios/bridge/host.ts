// What the Swift side provides (Postblunder/Core.swift), and the few browser features the shared
// code expects that JavaScriptCore doesn't have. Import this file first.

interface Host {
  /** `done` gets the status (0 when the request never got an answer) and the body, or what went wrong. */
  http(method: string, path: string, body: string | null, done: (status: number, text: string) => void): void;
  get(store: string, key: string): string | null;
  put(store: string, key: string, value: string): void;
  engine(command: string): void;
  after(ms: number, run: () => void): void;
  uuid(): string;
  /** Sends something to the screens: `name` says which part, `json` what it should show now. */
  emit(name: string, json: string): void;
}

declare global {
  // oxlint-disable-next-line no-var -- the only way to declare a global
  var host: Host;
}

const g = globalThis as unknown as Record<string, unknown>;

if (!g.setTimeout) {
  let last = 0;
  const waiting = new Set<number>();
  g.setTimeout = (run: () => void, ms = 0) => {
    const id = ++last;
    waiting.add(id);
    // A cleared timer still comes back from Swift, and must then do nothing.
    host.after(ms, () => {
      if (waiting.delete(id)) run();
    });
    return id;
  };
  g.clearTimeout = (id: number) => waiting.delete(id);
}

if (!g.fetch) {
  g.fetch = (path: string, init: { method?: string; body?: string } = {}) =>
    new Promise((resolve, reject) => {
      host.http(init.method ?? 'GET', path, init.body ?? null, (status, text) => {
        if (status === 0) return reject(new Error(text));
        resolve({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text) as unknown });
      });
    });
}

g.crypto ??= { randomUUID: () => host.uuid() };

g.URLSearchParams ??= class {
  private pairs: [string, string][];
  constructor(init: Record<string, string> = {}) {
    this.pairs = Object.entries(init);
  }
  set(name: string, value: string) {
    this.pairs = [...this.pairs.filter(([n]) => n !== name), [name, value]];
  }
  toString() {
    return this.pairs.map((p) => p.map(encodeURIComponent).join('=')).join('&');
  }
};

export {};
