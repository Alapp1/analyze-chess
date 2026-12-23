// Stockfish in the visitor's browser: the small single-threaded build, in a Web Worker so the page
// stays responsive. It needs no special headers, so it works in every current browser.
import { UciEngine, type Engine, type EngineSettings, type PositionEval } from '@app/core';

const WORKER_URL = '/engine/stockfish-19-lite-single.js';
/** Part of every cache key: change it with the engine files. */
export const BROWSER_ENGINE_ID = 'Stockfish 19 Lite (browser)';
/** Downloading and starting take this long at most; then the analysis fails instead of hanging. */
const START_TIMEOUT_MS = 60_000;
const HASH_MB = 32;

/**
 * How many engines to run at once, each on its own position. Two cores stay free for the page and
 * the rest of the computer. Phones and tablets get fewer: every engine needs its own memory.
 */
export function engineCount(cores: number | undefined, touch: boolean): number {
  return Math.max(1, Math.min((cores ?? 2) - 2, touch ? 3 : 8));
}

/** The main engine and its helpers, which start after it so that the engine is downloaded once. */
export function browserEngines(count: number, createWorker?: () => Worker): { engine: BrowserEngine; helpers: BrowserEngine[] } {
  const engine = new BrowserEngine(createWorker);
  return { engine, helpers: Array.from({ length: count - 1 }, () => new BrowserEngine(createWorker, () => engine.ready())) };
}

export class BrowserEngine implements Engine {
  readonly id = BROWSER_ENGINE_ID;
  private started: Promise<UciEngine> | null = null;
  private running: UciEngine | null = null;
  /** stop() came while the engine was still starting. */
  private stopped = false;

  constructor(
    private createWorker: () => Worker = () => new Worker(WORKER_URL),
    private after: () => Promise<unknown> = () => Promise.resolve(),
  ) {}

  /** Resolves once the engine has started. */
  async ready(): Promise<void> {
    await this.start();
  }

  /** Starts on the first search, so pages that don't analyze never download the engine. */
  private start(): Promise<UciEngine> {
    this.started ??= (async () => {
      const worker = this.createWorker();
      const engine = new UciEngine(this.id, (command) => worker.postMessage(command));
      const give = (message: string) => {
        engine.fail(new Error(message));
        worker.terminate();
        this.started = this.running = null; // the next search tries again
      };
      worker.onmessage = (e) => String(e.data).split('\n').forEach((line) => engine.receive(line.trimEnd()));
      worker.onerror = () => give('Stockfish stopped working in this browser. Reload the page to try again.');
      const timer = setTimeout(() => give('Stockfish didn’t start. Check your connection and reload the page.'), START_TIMEOUT_MS);
      try {
        await engine.handshake({ Hash: HASH_MB });
      } finally {
        clearTimeout(timer);
      }
      this.running = engine;
      return engine;
    })();
    return this.started;
  }

  async analyze(fen: string, settings: EngineSettings, onInfo?: (partial: PositionEval, nodes: number) => void): Promise<PositionEval> {
    this.stopped = false;
    if (!this.running) await this.after();
    const engine = this.running ?? (await this.start());
    if (this.stopped) return { fen, lines: [] };
    return engine.analyze(fen, settings, onInfo);
  }

  stop(): void {
    if (this.running) this.running.stop();
    else this.stopped = true;
  }
}
