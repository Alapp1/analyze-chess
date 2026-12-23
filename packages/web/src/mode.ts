/** True on the website, false in the app someone runs on their own computer. The website's server marks its pages. */
export const WEBSITE = typeof document !== 'undefined' && document.querySelector<HTMLMetaElement>('meta[name="app-mode"]')?.content === 'website';
