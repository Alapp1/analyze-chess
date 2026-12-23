import { createOpeningBook, createOpeningTheory, deepOpeningAt, type ExplorerResult, type GameListItem, type GameView, type Opening, type OpeningBook, type OpeningEntry, type OpeningTheory, type PositionEval, type ReviewService } from '@app/core';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { useOnReturn } from './returns.ts';
import { useExplorerService, usePlayersService, useService } from './service.ts';
import { analysisAfter, shownAccuracy } from './viewmodel.ts';

/** Live engine output for `fen` (null = no search). Stops the search when the position changes. */
export function useLiveEval(fen: string | null): { evaluation: PositionEval | undefined; final: boolean } {
  const service = useService();
  const [state, setState] = useState<{ fen: string; evaluation: PositionEval; final: boolean } | null>(null);
  useEffect(() => {
    if (!fen) return;
    return service.liveEval(fen, (evaluation, final) => setState({ fen, evaluation, final }));
  }, [fen, service]);
  return state && state.fen === fen ? { evaluation: state.evaluation, final: state.final } : { evaluation: undefined, final: false };
}

let bookPromise: Promise<OpeningBook> | null = null;
let entriesPromise: Promise<OpeningEntry[]> | null = null;
let theoryPromise: Promise<OpeningTheory> | null = null;

/** The book entries, fetched once and shared by the book and the theory index. */
function loadEntries(service: ReviewService): Promise<OpeningEntry[]> {
  entriesPromise ??= service.openingBook().catch((err: unknown) => {
    entriesPromise = null;
    throw err;
  });
  return entriesPromise;
}

/** Opening theory (named lines, theory moves), fetched once per page load. Null until it arrives. */
export function useOpeningTheory(): OpeningTheory | null {
  const service = useService();
  const [theory, setTheory] = useState<OpeningTheory | null>(null);
  useEffect(() => {
    theoryPromise ??= Promise.all([loadEntries(service), service.openingTheory()]).then(([entries, data]) => createOpeningTheory(entries, data));
    let live = true;
    theoryPromise.then((t) => live && setTheory(t), () => (theoryPromise = null));
    return () => {
      live = false;
    };
  }, [service]);
  return theory;
}

/** The opening book, fetched once per page load and shared. Null until it arrives. */
export function useOpeningBook(): OpeningBook | null {
  const service = useService();
  const [book, setBook] = useState<OpeningBook | null>(null);
  useEffect(() => {
    bookPromise ??= loadBook(service);
    let live = true;
    bookPromise.then((b) => live && setBook(b), () => (bookPromise = null));
    return () => {
      live = false;
    };
  }, [service]);
  return book;
}

async function loadBook(service: ReviewService): Promise<OpeningBook> {
  return createOpeningBook(await loadEntries(service));
}

/** The opening after `moves` from `startFen`: the latest name, plus the book moves after it ("…, 6.Be3 e5"). */
export function useOpening(startFen: string, moves: { san: string; fenAfter: string }[]): Opening | null {
  const book = useOpeningBook();
  return book ? deepOpeningAt(book, startFen, moves) : null;
}

/** Keeps each listed game's analysis status live as analysis events arrive. */
export function useAnalysisUpdates(setItems: Dispatch<SetStateAction<GameListItem[] | null>>): void {
  const service = useService();
  useEffect(
    () =>
      service.subscribe((e) => {
        if (e.type === 'done') return; // a status event follows with the accuracy
        setItems((prev) =>
          prev?.map((it) => (it.summary.id === e.gameId ? { ...it, analysis: analysisAfter(it.analysis, e) } : it)) ?? prev,
        );
      }),
    [service, setItems],
  );
}

/**
 * Full analyses for the listed games that are finished, by game id. Unfinished ones are left alone:
 * opening a game moves it to the front of the analysis queue.
 */
export function useFinishedGames(items: GameListItem[]): Record<string, GameView> {
  const service = useService();
  const [views, setViews] = useState<Record<string, GameView>>({});
  // Games being refined show their quick review, then load again once the full one is done.
  const ready = items.filter((i) => shownAccuracy(i.analysis)).map((i) => ({ id: i.summary.id, done: i.analysis.state === 'done' }));
  const key = ready.map((r) => `${r.id}:${r.done}`).join(' ');
  useEffect(() => {
    let live = true;
    for (const { id, done } of ready)
      if (!views[id]?.analysis || (done && views[id].analysis.provisional)) service.peekGame(id).then((v) => live && setViews((prev) => ({ ...prev, [id]: v })), () => {});
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `ready`; `views` is only read to skip what's already loaded
  }, [service, key]);
  return views;
}

// Followed usernames, shared by every Follow button on screen.
let followedCache: string[] | null = null;
const followedListeners = new Set<(names: string[]) => void>();
function setFollowed(names: string[]) {
  followedCache = names;
  for (const l of followedListeners) l(names);
}

export function useFollowed(): {
  names: string[] | null;
  isFollowed: (u: string) => boolean;
  follow: (u: string) => Promise<void>;
  unfollow: (u: string) => Promise<void>;
} {
  const players = usePlayersService();
  const [names, setNames] = useState<string[] | null>(followedCache);
  useOnReturn(() => {
    // One of them asks for all.
    if (followedListeners.values().next().value === setNames) players.followedNames().then(setFollowed, () => {});
  });
  useEffect(() => {
    // The first one on a page asks; the rest share its answer.
    if (followedListeners.size === 0) players.followedNames().then(setFollowed, () => {});
    followedListeners.add(setNames);
    setNames(followedCache);
    return () => {
      followedListeners.delete(setNames);
    };
  }, [players]);
  return {
    names,
    isFollowed: (u) => !!names?.some((n) => n.toLowerCase() === u.toLowerCase()),
    follow: async (u) => {
      const rec = await players.follow(u);
      setFollowed([...(followedCache ?? []).filter((n) => n.toLowerCase() !== u.toLowerCase()), rec.username]);
    },
    unfollow: async (u) => {
      await players.unfollow(u);
      setFollowed((followedCache ?? []).filter((n) => n.toLowerCase() !== u.toLowerCase()));
    },
  };
}

/**
 * Masters explorer results for `fen`, fetched after the position has been on screen for a moment
 * (so stepping quickly through a line doesn't fire a request per move).
 */
export function useExplorer(fen: string, delayMs = 250): { result: ExplorerResult | null; error: string | null; loading: boolean } {
  const explorer = useExplorerService();
  const [state, setState] = useState<{ fen: string; result: ExplorerResult | null; error: string | null }>({ fen: '', result: null, error: null });
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      explorer.masters(fen).then(
        (result) => live && setState({ fen, result, error: null }),
        (err: unknown) => live && setState({ fen, result: null, error: err instanceof Error ? err.message : String(err) }),
      );
    }, delayMs);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [explorer, fen, delayMs]);
  const current = state.fen === fen;
  return { result: current ? state.result : null, error: current ? state.error : null, loading: !current };
}
