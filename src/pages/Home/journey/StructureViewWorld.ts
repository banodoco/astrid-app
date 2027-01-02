import { ENDING_RETIME, JOURNEY_DOWNBEATS, OPENING_SECONDS, SCORE_SECONDS, levelAt } from './journeyTiming';

// Build the miniature once in lake coordinates. Both the first print (SVG)
// and the live camera (WebGL) look at the same faces and the same cut.
export type Point = [x: number, y: number, z: number];
export type Face = { points: Point[]; fill: string; bottom?: string };
export const width = 284;
export const height = 206;
export const center = 23;
const depth = 70;
const edge = 118;
const sky = 82;
const base = -36;
const { sourceSeconds, speed } = ENDING_RETIME;
const [first, second] = JOURNEY_DOWNBEATS;
// The retime puts the final cut at 19s. The third downbeat stays at
// 15s, inside the fourth image, just as on the editor's music track.
const cuts = [0, OPENING_SECONDS, first, second, second + sourceSeconds / speed, SCORE_SECONDS];
export const atSecond = (seconds: number) => (edge - 3) * ((2 * seconds) / SCORE_SECONDS - 1);
export const frames = cuts.slice(1).map((out, i) => ({
  x: atSecond(cuts[i]) + 0.8,
  y: -4,
  z: depth,
  width: atSecond(out) - atSecond(cuts[i]) - 1.6,
  height: 21,
}));

// Start just before the first cue so the paddler is clear of the pines
// and all three flashes fit in the short automatic demonstration.
export const crossingMs = 7200;
export function voyage(elapsed: number) {
  const phase = (elapsed / crossingMs) % 1;
  const seconds = (phase * SCORE_SECONDS + first - 1.3) % SCORE_SECONDS;
  const angle = 2 * Math.PI * phase;
  const u = (2 * seconds) / SCORE_SECONDS - 1;
  const opacity = Math.min(1, seconds / 1.35, (SCORE_SECONDS - seconds) / 1.35);
  return {
    seconds,
    scales: JOURNEY_DOWNBEATS.map((beat) => {
      const age = seconds - beat;
      return age < 0 ? 1 : 1 + 0.52 * Math.max(0, 1 - age / 2.4) ** 2;
    }),
    yaw: 0.34 - 0.15 * Math.sin(angle),
    pitch: 0.398 - 0.035 * (1 - Math.cos(angle)),
    canoe: [56 * u + 26 * u ** 3, 0, 4 + 14 * u * u] as Point,
    opacity,
    paddle: -0.18 * Math.sin(5 * angle),
    cursor: [atSecond(seconds), 0, depth] as Point,
  };
}

function disk(x: number, y: number, z: number, radius: number, flat = false) {
  return Array.from({ length: 28 }, (_, i): Point => {
    const angle = (i * Math.PI) / 14;
    const dy = radius * Math.sin(angle);
    return [x + radius * Math.cos(angle), y + (flat ? 0 : dy), z + (flat ? dy : 0)];
  });
}

// Each layer is a batch of convex faces. A colour with a second value
// grades from the top edge of a quad down to its base.
function layer() {
  const faces: Face[] = [];
  function paint(fill: string, ...points: Point[]) {
    faces.push({ fill, points });
  }
  function wall(fill: string, bottom: string, ...points: Point[]) {
    faces.push({ fill, bottom, points });
  }
  function line(fill: string, a: Point, b: Point, thickness = 1) {
    const offset = (p: Point): Point => [p[0], p[1] - thickness, p[2]];
    paint(fill, a, b, offset(b), offset(a));
  }
  return { faces, paint, wall, line };
}

