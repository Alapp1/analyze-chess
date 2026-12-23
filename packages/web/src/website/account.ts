// Finished analyses kept with the visitor's account, so their other browsers needn't repeat them.
import type { GameAnalysis } from '@app/core';
import type { Accuracy } from './storage.ts';

export interface AccountAnalysis {
  gameId: string;
  key: string;
  accuracy: Accuracy;
}

export interface AccountAnalyses {
  /** Null when nobody is signed in: then nothing is kept. */
  list(): Promise<AccountAnalysis[] | null>;
  get(gameId: string): Promise<GameAnalysis>;
  put(gameId: string, analysis: GameAnalysis): Promise<void>;
}

export class HttpAccountAnalyses implements AccountAnalyses {
  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const res = await fetch(`/api/analyses${path}`, init);
    if (!res.ok) throw new Error(`request failed (${res.status})`);
    return res.json();
  }

  list = () => this.request('') as Promise<AccountAnalysis[] | null>;
  get = (gameId: string) => this.request(`/${encodeURIComponent(gameId)}`) as Promise<GameAnalysis>;
  put = async (gameId: string, analysis: GameAnalysis) => void (await this.request(`/${encodeURIComponent(gameId)}`, { method: 'PUT', body: JSON.stringify(analysis) }));
}
