// ReviewService and PuzzleService over HTTP + WebSocket. The rest of the UI only sees the interfaces.
import type {
  ExplorerResult,
  ExplorerService,
  Feed,
  FollowedPlayer,
  FollowingEntry,
  GameListItem,
  OpponentStat,
  PlayerProfile,
  PlayersService,
  GameView,
  LiveListener,
  OpeningEntry,
  OpeningTheoryData,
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
  Session,
  SessionService,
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

const userQuery = (username?: string) => (username ? `?user=${encodeURIComponent(username)}` : '');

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

  recentGames(username?: string): Promise<GameListItem[]> {
    return this.request(`/api/games/recent${userQuery(username)}`);
  }

  months(username?: string): Promise<string[]> {
    return this.request(`/api/months${userQuery(username)}`);
  }

  monthGames(month: string, username?: string): Promise<GameListItem[]> {
    return this.request(`/api/games/month/${encodeURIComponent(month)}${userQuery(username)}`);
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

  openingTheory(): Promise<OpeningTheoryData> {
    return this.request('/api/openings/theory');
  }

  openGame(id: string): Promise<GameView> {
    return this.request(`/api/games/${encodeURIComponent(id)}`);
  }

  peekGame(id: string): Promise<GameView> {
    return this.request(`/api/games/${encodeURIComponent(id)}?peek=1`);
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

export class HttpPlayersService implements PlayersService {
  constructor(private base = '') {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(this.base + path, init);
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(body.error ?? `request failed (${res.status})`, res.status);
    return body as T;
  }

  profile(username: string) {
    return this.request<PlayerProfile>(`/api/player/${encodeURIComponent(username)}`);
  }
  following() {
    return this.request<FollowingEntry[]>('/api/players/following');
  }
  followedNames() {
    return this.request<string[]>('/api/players/followed-names');
  }
  follow(username: string) {
    return this.request<FollowedPlayer>(`/api/players/following/${encodeURIComponent(username)}`, { method: 'PUT' });
  }
  async unfollow(username: string) {
    await this.request(`/api/players/following/${encodeURIComponent(username)}`, { method: 'DELETE' });
  }
  feed() {
    return this.request<Feed>('/api/players/feed');
  }
  async markFeedSeen() {
    await this.request('/api/players/feed/seen', { method: 'POST' });
  }
  recentOpponents() {
    return this.request<OpponentStat[]>('/api/players/opponents');
  }
  headToHead(username: string) {
    return this.request<GameListItem[]>(`/api/player/${encodeURIComponent(username)}/head-to-head`);
  }
}

export class HttpSessionService implements SessionService {
  constructor(private base = '') {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(this.base + path, init);
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(body.error ?? `request failed (${res.status})`, res.status);
    return body as T;
  }

  session() {
    return this.request<Session>('/api/session');
  }
  continueAsGuest() {
    return this.request<Session>('/api/session/guest', { method: 'POST' });
  }
  signIn(returnTo: string) {
    return this.request<{ url: string }>('/api/session/sign-in', { method: 'POST', body: JSON.stringify({ returnTo }) });
  }
  signOut() {
    return this.request<Session>('/api/session/sign-out', { method: 'POST' });
  }
  syncNow() {
    return this.request<Session>('/api/session/sync', { method: 'POST' });
  }
  importGuestData() {
    return this.request<Session>('/api/session/import-guest', { method: 'POST' });
  }
}

export class HttpExplorerService implements ExplorerService {
  private cache = new Map<string, Promise<ExplorerResult>>();
  constructor(private base = '') {}

  private async request<T>(path: string): Promise<T> {
    const res = await fetch(this.base + path);
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(body.error ?? `request failed (${res.status})`, res.status);
    return body as T;
  }

  /** Remembered per position for the page's lifetime (failures aren't). */
  masters(fen: string): Promise<ExplorerResult> {
    const key = fen.split(' ').slice(0, 4).join(' ');
    let p = this.cache.get(key);
    if (!p) {
      p = this.request<ExplorerResult>(`/api/explorer?fen=${encodeURIComponent(fen)}`);
      this.cache.set(key, p);
      p.catch(() => this.cache.delete(key));
    }
    return p;
  }

  async mainLine(fen: string): Promise<string[]> {
    return (await this.request<{ moves: string[] }>(`/api/explorer/main-line?fen=${encodeURIComponent(fen)}`)).moves;
  }
}
