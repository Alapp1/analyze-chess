// Synthetic chess.com API responses, shaped like the real ones (trimmed to the fields we use).

export const SHORT_PGNS = [
  '[White "me"]\n[Black "opp"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0',
  '[White "opp"]\n[Black "me"]\n\n1. d4 d5 2. c4 e6 0-1',
  '[White "me"]\n[Black "opp"]\n\n1. f3 e5 2. g4 Qh4# 0-1',
  '[White "opp"]\n[Black "me"]\n\n1. c4 e5 2. Nc3 Nf6 1/2-1/2',
];

let n = 0;
export function ccGame(opts: { end: number; white?: string; black?: string; pgn?: string; rules?: string; result?: [string, string]; accuracies?: boolean }) {
  n++;
  const [wr, br] = opts.result ?? ['win', 'resigned'];
  return {
    url: `https://www.chess.com/game/live/${1000 + n}`,
    uuid: `uuid-${n}`,
    pgn: opts.pgn ?? SHORT_PGNS[n % SHORT_PGNS.length],
    end_time: opts.end,
    time_class: 'rapid',
    time_control: '600',
    rated: true,
    rules: opts.rules ?? 'chess',
    white: { username: opts.white ?? 'Me', rating: 1000, result: wr, uuid: 'w' },
    black: { username: opts.black ?? 'Opp', rating: 1010, result: br, uuid: 'b' },
    ...(opts.accuracies ? { accuracies: { white: 81.2, black: 64.5 } } : {}),
  };
}

/** A fake fetch serving `routes` (URL → JSON body or status code). Records every request. */
export function fakeFetch(routes: Record<string, unknown>) {
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const fn = async (url: string, init?: RequestInit): Promise<Response> => {
    requests.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    const r = routes[url];
    if (r === undefined) return new Response('{"message":"not found"}', { status: 404 });
    if (typeof r === 'number') return new Response('{}', { status: r });
    if (r instanceof Response) return r;
    return Response.json(r);
  };
  return { fn, requests };
}

export const ARCHIVES = (user: string) => `https://api.chess.com/pub/player/${user}/games/archives`;
export const MONTH = (user: string, y: number, m: number) =>
  `https://api.chess.com/pub/player/${user}/games/${y}/${String(m).padStart(2, '0')}`;
