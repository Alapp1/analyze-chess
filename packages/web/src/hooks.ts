import { createOpeningBook, openingAt, type Opening, type OpeningBook, type PositionEval, type ReviewService } from '@app/core';
import { useEffect, useState } from 'react';
import { useService } from './service.ts';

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
  return createOpeningBook(await service.openingBook());
}

/** The opening at the last of `fens` (most specific name along the way). */
export function useOpening(fens: string[]): Opening | null {
  const book = useOpeningBook();
  return book ? openingAt(book, fens) : null;
}
