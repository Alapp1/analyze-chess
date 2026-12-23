// Finished analyses kept with an account. Visitors' browsers make them; here they're only stored
// and given back to the same account, so just their outline is checked.
//
//   GET /api/analyses       → AnalysisInfo[]   (null for guests: nothing is kept for them)
//   GET /api/analyses/:id   → GameAnalysis
//   PUT /api/analyses/:id   ← GameAnalysis
import { json } from '@app/server/src/api.ts';
import type { AnalysisInfo, SyncStore } from './store.ts';

export const ANALYSES_PATH = '/api/analyses';
/** Longest analysis taken, before compression. */
export const MAX_ANALYSIS_BODY_BYTES = 1024 * 1024;

const isPercent = (v: unknown): v is number | null => v === null || (typeof v === 'number' && v >= 0 && v <= 100);

/** What to list about an uploaded analysis, or null if it isn't one. */
function infoOf(gameId: string, body: unknown): AnalysisInfo | null {
  if (typeof body !== 'object' || body === null) return null;
  const { key, accuracy, positions, moves } = body as Record<string, unknown>;
  if (typeof key !== 'string' || !key || key.length > 300 || !Array.isArray(positions) || !Array.isArray(moves)) return null;
  const { white, black } = (accuracy ?? {}) as Record<string, unknown>;
  return isPercent(white) && isPercent(black) ? { gameId, key, accuracy: { white, black } } : null;
}

/** `userId` is null for guests. */
export async function analysesRoute(store: SyncStore, userId: string | null, req: Request, path: string): Promise<Response | null> {
  if (path === ANALYSES_PATH && req.method === 'GET') return json(userId && store.analyses(userId));
  const encoded = path.slice(ANALYSES_PATH.length + 1);
  if (!encoded) return null;
  let gameId: string;
  try {
    gameId = decodeURIComponent(encoded);
  } catch {
    return json({ error: 'bad game id' }, 400);
  }
  if (!/^[\w-]{1,100}$/.test(gameId)) return json({ error: 'bad game id' }, 400);
  if (!userId) return json({ error: 'sign in required' }, 401);
  if (req.method === 'GET') {
    const analysis = store.getAnalysis(userId, gameId);
    return analysis ? json(analysis) : json({ error: 'not found' }, 404);
  }
  if (req.method !== 'PUT') return null;
  const body: unknown = await req.json().catch(() => null);
  const info = infoOf(gameId, body);
  if (!info) return json({ error: 'not an analysis' }, 400);
  return store.putAnalysis(userId, info, body) ? json({ ok: true }) : json({ error: 'request too large' }, 413);
}
