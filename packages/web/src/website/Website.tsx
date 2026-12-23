import type { Session } from '@app/core';
import type { ReactNode } from 'react';
import { HttpPlayersService, HttpReviewService, HttpSessionService } from '../api.ts';
import { ClimbRemoteContext, type ClimbRemote } from '../climb-run.ts';
import { beforeRefresh } from '../returns.ts';
import { PlayersServiceContext, ServiceContext, SessionServiceContext } from '../service.ts';
import { AccountStorage, HttpKept } from './account.ts';
import { browserEngines, engineCount } from './engine.ts';
import { BrowserReviewService } from './review.ts';
import { IndexedDbStorage } from './storage.ts';

const kept = new HttpKept();
const storage = new AccountStorage(new IndexedDbStorage(), kept);
const { engine, helpers } = browserEngines(engineCount(navigator.hardwareConcurrency, matchMedia('(pointer: coarse)').matches));
const review = new BrowserReviewService(new HttpReviewService(), engine, storage, helpers);
beforeRefresh(storage.refresh);

let signedIn = false;
/** Tells the storage whose account to use, before any page loads. */
async function noted(session: Promise<Session>): Promise<Session> {
  const s = await session;
  signedIn = s.profile?.kind === 'account';
  storage.setAccount(signedIn ? s.profile!.id : null);
  return s;
}
class WebsiteSessionService extends HttpSessionService {
  override session() {
    return noted(super.session());
  }
  override continueAsGuest() {
    return noted(super.continueAsGuest());
  }
  override signOut() {
    return noted(super.signOut());
  }
  override importGuestData() {
    return noted(super.importGuestData());
  }
}
const sessions = new WebsiteSessionService();

const climb: ClimbRemote = { get: () => kept.get('climb', 'run'), put: (value, savedAt) => kept.put('climb', 'run', value, savedAt) };
const climbRemote = () => (signedIn ? climb : null);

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
      <PlayersServiceContext.Provider value={players}>
        <SessionServiceContext.Provider value={sessions}>
          <ClimbRemoteContext.Provider value={climbRemote}>{children}</ClimbRemoteContext.Provider>
        </SessionServiceContext.Provider>
      </PlayersServiceContext.Provider>
    </ServiceContext.Provider>
  );
}
