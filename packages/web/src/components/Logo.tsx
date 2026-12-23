/** The pawn split by the eval line. Same drawing as public/logo.svg (the tab icon), colored for the theme. */
export function Logo() {
  return (
    <svg className="logo" viewBox="5 1.5 22 29" width={23} height={30} aria-hidden="true">
      <clipPath id="logo-pawn">
        <path d="M16 2.5a6 6 0 0 1 4 10.5h2.2a.8.8 0 0 1 .8.8v1.4a.8.8 0 0 1-.8.8H19.3c.4 4.6 1.9 7.1 5.5 9.2.7.4 1 .9 1 1.6v1.9a.8.8 0 0 1-.8.8H7a.8.8 0 0 1-.8-.8v-1.9c0-.7.3-1.2 1-1.6 3.6-2.1 5.1-4.6 5.500-9.2H9.8a.8.8 0 0 1-.8-.8v-1.4a.8.8 0 0 1 .8-.8H12A6 6 0 0 1 16 2.5z" />
      </clipPath>
      <g clipPath="url(#logo-pawn)">
        <path className="logo-dark" d="M0 0h32v32H0z" />
        <path className="logo-light" d="M0 22l10-1 4 2 5-11 13-6v26H0z" />
      </g>
    </svg>
  );
}
