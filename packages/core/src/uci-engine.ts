import type { Engine, EngineSettings, PositionEval } from './ports.ts';
import { turnOf } from './fen.ts';
import { PvCollector } from './uci.ts';

type LineHandler = (line: string) => void;

/**
 * Drives any UCI engine through a text channel: `send` writes a command, and whoever owns the
 * engine calls `receive` with each output line. The server runs Stockfish as a process, the
 * website as a Web Worker. Searches run one at a time in call order, keeping the hash table.
 */
export class UciEngine implements Engine {
  private handler: LineHandler | null = null;
  private rejectPending: ((e: Error) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private multiPv = 1;
  private searching = false;
  /** A job is between being picked from the queue and finishing (setup included). */
  private busy = false;
  /** stop() arrived during setup, before `go`: apply it as soon as the search starts. */
  private stopPending = false;
  private failure: Error | null = null;

  constructor(
    public id: string,
    protected send: (command: string) => void,
  ) {}

  receive(line: string): void {
    this.handler?.(line);
  }

  /** The engine is gone: the current search and all later ones fail with this. */
  fail(error: Error): void {
    this.failure ??= error;
    this.handler = null;
    this.rejectPending?.(this.failure);
    this.rejectPending = null;
  }

  protected get isSearching(): boolean {
    return this.searching;
  }

  /** Sends commands and resolves with the first output line matching `until`. */
  private request(cmds: string[], until: (line: string) => boolean, onLine?: LineHandler): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.failure) return reject(this.failure);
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

  /** First contact: sets options, and returns the name the engine gives itself. */
  async handshake(options: Record<string, string | number>): Promise<string | null> {
    let name: string | null = null;
    await this.request(['uci'], (l) => l === 'uciok', (l) => {
      if (l.startsWith('id name ')) name = l.slice('id name '.length);
    });
    await this.request([...Object.entries(options).map(([k, v]) => `setoption name ${k} value ${v}`), 'isready'], (l) => l === 'readyok');
    return name;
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
}
