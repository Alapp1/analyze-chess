import type { ReactNode } from 'react';
import { HttpPlayersService, HttpReviewService } from '../api.ts';
import { PlayersServiceContext, ServiceContext } from '../service.ts';
import { HttpAccountAnalyses } from './account.ts';
import { browserEngines, engineCount } from './engine.ts';
import { BrowserReviewService } from './review.ts';
import { IndexedDbStorage } from './storage.ts';

const { engine, helpers } = browserEngines(engineCount(navigator.hardwareConcurrency, matchMedia('(pointer: coarse)').matches));
const review = new BrowserReviewService(new HttpReviewService(), engine, new IndexedDbStorage(), helpers, new HttpAccountAnalyses());

class WebsitePlayersService extends HttpPlayersService {
  override async feed() {
    const feed = await super.feed();
    return { ...feed, items: await review.withAnalysis(feed.items) };
  }
  override async headToHead(username: string) {
    return review.withAnalysis(await super.headToHead(username));
  }
}
const players = new WebsitePlayersService();

/** Gives the app the website's services: everything else in it stays the same. */
export function Website({ children }: { children: ReactNode }) {
  return (
    <ServiceContext.Provider value={review}>
      <PlayersServiceContext.Provider value={players}>{children}</PlayersServiceContext.Provider>
    </ServiceContext.Provider>
  );
}
