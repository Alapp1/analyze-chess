import type { PuzzleService, ReviewService, SavedService } from '@app/core';
import { createContext, useContext } from 'react';
import { HttpPuzzleService, HttpReviewService, HttpSavedService } from './api.ts';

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
