// The lower label stays in the same row. Its attachment changes sides.
// Retract along the curve already on screen, follow the bottom of the
// moving label, then draw the new curve as the conversation lands.
export const PHONE_FOLD_MS = 540;
export const PHONE_FOLD_ID = 'astrid-phone-fold';
export const PHONE_LAUNCHER_SIZE = 42;

// The App button overhangs the lower-right corner of the miniature.
// Both ways out of Agent meet the button at this exact screen position.
export function phoneLauncher(edge: Pick<DOMRect, 'right' | 'bottom'>, frame: Pick<DOMRect, 'right'>, size = PHONE_LAUNCHER_SIZE) {
  // Keep the icon inside the frame and clear of the centered lower card.
  return { x: Math.min(edge.right + size * .3, frame.right - size / 2), y: edge.bottom - size * .06 };
}

export function isLowerPhoneLabel(id?: string) {
  return id === 'tools' || id === 'models';
}

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

function ease(fraction: number) {
  const t = Math.max(0, Math.min(1, fraction));
  return t * t * (3 - 2 * t);
}

/** Cut a cubic Bézier at t without changing the shape of the remaining stroke. */
export function connectorPrefix(curve: number[], t: number) {
  const result = curve.slice();
  for (let level = 1; level <= 3; level++) {
    for (let i = 7; i >= 2 * level; i--) {
      result[i] = result[i - 2] + t * (result[i] - result[i - 2]);
    }
  }
  return result;
}

// Distance past a corner. Ease from vertical to horizontal over one
// quadratic segment, then carry on at the same speed along the edge.
function corner(distance: number, radius: number) {
  if (distance <= -radius) return 0;
  if (distance >= radius) return distance;
  return (distance + radius) ** 2 / (4 * radius);
}

export function followPhoneLabel(
  elapsed: number,
  previous: number[],
  next: number[],
  from: Box,
  card: Box,
  originX: number,
  originY: number,
) {
  const retract = 162;
  const draw = 180;
  if (elapsed >= PHONE_FOLD_MS + draw || previous.length !== 8 || !from?.width || !from.height) return next;
  if (elapsed >= PHONE_FOLD_MS) return connectorPrefix(next, ease((elapsed - PHONE_FOLD_MS) / draw));

  // Carry the actual grab point through changes in position and size.
  // A second tap can start anywhere along this edge, even halfway around.
  const x = card.left - originX + ((previous[0] - from.left) * card.width) / from.width;
  const y = card.top - originY + ((previous[1] - from.top) * card.height) / from.height;
  if (elapsed < retract) {
    const source = previous.map((coordinate, i) => coordinate - previous[i % 2] + (i % 2 ? y : x));
    return connectorPrefix(source, 1 - ease(elapsed / retract));
  }
  const edge = Math.max(card.top + card.height - originY + 2.5, y, next[1]);
  const down = edge - y;
  const across = Math.abs(next[0] - x);
  const up = edge - next[1];
  const direction = Math.sign(next[0] - x);
  const radius = Math.min(15, across / 2);
  const trail = 36;
  const line: number[] = [];
  for (let i = 0; i <= 3; i++) {
    const t = ease((elapsed - retract - (i * trail) / 3) / (PHONE_FOLD_MS - retract - trail));
    const distance = (down + across + up) * t;
    const first = corner(distance - down, Math.min(down, radius));
    const second = corner(distance - down - across, Math.min(up, radius));
    line.push(x + direction * (first - second), y + distance - first - second);
  }
  return line;
}
