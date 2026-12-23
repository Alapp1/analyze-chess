// A starter set of well-known openings for the Explore board. Each line is played from the
// starting position; its name comes from the opening book, so the two can never disagree
// (tests check every line is legal and named).

export interface PopularOpening {
  name: string;
  /** SAN moves from the starting position. */
  moves: string;
}

export interface OpeningGroup {
  title: string;
  openings: PopularOpening[];
}

export const POPULAR_OPENINGS: OpeningGroup[] = [
  {
    title: '1. e4 e5',
    openings: [
      { name: 'Italian Game', moves: 'e4 e5 Nf3 Nc6 Bc4' },
      { name: 'Ruy Lopez', moves: 'e4 e5 Nf3 Nc6 Bb5' },
      { name: 'Scotch Game', moves: 'e4 e5 Nf3 Nc6 d4' },
      { name: 'Petrov’s Defense', moves: 'e4 e5 Nf3 Nf6' },
      { name: 'Vienna Game', moves: 'e4 e5 Nc3' },
      { name: 'King’s Gambit', moves: 'e4 e5 f4' },
    ],
  },
  {
    title: '1. e4, other replies',
    openings: [
      { name: 'Sicilian: Najdorf', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6' },
      { name: 'Sicilian: Dragon', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6' },
      { name: 'Sicilian: Alapin', moves: 'e4 c5 c3' },
      { name: 'French Defense', moves: 'e4 e6 d4 d5' },
      { name: 'Caro-Kann Defense', moves: 'e4 c6 d4 d5' },
      { name: 'Scandinavian Defense', moves: 'e4 d5 exd5 Qxd5 Nc3 Qa5' },
      { name: 'Pirc Defense', moves: 'e4 d6 d4 Nf6 Nc3 g6' },
      { name: 'Alekhine Defense', moves: 'e4 Nf6' },
    ],
  },
  {
    title: '1. d4',
    openings: [
      { name: 'Queen’s Gambit Declined', moves: 'd4 d5 c4 e6' },
      { name: 'Queen’s Gambit Accepted', moves: 'd4 d5 c4 dxc4' },
      { name: 'Slav Defense', moves: 'd4 d5 c4 c6' },
      { name: 'London System', moves: 'd4 d5 Nf3 Nf6 Bf4' },
      { name: 'King’s Indian Defense', moves: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6' },
      { name: 'Nimzo-Indian Defense', moves: 'd4 Nf6 c4 e6 Nc3 Bb4' },
      { name: 'Grünfeld Defense', moves: 'd4 Nf6 c4 g6 Nc3 d5' },
      { name: 'Catalan Opening', moves: 'd4 Nf6 c4 e6 g3' },
      { name: 'Dutch Defense', moves: 'd4 f5' },
    ],
  },
  {
    title: 'Flank openings',
    openings: [
      { name: 'English Opening', moves: 'c4' },
      { name: 'Réti Opening', moves: 'Nf3 d5 c4' },
      { name: 'Bird Opening', moves: 'f4' },
    ],
  },
];
