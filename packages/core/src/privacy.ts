// The privacy policy, shown by the app and the website. Keep it true: when what the app stores or
// sends changes, change this too.

import { APP_TITLE } from './app.ts';

export interface PolicySection {
  title: string;
  paragraphs: string[];
  /** Listed after the paragraphs: what it is, and the details. */
  items?: { term: string; text: string }[];
}

export const PRIVACY_UPDATED = 'December 23, 2026';

/** Who runs the website, and where to write about data. Public: it's part of the policy. */
export const CONTACT = { name: 'Aiden Lapp', email: 'lappaiden@gmail.com' };

export const PRIVACY_POLICY: PolicySection[] = [
  {
    title: 'Introduction',
    paragraphs: [
      `This Privacy Policy explains what information ${APP_TITLE} collects, how it is used, and the choices available to you. ${APP_TITLE} is operated by ${CONTACT.name} (“we”, “us”).`,
      `It covers the ${APP_TITLE} website, user accounts, and the ${APP_TITLE} application that you can install on your own computer (the “local application”). Both can be used without an account.`,
      'We do not sell personal information, display advertising, or use analytics or tracking technologies.',
    ],
  },
  {
    title: 'Information We Collect',
    paragraphs: ['The information we store depends on how you use the service.'],
    items: [
      {
        term: 'Use without an account',
        text: 'Your Chess.com username, settings, puzzle and Climb results, saved positions and notes, and the players you follow. These are linked to your browser by a random identifier in a cookie, not to your name or email address.',
      },
      {
        term: 'Account information',
        text: 'Your email address, your name if you provide one, and your sign-in credentials: a hashed password, passkey public keys, or encrypted two-factor authentication secrets. If you sign in with Google, we receive and store your Google account identifier, name, email address, profile picture and the sign-in tokens issued by Google.',
      },
      {
        term: 'Account content',
        text: 'The same settings, results, saved items and followed players listed above, together with your completed game analyses, the games you import and any unfinished Climb run. They are stored with your account so that they are available on each device you use.',
      },
      {
        term: 'Session information',
        text: 'For each signed-in browser or device, the time of sign-in, the IP address, and the browser or application name.',
      },
      {
        term: 'Technical information',
        text: 'IP addresses are held temporarily in memory to limit the rate of requests and protect the service from abuse.',
      },
    ],
  },
  {
    title: 'Information Stored on Your Device',
    paragraphs: [
      'On the website, games are analyzed in your browser. Completed analyses, games you import, your theme preference and any unfinished Climb run are kept in your browser’s storage. If you are not signed in, they are not sent to us. When you sign in, analyses already in the browser are added to your account, as are the imported games you open. You can delete the copies in your browser by clearing the site’s data in your browser.',
      'When you use the local application without an account, all of your data remains on your computer, in the application’s data folder. Deleting that folder deletes the data.',
    ],
  },
  {
    title: 'How We Use Information',
    paragraphs: [
      'We use the information described above only to provide the service: to show your games and progress, to synchronize your data between devices, to authenticate you, and to keep the service secure.',
      'We use your email address to verify your account, to reset your password, and to confirm account deletion. We do not send marketing email.',
    ],
  },
  {
    title: 'Cookies',
    paragraphs: [
      'The website uses only the cookies it needs to work: one that identifies your browser when you use the site without an account, and those that sign you in and keep you signed in. It does not use advertising or third-party tracking cookies.',
    ],
  },
  {
    title: 'Service Providers and Third Parties',
    paragraphs: ['We share information only as needed to operate the service, with the following parties. Their own privacy policies apply to their handling of it.'],
    items: [
      { term: 'Fly.io', text: 'Hosts the website and its database, and processes all traffic to it. Our server is located in the United States.' },
      { term: 'Resend', text: 'Delivers account email, and receives your email address and the content of each message.' },
      { term: 'Google', text: 'Authenticates you, if you choose to sign in with Google.' },
      {
        term: 'Chess.com',
        text: 'Provides public games and profiles for your username and the players you look up or follow. Requests come from our server, or from your computer when you use the local application. Profile pictures are loaded by your browser directly from Chess.com, which therefore receives your IP address.',
      },
      {
        term: 'Lichess',
        text: 'Provides opening statistics for positions you view in the opening explorer. Requests come from our server, or from your computer when you use the local application, which also downloads the puzzle database from Lichess if you install it.',
      },
    ],
  },
  {
    title: 'Data Retention',
    paragraphs: [
      'Data from use without an account is deleted after 90 days without a visit, or moved into your account if you create one and choose to transfer it. Account data is kept for as long as the account exists, except that the oldest game analyses are removed when an account reaches its storage limit.',
      'When you delete a saved item or unfollow a player, a record marked as deleted is kept so that your other devices can apply the change. Backups are kept for approximately one week, and deleted data is removed from them within two weeks.',
      'Public games and profiles from Chess.com, and opening statistics from Lichess, are cached on our server for the use of all visitors.',
    ],
  },
  {
    title: 'Your Choices and Rights',
    paragraphs: [
      'You can delete your account at any time under Settings, then Manage account. This removes the account, its sign-in credentials and all content stored with it. Data stored in your browser or by the local application remains until you delete it there.',
      `You may also ask for a copy of the information we hold about you, or ask us to correct or delete it, by writing to ${CONTACT.email}. Depending on where you live, you may have further rights under data protection law.`,
    ],
  },
  {
    title: 'Security',
    paragraphs: [
      'Connections to the website are encrypted, passwords are stored only in hashed form, and two-factor authentication and passkeys are available. No method of transmission or storage is completely secure, and we cannot guarantee absolute security.',
    ],
  },
  {
    title: 'Children',
    paragraphs: [
      `${APP_TITLE} is not directed to children under 13, and we do not knowingly collect personal information from them. If you believe a child has provided us with personal information, contact us and we will delete it.`,
    ],
  },
  {
    title: 'Changes to This Policy',
    paragraphs: ['We may update this policy as the service changes. The current version is always available on this page, with the date it was last updated.'],
  },
  {
    title: 'Contact',
    paragraphs: [`Questions and requests about this policy or your information can be sent to ${CONTACT.name} at ${CONTACT.email}.`],
  },
];
