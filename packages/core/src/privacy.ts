// The privacy policy, shown by the app and by the sync service's pages. Keep it true: when what
// the app stores or sends changes, change this too.

import { APP_TITLE } from './app.ts';

export interface PolicySection {
  title: string;
  paragraphs: string[];
}

export const PRIVACY_UPDATED = 'December 23, 2026';

/** Who runs the website, and where to write about data. Public: it's part of the policy. */
export const CONTACT = { name: 'Aiden Lapp', email: 'lappaiden@gmail.com' };

export const PRIVACY_POLICY: PolicySection[] = [
  {
    title: 'The short version',
    paragraphs: [
      `${APP_TITLE} is run by ${CONTACT.name}. Questions about your data: ${CONTACT.email}.`,
      'The app comes in two forms: a website, and an app you run on your own computer. You can use either without an account. There are no ads, no analytics and no tracking, and your data is not sold.',
    ],
  },
  {
    title: 'The website',
    paragraphs: [
      'Without an account, the website stores your chess.com username, settings, puzzle and Climb results, saved positions and notes, and the players you follow on its server. A cookie with a random number ties them to your browser; nothing else says who you are. They are deleted after 90 days without a visit, or moved into your account if you create one and choose to.',
      'Games are analyzed in your browser, not on the server. Finished analyses and games you paste in are kept in your browser’s storage and never sent. Clearing the site’s data in your browser deletes them.',
      'The server keeps copies of games and profiles it has fetched from Chess.com, and of opening statistics from Lichess, for everyone’s use. It uses your IP address in memory to limit how fast anyone can send requests. The website runs on Fly.io, which handles all its traffic.',
    ],
  },
  {
    title: 'The app on your computer',
    paragraphs: [
      'Without an account, all your data stays on your computer. Your chess.com username, settings, puzzle history, saved positions and notes, the players you follow, downloaded games and profiles, and all game analysis are stored in the app’s data folder. Deleting that folder deletes them.',
    ],
  },
  {
    title: 'What is requested from other sites',
    paragraphs: [
      'Chess.com: the app or the website asks its public API for the games and profiles of your username, the players you look up and the players you follow. Profile pictures load in your browser from Chess.com’s image servers.',
      'Lichess: when you use the opening explorer or ask for a main line, it is asked about the position on the board. If you install the puzzles on your computer, the app downloads the puzzle database once.',
      'These services see the IP address of whatever asks them: your computer when you run the app yourself or see a profile picture, the website’s server otherwise. Their own privacy policies apply.',
    ],
  },
  {
    title: 'If you create an account',
    paragraphs: [
      'The server stores your email address, your name if you give one, and what you use to sign in: a hashed password, passkey public keys, or encrypted two-factor secrets. If you sign in with Google, it stores your Google account ID, name, email, picture and the sign-in tokens Google issues.',
      'For each signed-in browser or device it can store the sign-in time, IP address and browser or app name. A cookie keeps you signed in.',
      'It stores your settings (including your chess.com username), puzzle and Climb results, saved positions and notes, and the players you follow, for the website and any app you connect. Analyses are not stored there.',
      'Your email address is used to confirm your account, reset your password and tell you when the account is deleted, not for marketing. Resend delivers these emails, so it receives your address and the message.',
    ],
  },
  {
    title: 'Keeping and deleting data',
    paragraphs: [
      'This data is kept while your account exists. When you delete a saved item or unfollow a player, the service keeps the record, marked as deleted, so your other devices learn about it.',
      'You can delete your account on its page (Settings, then Manage account). That removes the account, how you sign in, and everything stored with it. Backups of the server are kept for about a week, so deleted data is gone from them within two weeks. What is saved in your browser or by the app on your computer stays there until you delete it.',
      `To ask what is stored about you, or to have it corrected or deleted, write to ${CONTACT.email}.`,
    ],
  },
];