function landscape() {
  const { faces, paint, wall, line } = layer();
  const far = -depth;
  wall('#7c74af33', '#ffa97c66', [-edge, sky, depth], [-edge, sky, far], [-edge, 0, far], [-edge, 0, depth]);
  wall('#655190', '#ffb485', [-edge, sky, far], [edge, sky, far], [edge, 25, far], [-edge, 25, far]);
  wall('#ffb485', '#ffe6ad', [-edge, 25, far], [edge, 25, far], [edge, 0, far], [-edge, 0, far]);
  wall('#585184', '#ea9680', [edge, sky, far], [edge, sky, depth], [edge, 0, depth], [edge, 0, far]);
  const sunX = -6;
  for (let r = 38; r >= 12; r -= 2) paint('#ffbb5e22', ...disk(sunX, 42, far, r));
  paint('#ffdc78aa', ...disk(sunX, 42, far, 15));
  paint('#fff9c9', ...disk(sunX, 42, far, 12));
  for (const [x, y] of [
    [11, 62],
    [24, 59],
    [29, 68],
  ]) {
    paint('#432846', [x - 4, y + 1, far], [x - 1, y + 1, far], [x, y - 1.6, far]);
    paint('#432846', [x, y - 1.6, far], [x + 2, y + 2, far], [x + 5, y + 2, far]);
  }
  line('#ffe3b16b', [-edge, 52, far], [-62, 52, far], 1.4);
  line('#ffe3b194', [13, 47, far], [68, 47, far], 1.2);
  line('#ffe3b178', [-55, 37, far], [-12, 37, far], 1.3);

  // Overlapping folded ridges. Each peak has a warm face towards the sun,
  // a cool face in shadow and a broken cap of snow.
  function peak(x: number, h: number, span: number, z: number, near = false) {
    const side = x < sunX ? 1 : -1;
    const apex: Point = [x, h, z];
    const ridge: Point = [x - 0.25 * side * span, 0, z + 18];
    const foot = (d: number): Point => [x + side * d * span, 0, z + 3];
    paint(near ? '#373e68' : '#70658d', apex, foot(-1), ridge);
    paint(near ? '#de7870' : '#e19781', apex, ridge, foot(1));
    paint(near ? '#794e72' : '#ac7390', apex, [x + 0.18 * side * span, 0, z + 15], foot(0.7));
    paint('#2b315861', apex, foot(-0.74), [x - 0.51 * side * span, h * 0.23, z + 8]);
    paint('#f4a78077', apex, [x + 0.17 * side * span, h * 0.39, z + 12], foot(0.65));
    paint(
      near ? '#8f86b3' : '#ba9db0',
      apex,
      [x - 0.35 * side * span, h * 0.65, z + 1],
      [x, h * 0.78, z + 3],
    );
    paint(
      '#ffe2bc',
      apex,
      [x - 0.1 * side * span, h * 0.65, z + 5],
      [x + 0.15 * side * span, h * 0.8, z + 2],
    );
    paint(
      '#ffbb93',
      apex,
      [x + 0.12 * side * span, h * 0.71, z + 3],
      [x + 0.38 * side * span, h * 0.62, z + 1],
    );
  }
  peak(-95, 52, 23, -68);
  peak(-49, 47, 43, -66);
  peak(17, 25, 25, -67);
  peak(38, 42, 40, -66);
  peak(93, 56, 25, -65);
  peak(-76, 75, 42, -51, true);
  peak(-42, 34, 36, -53, true);
  peak(65, 64, 43, -52, true);
  peak(95, 42, 23, -48, true);
  // Distant foothills on the return wall.
  paint('#4c486e', [edge, 0, far], [edge, 52, -24], [edge, 0, 52]);
  paint('#71608a', [edge, 0, far], [edge, 52, -24], [edge, 0, -12]);
  paint('#373c60', [edge, 0, -26], [edge, 38, 28], [edge, 0, depth]);

  for (const bank of [-edge, edge]) {
    paint('#524667', [bank, 0, -48], [bank * 0.83, 33, -47], [bank * 0.52, 23, -44], [bank * 0.08, 0, -48]);
    paint('#463e68', [bank, 0, -44], [bank * 0.9, 21, -44], [bank * 0.68, 25, -45], [bank * 0.33, 0, -44]);
    paint('#424063', [bank, 0, -44], [bank, 16, -44], [bank * 0.7, 31, -44], [bank * 0.41, 0, -44]);
  }
  wall('#ffac7c00', '#ffc992cc', [-edge, 24, -44], [edge, 24, -44], [edge, 0, -44], [-edge, 0, -44]);
  wall('#ffc591', '#3c657c', [-edge, 0, -44], [edge, 0, -44], [edge, 0, depth], [-edge, 0, depth]);
  // Cool mirrored ridges on both banks.
  for (const bank of [-edge, edge]) {
    paint('#855e8040', [bank, 0, -44], [bank * 0.14, 0, -44], [bank, 0, depth]);
    paint('#37486d71', [bank, 0, -44], [bank * 0.36, 0, -44], [bank * 0.72, 0, 48]);
    paint('#212e53a0', [bank, 0, -44], [bank * 0.74, 0, -44], [bank, 0, depth]);
    paint('#30365e66', [bank, 0, -25], [bank * 0.54, 0, -26], [bank * 0.65, 0, 49]);
  }
  for (let i = 0; i < 45; i++) {
    const x = 106 * Math.sin(i * 1.356);
    const z = 10 + 53 * Math.cos(i * 7.73);
    line('#fff4d354', [x - 9, 0, z], [x + 9, 0, z], 0.85);
  }
  for (const w of [42, 23, 11]) {
    wall(
      '#ffd2878c',
      '#ffc38d2a',
      [sunX - w * 0.62, 0, -44],
      [sunX + w * 0.62, 0, -44],
      [sunX + w + 45, 0, depth],
      [sunX - w + 45, 0, depth],
    );
  }
  for (let i = 0; i < 32; i++) {
    const z = -44 + 3.55 * i;
    const x = sunX + 10 + i + 6 * Math.sin(i * 12.06);
    const w = 17 + 10 * Math.cos(i * 1.3);
    line('#ffe1a577', [x - w, 0, z], [x + w, 0, z], 1.3);
    line('#fff0b8', [x - w / 2, 0, z], [x + w / 2, 0, z], 0.85);
  }

  function island(x: number, z: number, size: number) {
    const point = (dx: number, y: number): Point => [x + size * dx, size * y, z];
    paint('#181f39', point(-36, 0), point(-6, 12), point(36, 0));
    paint('#181f3966', point(-36, 0), point(-6, -6), point(36, 0));
    for (const [u, h] of [
      [-28, 10],
      [-21, 18],
      [-16, 22],
      [-10, 15],
      [-7, 36],
      [1, 21],
      [9, 28],
      [16, 18],
      [21, 11],
      [26, 8],
    ]) {
      for (let i = 0; i < 3; i++) {
        const top = h * (1 - i * 0.24);
        const w = h * (0.125 + i * 0.055);
        const y = top - h * 0.39;
        paint('#16223a', point(u, top), point(u - w, y), point(u + w, y));
      }
    }
    line('#ffc898', point(-36, 0), point(36, 0), 1);
    line('#eee2be66', point(-16, -4), point(18, -4), 0.7);
  }
  island(-93, -40, 0.68);
  island(86, -39, 0.86);
  island(104, -17, 0.38);
  return faces;
}

