// ReviewService and PuzzleService over HTTP + WebSocket. The rest of the UI only sees the interfaces.
import type {
  GameListItem,
  GameView,
  LiveListener,
  OpeningEntry,
  PositionEval,
  Puzzle,
  PuzzleMode,
  PuzzleProfile,
  PuzzleQuery,
  PuzzleService,
  ReviewEvent,
  ReviewService,
  RushMode,
  RushRun,
  SavedInput,
  SavedItem,
  SavedService,
  Settings,
} from '@app/core';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export class HttpReviewService implements ReviewService {
  private listeners = new Set<(e: ReviewEvent) => void>();
  private socket: WebSocket | null = null;
  private retryMs = 500;
  private liveSeq = 0;
  private live: { id: number; fen: string; listener: LiveListener } | null = null;
  private outbox: string[] = [];

  constructor(private base = '') {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(this.base + path, init);
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(body.error ?? `request failed (${res.status})`, res.status);
    return body as T;
  }

  getSettings(): Promise<Settings> {
    return this.request('/api/settings');
  }

  saveSettings(settings: Partial<Settings>): Promise<Settings> {
    return this.request('/api/settings', { method: 'PUT', body: JSON.stringify(settings) });
  }

  recentGames(): Promise<GameListItem[]> {
    return this.request('/api/games/recent');
  }

  months(): Promise<string[]> {
    return this.request('/api/months');
  }

  monthGames(month: string): Promise<GameListItem[]> {
    return this.request(`/api/games/month/${encodeURIComponent(month)}`);
  }

  importPgn(pgn: string): Promise<{ id: string }> {
    return this.request('/api/games/import', { method: 'POST', body: JSON.stringify({ pgn }) });
  }

  liveEval(fen: string, listener: LiveListener): () => void {
    const id = ++this.liveSeq;
    this.live = { id, fen, listener };
    this.sendMessage({ type: 'live', id, fen });
    return () => {
      if (this.live?.id !== id) return;
      this.live = null;
      this.sendMessage({ type: 'live-stop' });
    };
  }

  private sendMessage(msg: object): void {
    const text = JSON.stringify(msg);
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(text);
    else {
      this.outbox.push(text);
      this.connect();
    }
  }

  openingBook(): Promise<OpeningEntry[]> {
    return this.request('/api/openings');
  }

  openGame(id: string): Promise<GameView> {
    return this.request(`/api/games/${encodeURIComponent(id)}`);
  }

  subscribe(listener: (e: ReviewEvent) => void): () => void {
    this.listeners.add(listener);
    this.connect();
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** One shared socket for all listeners, reconnecting with backoff if the server restarts. */
  private connect(): void {
    if (this.socket) return;
    const url = new URL('/api/events', this.base || location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    this.socket = ws;
    ws.onopen = () => {
      this.retryMs = 500;
      for (const text of this.outbox.splice(0)) ws.send(text);
    };
    ws.onmessage = (m) => {
      const e = JSON.parse(String(m.data)) as ReviewEvent | { type: 'live'; id: number; evaluation?: PositionEval; final?: boolean };
      if (e.type === 'live') {
        if (this.live && e.id === this.live.id && e.evaluation) this.live.listener(e.evaluation, !!e.final);
        return;
      }
      for (const l of this.listeners) l(e);
    };
    ws.onclose = () => {
      this.socket = null;
      // Resume an interrupted live search after reconnecting.
      if (this.live) this.outbox.push(JSON.stringify({ type: 'live', id: this.live.id, fen: this.live.fen }));
      if (this.listeners.size > 0 || this.live) {
        setTimeout(() => this.connect(), this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, 10_000);
      }
    };
  }
}

export class HttpPuzzleService implements PuzzleService {
  constructor(private base = '') {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(this.base + path, init);
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(body.error ?? `request failed (${res.status})`, res.status);
    return body as T;
  }

  puzzleStatus() {
    return this.request<{ count: number }>('/api/puzzles/status');
  }
  themes() {
    return this.request<string[]>('/api/puzzles/themes');
  }
  nextPuzzle(q: PuzzleQuery) {
    const p = new URLSearchParams({ rating: String(Math.round(q.rating)), mode: q.mode });
    if (q.theme) p.set('theme', q.theme);
    if (q.exclude?.length) p.set('exclude', q.exclude.join(','));
    return this.request<Puzzle>(`/api/puzzles/next?${p}`);
  }
  getPuzzle(id: string) {
    return this.request<Puzzle>(`/api/puzzles/${encodeURIComponent(id)}`);
  }
  profile() {
    return this.request<PuzzleProfile>('/api/puzzles/profile');
  }
  recordAttempt(a: { id?: string; puzzleId: string; mode: PuzzleMode; solved: boolean }) {
    // The client generates the id, so a retried request can't count twice.
    return this.request<PuzzleProfile>('/api/puzzles/attempts', { method: 'POST', body: JSON.stringify({ id: crypto.randomUUID(), ...a }) });
  }
  saveRushRun(run: { id?: string; mode: RushMode; score: number; missed: string[] }) {
    return this.request<{ best: number; isBest: boolean }>('/api/rush/runs', { method: 'POST', body: JSON.stringify({ id: crypto.randomUUID(), ...run }) });
  }
  rushStats() {
    return this.request<{ best: Record<RushMode, number>; recent: RushRun[] }>('/api/rush/stats');
  }
}

export class HttpSavedService implements SavedService {
  constructor(private base = '') {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(this.base + path, init);
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(body.error ?? `request failed (${res.status})`, res.status);
    return body as T;
  }

  listSaved() {
    return this.request<SavedItem[]>('/api/saved');
  }
  getSaved(id: string) {
    return this.request<SavedItem>(`/api/saved/${encodeURIComponent(id)}`);
  }
  saveItem(input: SavedInput) {
    // New items get a client-generated id, so a retried save can't create a duplicate.
    const id = input.id ?? crypto.randomUUID();
    return this.request<SavedItem>(`/api/saved/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ ...input, id }) });
  }
  async deleteSaved(id: string) {
    await this.request(`/api/saved/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
}
