import { UciEngine } from '@app/core';
import type { Subprocess } from 'bun';

export interface StockfishOptions {
  /** Executable path; defaults to `stockfish` on PATH. */
  path?: string;
  /** Search threads. Default: all cores but one. Use 1 for reproducible results. */
  threads?: number;
  hashMb?: number;
}

/** Native Stockfish as one long-lived process. */
export class StockfishEngine extends UciEngine {
  private closed = false;

  private constructor(private proc: Subprocess<'pipe', 'pipe', 'inherit'>) {
    super('stockfish', (command) => {
      proc.stdin.write(command + '\n');
      proc.stdin.flush();
    });
    void proc.exited.then(() => this.fail(new Error(this.closed ? 'engine is closed' : 'stockfish exited unexpectedly')));
    void this.readLoop();
  }

  static async start(opts: StockfishOptions = {}): Promise<StockfishEngine> {
    const path = opts.path ?? Bun.which('stockfish');
    if (!path) throw new Error('stockfish not found on PATH (brew install stockfish)');
    const engine = new StockfishEngine(Bun.spawn([path], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' }));
    const threads = opts.threads ?? Math.max(1, navigator.hardwareConcurrency - 1);
    engine.id = (await engine.handshake({ Threads: threads, Hash: opts.hashMb ?? 256 })) ?? engine.id;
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
        this.receive(line);
      }
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.isSearching) this.send('stop');
    this.send('quit');
    await this.proc.exited;
  }
}