function glass() {
  const { faces, paint, wall, line } = layer();
  const d = depth;
  const x = edge;
  wall('#293752', '#192232', [-x, 0, d], [x, 0, d], [x, base, d], [-x, base, d]);
  wall('#275370', '#0f1729', [x, 0, d], [x, 0, -d], [x, base, -d], [x, base, d]);
  paint('#d7f0ff16', [x, 0, -45], [x, 0, -14], [x, base, 14], [x, base, -17]);
  paint('#d7f0ff0f', [x, 0, -5], [x, 0, 2], [x, base, 30], [x, base, 23]);
  for (let i = 0; i < 112; i++) {
    const h = 0.7 + 4.1 * levelAt(i, 112);
    const u = atSecond((i * SCORE_SECONDS) / 112);
    line('#f4ba82', [u, -30 + h, d], [u + 1.35, -30 + h, d], 2 * h);
  }
  for (const beat of JOURNEY_DOWNBEATS) {
    const u = atSecond(beat);
    line('#ff782b', [u - 0.8, 0, d], [u + 0.8, 0, d], -base);
  }
  const rim = '#ffe5bf99';
  for (const y of [sky, 0, base]) {
    line(y === 0 ? '#ffeecc' : rim, [-x, y, d], [x, y, d]);
    line(rim, [x, y, d], [x, y, -d]);
    if (y !== base) line(rim, [-x, y, -d], [-x, y, d]);
  }
  line(rim, [-x, sky, -d], [x, sky, -d]);
  line('#ffe5bf54', [-x, sky - 2, d], [x, sky - 2, d]);
  line('#ffe5bf54', [x, sky - 2, d], [x, sky - 2, -d]);
  for (const a of [-x, x]) {
    const b = Math.sign(a) * 11;
    line('#fff0d4', [a, sky, d], [a - b, sky, d], 1.6);
    line('#fff0d4', [a, sky, -d], [a - b, sky, -d], 1.6);
  }
  for (const a of [-x, x]) {
    for (const b of [-d, d]) {
      const y = b === d || a === x ? base : 0;
      paint(rim, [a, sky, b], [a + 1, sky, b], [a + 1, y, b], [a, y, b]);
    }
  }
  return faces;
}

