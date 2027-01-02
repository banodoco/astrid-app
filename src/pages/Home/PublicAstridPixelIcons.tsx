/**
 * Hand-drawn pixel icons for the pixel-type install line, in the same square-pixel style as the mink. Each
 * is an 8×8 grid drawn at 2px per pixel, so it stays crisp at 1× and 2× screens.
 */

type PixelGrid = readonly string[];

const COPY: PixelGrid = [
  '...#####',
  '...#...#',
  '#####..#',
  '#...#..#',
  '#...####',
  '#...#...',
  '#####...',
  '........',
];

const CHECK: PixelGrid = [
  '........',
  '.......#',
  '......##',
  '#....##.',
  '##..##..',
  '.####...',
  '..##....',
  '........',
];

function PixelIcon({ grid }: { grid: PixelGrid }) {
  return (
    <svg className="astrid-pixel-icon" width="16" height="16" viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden="true">
      {grid.flatMap((row, y) => [...row].map((cell, x) => (cell === '#' ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="currentColor" /> : null)))}
    </svg>
  );
}

export const PixelCopyIcon = () => <PixelIcon grid={COPY} />;
export const PixelCheckIcon = () => <PixelIcon grid={CHECK} />;

export function PixelDownIcon() {
  return (
    <svg width="21" height="26" viewBox="0 0 21 26" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="9" width="3" height="3" opacity=".3" />
      <rect x="9" y="5" width="3" height="3" fill="#ed722b" />
      <path d="M9 10h3v9h3v-3h3v3h-3v3h-3v3H9v-3H6v-3H3v-3h3v3h3z" />
    </svg>
  );
}
