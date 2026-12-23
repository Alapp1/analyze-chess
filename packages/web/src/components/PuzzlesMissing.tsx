/** Shown instead of puzzles or Rush until the puzzle database has been imported. */
export function PuzzlesMissing() {
  return (
    <div className="rush-intro">
      <h1>Puzzles aren't set up yet</h1>
      <p>Import the Lichess puzzle database. It's a few hundred MB to download and takes a few minutes to import:</p>
      <pre className="command">bun run import-puzzles</pre>
      <p>Then restart the app.</p>
    </div>
  );
}
