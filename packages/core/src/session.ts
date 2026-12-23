// Who is using the app. v1 has one profile kind: a guest whose data stays on this device.
// An account profile ('account') syncs with the hosted service; its data lives in its own database.

export interface Profile {
  /** "guest", or an account id later. */
  id: string;
  kind: 'guest' | 'account';
  /** Shown in Settings, e.g. "Guest" or an email. */
  name: string;
}

export type SyncStatus =
  | { state: 'off' }
  | { state: 'idle' | 'syncing'; lastSyncedAt: number | null; pending: number }
  | { state: 'error'; message: string; lastSyncedAt: number | null; pending: number }
  /** The service rejected the device's token: sign in again. */
  | { state: 'signed-out' };

export interface AccountInfo {
  email: string;
  name: string;
  sync: SyncStatus;
  /** The hosted security page (passkeys, two-factor, password). */
  manageUrl: string;
}

/** What the guest profile on this device holds, for "bring it into your account". */
export interface GuestData {
  puzzles: number;
  rushRuns: number;
  saved: number;
  follows: number;
}

export interface Session {
  /** Null until the person picks how to start (first visit). */
  profile: Profile | null;
  /** Set while an account profile is active. */
  account?: AccountInfo | null;
  /** The guest profile's data, when an account is active and the guest has any. */
  guestData?: GuestData | null;
}

export interface SessionService {
  session(): Promise<Session>;
  /** Starts (or resumes) the guest profile on this device. */
  continueAsGuest(): Promise<Session>;
  /** Starts signing in through the browser; returns the hosted page to open. `returnTo` is where to land afterwards. */
  signIn(returnTo: string): Promise<{ url: string }>;
  /** Signs this device out and goes back to the guest profile (account data stays cached). */
  signOut(): Promise<Session>;
  syncNow(): Promise<Session>;
  /** Copies the guest profile's puzzles, rush runs, saved items and follows into the account. */
  importGuestData(): Promise<Session>;
}

export const GUEST_PROFILE: Profile = { id: 'guest', kind: 'guest', name: 'Guest' };
