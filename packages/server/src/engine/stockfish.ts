import { PvCollector, turnOf, type Engine, type EngineSettings, type PositionEval } from '@app/core';
import type { Subprocess } from 'bun';

export interface StockfishOptions {
  /** Executable path; defaults to `stockfish` on PATH. */
  path?: string;
  /** Search threads. Default: all cores but one. Use 1 for reproducible results. */
  threads?: number;
  hashMb?: number;
}

type LineHandler = (line: string) => void;

/**
 * Native Stockfish over UCI. One long-lived process; jobs run one at a time in call order.
 * The hash table is kept between positions, so analyzing a game in order is faster than
 * analyzing positions in isolation.
 */
export class StockfishEngine implements Engine {
  id = 'stockfish';
  private proc: Subprocess<'pipe', 'pipe', 'inherit'>;
  private handler: LineHandler | null = null;
  private rejectPending: ((e: Error) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private multiPv = 1;
  private searching = false;
  /** A job is between being picked from the queue and finishing (setup included). */
  private busy = false;
  /** stop() arrived during setup, before `go`: apply it as soon as the search starts. */
  private stopPending = false;
  private exited: Promise<number>;
  private closed = false;

  private constructor(path: string) {
    this.proc = Bun.spawn([path], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' });
    this.exited = this.proc.exited;
    void this.exited.then(() => {
      this.closed = true;
      this.rejectPending?.(new Error('stockfish exited unexpectedly'));
    });
    void this.readLoop();
  }

  static async start(opts: StockfishOptions = {}): Promise<StockfishEngine> {
    const path = opts.path ?? Bun.which('stockfish');
    if (!path) throw new Error('stockfish not found on PATH (brew install stockfish)');
    const engine = new StockfishEngine(path);
    const threads = opts.threads ?? Math.max(1, navigator.hardwareConcurrency - 1);
    await engine.handshake(threads, opts.hashMb ?? 256);
    return engine;
  }

  private async readLoop(): Promise<void> {
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of this.proc.stdout) {
      buf += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trimEnd();
        buf = buf.slice(nl + 1);
        this.handler?.(line);
      }
    }
  }

  private send(cmd: string): void {
    this.proc.stdin.write(cmd + '\n');
    this.proc.stdin.flush();
  }

  /** Sends commands and resolves with the first output line matching `until`. */
  private request(cmds: string[], until: (line: string) => boolean, onLine?: LineHandler): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('engine is closed'));
      this.rejectPending = reject;
      this.handler = (line) => {
        onLine?.(line);
        if (until(line)) {
          this.handler = null;
          this.rejectPending = null;
          resolve(line);
        }
      };
      for (const c of cmds) this.send(c);
    });
  }

  private async handshake(threads: number, hashMb: number): Promise<void> {
    await this.request(['uci'], (l) => l === 'uciok', (l) => {
      if (l.startsWith('id name ')) this.id = l.slice('id name '.length);
    });
    await this.request(
      [`setoption name Threads value ${threads}`, `setoption name Hash value ${hashMb}`, 'isready'],
      (l) => l === 'readyok',
    );
  }

  analyze(fen: string, settings: EngineSettings, onInfo?: (partial: PositionEval, nodes: number) => void): Promise<PositionEval> {
    const job = this.queue.then(() => this.run(fen, settings, onInfo));
    this.queue = job.catch(() => undefined);
    return job;
  }

  private async run(fen: string, settings: EngineSettings, onInfo?: (partial: PositionEval, nodes: number) => void): Promise<PositionEval> {
    this.busy = true;
    this.stopPending = false;
    try {
      const setup: string[] = [];
      if (settings.multiPv !== this.multiPv) {
        setup.push(`setoption name MultiPV value ${settings.multiPv}`);
        this.multiPv = settings.multiPv;
      }
      await this.request([...setup, 'isready'], (l) => l === 'readyok');

      const collector = new PvCollector(turnOf(fen));
      this.searching = true;
      try {
        const done = this.request([`position fen ${fen}`, `go nodes ${settings.nodes}`], (l) => l.startsWith('bestmove'), (l) => {
          if (collector.push(l) && onInfo) onInfo({ fen, lines: collector.lines() }, collector.nodes);
        });
        if (this.stopPending) this.send('stop');
        await done;
      } finally {
        this.searching = false;
      }
      return { fen, lines: collector.lines().slice(0, settings.multiPv) };
    } finally {
      this.busy = false;
      this.stopPending = false;
    }
  }

  stop(): void {
    if (this.searching) this.send('stop');
    else if (this.busy) this.stopPending = true;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.searching) this.send('stop');
    this.send('quit');
    await this.exited;
  }
}
