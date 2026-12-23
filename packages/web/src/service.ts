import type { Session, ExplorerService, PlayersService, PuzzleService, SessionService, ReviewService, SavedService } from '@app/core';
import { createContext, useContext } from 'react';
import { HttpExplorerService, HttpPlayersService, HttpPuzzleService, HttpSessionService, HttpReviewService, HttpSavedService } from './api.ts';

export const ServiceContext = createContext<ReviewService>(new HttpReviewService());
export const PuzzleServiceContext = createContext<PuzzleService>(new HttpPuzzleService());

export function useService(): ReviewService {
  return useContext(ServiceContext);
}

export function usePuzzleService(): PuzzleService {
  return useContext(PuzzleServiceContext);
}

export const SavedServiceContext = createContext<SavedService>(new HttpSavedService());

export function useSavedService(): SavedService {
  return useContext(SavedServiceContext);
}

export const PlayersServiceContext = createContext<PlayersService>(new HttpPlayersService());

export function usePlayersService(): PlayersService {
  return useContext(PlayersServiceContext);
}

/** Who's using the app, for parts far from App (the header). Null while loading. */
export const SessionContext = createContext<Session | null>(null);

export const SessionServiceContext = createContext<SessionService>(new HttpSessionService());

export function useSessionService(): SessionService {
  return useContext(SessionServiceContext);
}

export const ExplorerServiceContext = createContext<ExplorerService>(new HttpExplorerService());

export function useExplorerService(): ExplorerService {
  return useContext(ExplorerServiceContext);
}