function canoe() {
  const { faces, paint, line } = layer();
  const ink = '#161a32';
  paint('#221e3555', [-21, 0, -1], [21, 0, -1], [10, 0, 13], [-18, 0, 12]);
  line('#ffeabe', [-31, 0, -7], [-7, 0, 0], 1.2);
  line('#fff4c4', [-35, 0, 9], [-6, 0, 3], 1.5);
  line('#ffeabe', [-21, 0, 10], [-5, 0, 6], 0.85);
  line('#ffeabe', [-4, 0, 6], [24, 0, 1], 1.3);

  // Seated paddler, dark against the reflection, with a bright life jacket.
  paint(ink, [-10, 5, 0], [-7, 18, 0], [0, 16, 0], [5, 4, 0]);
  paint(ink, [1, 7, 0], [10, 12, 0], [16, 5, 0]);
  paint('#ff661c', [-9, 9, 1], [-8, 18, 1], [-2, 17, 1], [1, 8, 1]);
  paint(ink, ...disk(-2, 21, 0, 4.6));
  paint('#da5521', [-6, 23, 0], [-4, 26, 0], [0, 26, 0], [2, 23, 0]);
  line('#f38727', [-6, 23, 0], [5, 23, 0], 1.5);
  line(ink, [-3, 17, 2], [8, 14, 2], 3.7);
  line(ink, [7, 14, 2], [11, 19, 2], 2.7);

  // The gunwale and hull taper into raised ends.
  paint(ink, [-25, 11, 0], [-10, 8, 0], [0, 0, 0], [-16, 0, 0]);
  paint(ink, [-10, 8, 0], [10, 8, 0], [15, 0, 0], [-15, 0, 0]);
  paint(ink, [10, 8, 0], [25, 12, 0], [15, 0, 0], [0, 0, 0]);
  paint('#d84716', [-25, 11, 0], [-11, 8, 4], [12, 2, 4], [-14, 2, 4]);
  paint('#ff691b', [-11, 8, 4], [12, 8, 4], [14, 2, 4], [0, 2, 5]);
  paint('#ff751e', [12, 8, 4], [25, 12, 0], [14, 2, 4]);
  line('#ffa638', [-25, 11, 0], [-10, 8, 4], 1.5);
  line('#ffaf3d', [-10, 8, 4], [12, 8, 4], 1.5);
  line('#ffcc62', [12, 8, 4], [25, 12, 0], 1.5);
  return faces;
}

function paddle() {
  const { faces, paint } = layer();
  paint('#271331', [2.5, 8, 0], [5, 8, 0], [-7, -13, 4], [-9, -13, 4]);
  paint('#312039', [-7, -9, 3], [-3, -9, 3], [-8, -17, 4], [-12, -17, 4]);
  return faces;
}

function buoy() {
  const { faces, paint } = layer();
  paint('#ffd77455', ...disk(0, 0, 0, 9, true));
  paint('#ff6a21', ...disk(0, 0, 0, 6, true));
  paint('#ffd167', [-1, 0, 0], [1, 0, 0], [1, 8, 0], [-1, 8, 0]);
  paint('#ff762b66', ...disk(0, 10, 0, 7));
  paint('#ff6b15', ...disk(0, 10, 0, 4.7));
  paint('#fff1b7', ...disk(0, 10, 0, 2.4));
  return faces;
}

export function lakeModel() {
  const cursor = layer();
  cursor.paint('#fff2c6', [-1, 1, 0], [1, 1, 0], [1, base + 1, 0], [-1, base + 1, 0]);
  cursor.paint('#fff2c6', [-4, 2, 0], [4, 2, 0], [0, -4, 0]);
  return {
    landscape: landscape(),
    glass: glass(),
    canoe: canoe(),
    paddle: paddle(),
    buoy: buoy(),
    cursor: cursor.faces,
  };
}

export const buoyAt = (second: number): Point => [atSecond(second), 0, 64];
