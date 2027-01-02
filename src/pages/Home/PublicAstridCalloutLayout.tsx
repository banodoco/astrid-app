import { Component, createRef, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { STACKED_QUERY } from './publicAstridLayout';
import { PHONE_FOLD_ID, PHONE_FOLD_MS, PHONE_LAUNCHER_SIZE, connectorPrefix, isLowerPhoneLabel, phoneLauncher } from './publicAstridPhoneConnector';

export const CALLOUT_MOVE_MS = 720;
// Tablet cards swap sides of the editor. Leave the old socket in place
// while the stroke winds back, within the normal switching duration.
export const TABLET_DISCONNECT_MS = 155;
// Alternate connector choreography: lead, partially retract at a controlled speed,
// wait for an explicit extension time (or settled cards when entering Agent), then reconnect.
export const CALLOUT_VACUUM_LEAD_MS = 80;
// Retraction is deliberately slower than the previous 240/300ms collapse. The
// connector remains visible while the cards travel, then holds its residual stub.
export const CALLOUT_VACUUM_RETRACT_MS = 450;
export const CALLOUT_VACUUM_PHONE_RETRACT_MS = 360;
export const CALLOUT_VACUUM_EXTEND_MS = 380;
export const CALLOUT_VACUUM_PHONE_EXTEND_MS = 440;
export const CALLOUT_VACUUM_RECONNECT_STAGGER_MS = 140;
export const CALLOUT_VACUUM_SETTLE_MS = 24;
export const CALLOUT_VACUUM_POST_CONNECT_SETTLE_MS = 180;
// Keep the final control-point convergence finite so the last painted organic
// frame cannot be followed by an ungated canonical snap.
export const CALLOUT_VACUUM_CANONICALIZE_MS = 280;
export const CALLOUT_GEOMETRY_EPSILON_PX = 2;
export const CALLOUT_VACUUM_PRIME_DISTANCE_PX = 64;
export const CALLOUT_VACUUM_RESIDUAL_RATIO = 0.2;
// The organic control handoff is intentionally longer than the prime lead. The
// first painted curve must remain the exact synchronous prime, then let long
// moving connectors follow the new S-bend with a soft tail instead of taking a
// large fraction of a recomputed baseline on one compositor frame.
export const CALLOUT_CURVE_HANDOFF_MS = 480;
const CALLOUT_ROLL_MS = 560;
const PHONE_TITLE_SWAP_MS = 420;
const PHONE_LABEL = '.astrid-callout-toggle > span:first-child';
export type CalloutTransitionPhase = 'retracting' | 'waiting-for-layout' | 'extending' | 'canonicalizing';
export interface CalloutMove {
  epoch: number;
  phase: CalloutTransitionPhase;
  started: number;
  settledAt?: number;
  lowerLabel?: Animation;
  boxes: DOMRect[];
  destinations: DOMRect[];
  curves: number[][];
  /** The exact local SVG curves painted synchronously before the new audience layout is exposed. */
  primedCurves: number[][];
  /** Last painted time per slot; controls use it for a frame-rate-independent handoff. */
  curveLastPaintedAt: Array<number | undefined>;
  paintedCurves: number[][];
  /** Control velocities (px/ms), carried through the terminal latch. */
  curveVelocities: number[][];
  canonicalizeVelocities: number[][];
  canonicalizeFrom: number[][];
  /** Exact settled canonical curve captured per slot for the terminal frame. */
  canonicalTarget: number[][];
  canonicalizeStartedAt: Array<number | undefined>;
  canonicalFramePainted: boolean[];
  extensionStartedAt: Array<number | undefined>;
  staggerIndices: number[];
  pulseEpoch: Array<number | undefined>;
  retractLengths: Array<number | undefined>;
  targetReady: boolean[];
}
interface Props {
  audience: string;
  stageRef: RefObject<HTMLDivElement>;
  reducedMotion: boolean;
  active: boolean;
  move: MutableRefObject<CalloutMove | null>;
  children: ReactNode;
}
/** Keep in step with the phone breakpoint in PublicAstridShell.css. */
const PHONE_QUERY = '(max-width: 640px)';
interface Snapshot {
  epoch: number;
  origin: DOMRect;
  boxes: DOMRect[];
  curves: number[][];
  content: HTMLElement[][];
  conversation?: DOMRect;
  /** Static copies of each card and its connector, for a slot that fades in place instead of moving. */
  cardCopies: HTMLElement[];
  connectorCopies: SVGGElement[];
}
/** The live connector paths, never a fading copy's. */
const CONNECTOR_PATHS = ':scope > .astrid-callout-connectors:not([data-callout-ghost]) path';
const GHOST_FADE_MS = 280;
const GHOST_SCALE = .94;

function primeRetractedCurve(curve: number[]) {
  if (curve.length !== 8) return curve;
  const dx = curve[0] - curve[6];
  const dy = curve[1] - curve[7];
  const length = Math.hypot(dx, dy);
  if (!length) return curve;
  const distance = Math.min(
    Math.max(0, length - 24),
    Math.min(CALLOUT_VACUUM_PRIME_DISTANCE_PX, Math.max(32, length * 0.2)),
  );
  const progress = distance / length;
  return [curve[0], curve[1], curve[2], curve[3], curve[4], curve[5], curve[6] + dx * progress, curve[7] + dy * progress];
}

// The new subject starts closed, but the old note may still be open or
// halfway through folding. Keep its actual contents in the remaining
// space while the heading changes. A second press can carry this same
// inert layer through another reversal.
function keepClosingNote(card: HTMLElement, previous: HTMLElement) {
  const prior = previous.querySelector<HTMLElement>('.astrid-closing-note');
  const body = prior ?? previous.querySelector<HTMLElement>('.astrid-callout-body-inner');
  if (!body) return null;
  body.className = 'astrid-closing-note';
  body.setAttribute('inert', '');
  body.setAttribute('aria-hidden', 'true');
  card.append(body);
  return body;
}

// Capture the last painted pin once, before the editor starts moving.
// The wire uses stage coordinates, the paper uses its own border box.
// Keep the same exit edge and pin if the reader reverses halfway.
function sliding(card: HTMLElement) {
  return card.getAnimations?.().some(a => 'transitionProperty' in a && a.transitionProperty === 'translate');
}

function pinCallouts(root: HTMLElement) {
  const stage = root.getBoundingClientRect();
  const opening = root.closest('[data-astrid-direct-entry]');
  const pins = [...root.querySelectorAll('article')].map(card => {
    const dot = root.querySelector(`.astrid-callout-dot-start[data-callout="${card.dataset.callout}"]`);
    const box = card.getBoundingClientRect();
    if (!dot?.parentElement || !dot.hasAttribute('cx')) return null;
    const path = dot.parentElement.querySelector('path');
    const tip = dot.parentElement.querySelector<SVGCircleElement>('.astrid-callout-dot-end');
    if (!path || !tip || !box.width || !box.height) return null;
    const style = opening && getComputedStyle(card);
    const scale = style ? parseFloat(style.scale) || 1 : 1;
    const x = Number(dot.getAttribute('cx'));
    const y = Number(dot.getAttribute('cy'));
    return {
      card, wire: dot.parentElement, path, tip, x, y,
      fx: (x + stage.left - box.left) / box.width,
      fy: (y + stage.top - box.top) / box.height,
      px: (x + stage.left - box.left) / scale, py: (y + stage.top - box.top) / scale,
      exitX: box.left + box.width / 2 < window.innerWidth / 2 ? -box.right - 20 : window.innerWidth - box.left + 20,
      returning: !opening && (box.width < card.offsetWidth - 1 || sliding(card)),
      ink: style?.opacity ?? '',
      dash: opening || root.hasAttribute('data-note-return') ? getComputedStyle(path).strokeDashoffset : '',
    };
  });
  for (const pin of pins) {
    if (!pin) continue;
    // Losing the entrance animation must not flash a waiting card or
    // finish a half-drawn wire on the first frame of a swipe.
    pin.card.style.setProperty('--j-note-ink', pin.ink);
    pin.wire.style.setProperty('--j-note-dash', pin.dash);
    if (pin.returning) continue;
    pin.card.style.setProperty('--j-note-exit', `${Math.round(pin.exitX)}px`);
    pin.card.style.setProperty('--j-note-pin', `${pin.px.toFixed(1)}px ${pin.py.toFixed(1)}px`);
  }
  return pins.filter(pin => pin !== null);
}

// The editor stops tracking its targets when Home goes inactive. Keep the
// last drawn curve on the moving paper and reel its free tip back along it.
// Only the short unplug animation needs measurements, never the later scenes.
function withdrawWires(root: HTMLElement, pins: ReturnType<typeof pinCallouts>) {
  let frame = 0;
  const cables = pins.map(pin => ({ ...pin, length: pin.path.getTotalLength() }));
  const follow = () => {
    const stage = root.getBoundingClientRect();
    const positions = cables.map(({ card, path, length, fx, fy, x, y }) => {
      const drawn = 1 - parseFloat(getComputedStyle(path).strokeDashoffset);
      if (!(drawn > 0) || !path.getAnimations().some(a => a.playState === 'running')) return null;
      const box = card.getBoundingClientRect();
      return {
        dx: box.left + box.width * fx - stage.left - x,
        dy: box.top + box.height * fy - stage.top - y,
        point: path.getPointAtLength(length * drawn),
      };
    });
    positions.forEach((position, index) => {
      if (!position) return;
      const { wire, tip } = cables[index];
      wire.style.translate = `${position.dx}px ${position.dy}px`;
      tip.setAttribute('cx', String(position.point.x));
      tip.setAttribute('cy', String(position.point.y));
      tip.setAttribute('data-tip', 'travelling');
    });
    if (positions.some(Boolean)) frame = requestAnimationFrame(follow);
  };
  follow();
  return () => {
    cancelAnimationFrame(frame);
    for (const { wire } of cables) wire.style.removeProperty('translate');
  };
}

/** Capture before React changes audience attributes/layout; a layout-effect cleanup is too late.
 * Persistent slots let interrupted switches start from the actual currently painted geometry. */
export class PublicAstridCalloutLayout extends Component<Props> {
  private root = createRef<HTMLDivElement>();
  private animations: Animation[] = [];
  private transitionEpoch = 0;
  private pins: ReturnType<typeof pinCallouts> = [];
  private releaseWires?: () => void;

  // The phone keeps the editor fixed. Grow the real conversation from the
  // same corner as the launcher and reverse the live animation on a second tap.
  private fold: Animation | null = null;
  private footer: Animation | null = null;
  private clearFold = () => {
    this.footer?.cancel();
    this.footer = null;
    this.fold?.cancel();
    this.fold = null;
    this.root.current?.closest('.astrid-public-site')?.removeAttribute('data-phone-fold');
  };

  private foldConversation(root: HTMLElement, previous?: DOMRect) {
    if (this.fold) {
      this.fold.reverse();
      return;
    }
    const home = root.closest<HTMLElement>('.astrid-public-site');
    const card = home?.querySelector<HTMLElement>('.astrid-chat-surface');
    const strip = home?.querySelector<HTMLElement>('.astrid-timeline-surface');
    const stage = this.props.stageRef.current;
    if (!home || !card || !strip || !stage || !card.parentElement) return;
    home.dataset.phoneFold = '';
    const box = card.getBoundingClientRect();
    const corner = phoneLauncher(strip.getBoundingClientRect(), stage.getBoundingClientRect());
    const assembly = card.parentElement;
    const scale = assembly.getBoundingClientRect().width / assembly.offsetWidth;
    if (!Number.isFinite(scale) || !scale || !box.width || !box.height) return this.clearFold();
    const dx = (corner.x - box.left - box.width / 2) / scale;
    const dy = (corner.y - box.top - box.height / 2) / scale;
    // Keep scale and translate separate from the editor's transform. A
    // mid-fold scroll can then pull the card into the stack without a snap.
    const open = Number.parseFloat(getComputedStyle(card).scale) || 1;
    const fold = card.animate([
      { translate: `${dx}px ${dy}px`, scale: `${PHONE_LAUNCHER_SIZE * open / box.width} ${PHONE_LAUNCHER_SIZE * open / box.height}`, borderRadius: '50%' },
      { translate: '0 0', scale: String(open), borderRadius: '14px' },
    ], {
      id: PHONE_FOLD_ID, duration: PHONE_FOLD_MS, easing: 'cubic-bezier(.35, 0, .25, 1)', fill: 'both',
      direction: this.props.audience === 'app' ? 'reverse' : 'normal',
    });
    // The full conversation now includes the request again. Begin at
    // the exact crop visible under the old note. Its footer can finish
    // unfolding even if a second tap reverses the trip to the launcher.
    if (previous && previous.height < box.height - 1) {
      const offset = (previous.top - box.top) / scale;
      const hidden = (box.height - previous.height) / (open * scale);
      this.footer = card.animate([
        { translate: `0 ${offset}px`, clipPath: `inset(0 0 ${hidden}px 0 round 14px)` },
        { translate: '0 0', clipPath: 'inset(0 0 0 0 round 14px)' },
      ], { duration: 260, easing: 'cubic-bezier(.4, 0, .35, 1)', composite: 'add' });
    }
    this.fold = fold;
    fold.onfinish = () => { if (this.fold === fold) this.clearFold(); };
  }

  getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
    if (!this.props.reducedMotion && previous.active !== this.props.active) {
      const root = this.root.current!;
      if (!this.props.active) this.pins = pinCallouts(root);
      else {
        // A reversal can catch a half-retracted line. Redraw only the
        // missing length, starting with the tip still on the same curve.
        const offsets = this.pins.map(({ path }) => getComputedStyle(path).strokeDashoffset);
        this.pins.forEach(({ wire }, index) => wire.style.setProperty('--j-replug-start', offsets[index]));
      }
      root.toggleAttribute('data-note-return', this.props.active);
      // A quick turn should open from the visible position without waiting
      // for the editor's usual return delay.
      root.toggleAttribute('data-note-reversal', this.props.active && [...root.querySelectorAll('article')]
        .some(sliding));
    }
    if (previous.audience === this.props.audience || !this.props.active || this.props.reducedMotion) return null;
    const root = this.root.current!;
    // The audience switch drives its own draw. Retire the chapter
    // return animation before assigning a new endpoint to each slot.
    root.removeAttribute('data-note-return');
    const origin = root.getBoundingClientRect();
    const cards = [...root.querySelectorAll<HTMLElement>('article')];
    const epoch = ++this.transitionEpoch;
    this.props.move.current = {
      epoch,
      phase: 'retracting',
      started: performance.now(),
      boxes: cards.map(card => card.getBoundingClientRect()),
      destinations: [],
      curves: [],
      primedCurves: [],
      curveLastPaintedAt: [],
      paintedCurves: [],
      curveVelocities: [],
      canonicalizeVelocities: [],
      canonicalizeFrom: [],
      canonicalTarget: [],
      canonicalizeStartedAt: [],
      canonicalFramePainted: [],
      extensionStartedAt: cards.map(() => undefined),
      staggerIndices: [],
      pulseEpoch: cards.map(() => undefined),
      retractLengths: cards.map(() => undefined),
      targetReady: cards.map(() => false),
    };
    const phone = typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;
    const snapshot: Snapshot = {
      epoch,
      origin,
      boxes: cards.map(card => card.getBoundingClientRect()),
      conversation: phone && previous.audience === 'agent'
        ? root.closest('.astrid-public-site')?.querySelector('.astrid-chat-surface')?.getBoundingClientRect()
        : undefined,
      cardCopies: cards.map(card => card.cloneNode(true) as HTMLElement),
      connectorCopies: [...root.querySelectorAll<SVGPathElement>(CONNECTOR_PATHS)]
        .map(path => path.parentElement!.cloneNode(true) as SVGGElement),
      curves: [...root.querySelectorAll<SVGPathElement>(CONNECTOR_PATHS)].map((path, index) => {
        const current = (path.getAttribute('d')?.match(/-?\d+(?:\.\d+)?/g) ?? []).map((value, coordinate) => Number(value) + (coordinate % 2 ? origin.top : origin.left));
        // A tap during the initial drawing must not reveal the rest of the line.
        if (current.length === 8) {
          const offset = parseFloat(getComputedStyle(path).strokeDashoffset);
          if (offset > 0) return connectorPrefix(current, Math.max(0, 1 - offset));
        }
        // A target can briefly be unavailable during a reversal. Preserve that slot's
        // last known curve so the next move still has a real retract origin.
        return current.length === 8 ? current : this.props.move.current?.curves[index] ?? [];
      }),
      // Freeze both layers of an interrupted label handoff.
      content: cards.map(card => [...card.querySelectorAll<HTMLElement>(':scope > .astrid-callout-content, :scope > .astrid-callout-outgoing')].map(layer => {
        const clone = layer.cloneNode(true) as HTMLElement;
        const style = getComputedStyle(layer);
        if (layer.classList.contains('astrid-callout-content')) {
          const label = layer.querySelector<HTMLElement>(PHONE_LABEL);
          if (label) clone.querySelector<HTMLElement>(PHONE_LABEL)!.style.translate = getComputedStyle(label).translate;
        }
        Object.assign(clone.style, { opacity: style.opacity, translate: style.translate, width: style.width, position: 'absolute', inset: '0 auto auto 0' });
        return clone;
      })),
    };
    snapshot.curves.forEach((curve, index) => {
      const pending = this.props.move.current;
      if (pending && pending.epoch === epoch) pending.curves[index] = curve;
    });
    // A reconnect pulse belongs to the previous epoch's endpoint. Clear it before
    // React exposes the next audience so an interrupted switch cannot replay stale emphasis.
    root.querySelectorAll<SVGCircleElement>('.astrid-callout-ping').forEach((ping) => {
      ping.removeAttribute('data-astrid-reconnect-pulse');
    });
    return snapshot;
  }

  private stop = (clearMove = true, finishFold = false) => {
    this.animations.forEach(animation => animation.cancel());
    this.animations = [];
    if (clearMove) {
      if (!finishFold) this.clearFold();
      this.props.move.current = null;
    }
    this.root.current?.querySelectorAll<HTMLElement>('[data-layout-moving]').forEach(card => {
      card.removeAttribute('data-layout-moving');
      card.style.removeProperty('transform');
      card.style.removeProperty('translate');
      card.style.removeProperty('width');
      card.style.removeProperty('height');
      for (const property of ['left', 'top', 'right', 'bottom']) card.style.removeProperty(property);
    });
    this.root.current?.querySelectorAll('.astrid-callout-outgoing, .astrid-closing-note, [data-callout-ghost]').forEach(layer => layer.remove());
    this.root.current?.querySelectorAll<HTMLElement>('article > .astrid-callout-content').forEach(layer => layer.style.removeProperty('width'));
    this.root.current?.querySelectorAll<SVGCircleElement>('.astrid-callout-ping').forEach((ping) => {
      ping.removeAttribute('data-astrid-reconnect-pulse');
    });
  };

  componentDidUpdate(previous: Props, _state: unknown, snapshot: Snapshot | null) {
    if (previous.active !== this.props.active || this.props.reducedMotion) {
      this.releaseWires?.();
      this.releaseWires = undefined;
      const root = this.root.current!;
      if (!this.props.active && !this.props.reducedMotion && root.closest('[data-journey-from="1"]:not([data-journey="1"])')) {
        this.releaseWires = withdrawWires(root, this.pins);
      }
      if (this.props.active || this.props.reducedMotion) this.pins = [];
    }
    if (!this.props.active || this.props.reducedMotion) {
      // Only a visible departure into the stack can finish in motion.
      const home = this.fold && this.root.current?.closest<HTMLElement>('.astrid-public-site');
      const finish = !this.props.reducedMotion && home?.dataset.journey === '2'
        && home.dataset.astridVisualActive === 'true' && window.matchMedia(PHONE_QUERY).matches;
      this.stop(true, finish && home?.dataset.audience === 'app');
      return;
    }
    if (this.fold && !window.matchMedia(PHONE_QUERY).matches) this.clearFold();
    if (previous.audience === this.props.audience || !snapshot) return;
    this.stop(false);
    const root = this.root.current!;
    const cards = [...root.querySelectorAll<HTMLElement>('article')];
    if (!cards.every(card => typeof card.animate === 'function')) return;
    const origin = root.getBoundingClientRect();
    const destinations = cards.map(card => card.getBoundingClientRect());
    const move = this.props.move.current;
    if (!move || move.epoch !== snapshot.epoch) return;
    // Keep the desktop choreography tied to positions as the copy changes.
    // App's upper right, lower right and lower left feed Agent's upper left,
    // right and lower left. The return still uses the original direct path.
    const phone = typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;
    const tablet = !phone && typeof window.matchMedia === 'function' && window.matchMedia(STACKED_QUERY).matches;
    if (phone) this.foldConversation(root, snapshot.conversation);
    // Phone chips keep their place both ways: left stays left (Effects <-> Community), right stays right
    // (Timeline <-> Workflows), and the bottom chip stays below (Models <-> Tools).
    const sourceOrder = previous.audience === 'app' && this.props.audience === 'agent'
      ? [1, 2, 0]
      : phone && snapshot.boxes.length === 3
        ? [2, 0, 1]
        : snapshot.boxes.map((_, index) => index);
    const sourceBoxes = sourceOrder.map(index => snapshot.boxes[index]);
    const above = (box: DOMRect, stage: DOMRect) => box.top + box.height / 2 < stage.top + stage.height / 2;
    const fadesInPlace = cards.map((_, index) => phone && !!sourceBoxes[index] && !!destinations[index]
      && above(sourceBoxes[index], snapshot.origin) !== above(destinations[index], origin));
    // A fading slot's connector grows out from under its new card instead of retracting across the demo.
    const sourceCurves = sourceOrder.map((index, slot) => {
      if (!fadesInPlace[slot]) return snapshot.curves[index];
      const to = destinations[slot];
      const centre = [to.left + to.width / 2, to.top + to.height / 2];
      return [...centre, ...centre, ...centre, ...centre];
    });
    const sourceContent = sourceOrder.map(index => snapshot.content[index]);
    move.boxes = sourceBoxes;
    move.destinations = destinations;
    move.curves = sourceCurves;
    move.primedCurves = cards.map(() => []);
    move.curveLastPaintedAt = cards.map(() => undefined);
    move.paintedCurves = cards.map(() => []);
    move.curveVelocities = cards.map(() => []);
    move.canonicalizeVelocities = cards.map(() => []);
    move.canonicalizeFrom = cards.map(() => []);
    move.canonicalTarget = cards.map(() => []);
    move.canonicalizeStartedAt = cards.map(() => undefined);
    move.canonicalFramePainted = cards.map(() => false);
    // A mobile audience change can shift the stage origin. Rebase the captured SVG before paint;
    // the upper paths and the desktop paths already start their contraction here.
    root.querySelectorAll<SVGPathElement>(CONNECTOR_PATHS).forEach((path, index) => {
      // The lower phone connection rolls to the other edge of the label.
      // Keep that starting point intact for the first frame of the trip.
      const roll = phone && isLowerPhoneLabel(path.dataset.callout);
      const initial = roll || tablet ? sourceCurves[index] : primeRetractedCurve(sourceCurves[index]);
      const curve = initial.map((value, coordinate) => value - (coordinate % 2 ? origin.top : origin.left));
      if (curve.length !== 8) return;
      move.primedCurves[index] = curve;
      move.paintedCurves[index] = curve.slice();
      path.setAttribute('d', `M${curve[0]} ${curve[1]} C${curve.slice(2).join(' ')}`);
      path.setAttribute('data-connector-target', 'transition');
      const dots = path.parentElement!.querySelectorAll('circle[data-callout]');
      dots.forEach((dot, i) => {
        dot.setAttribute('cx', String(curve[i ? 6 : 0]));
        dot.setAttribute('cy', String(curve[i ? 7 : 1]));
      });
    });
    const ghostConnectors = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ghostConnectors.setAttribute('class', 'astrid-callout-connectors');
    ghostConnectors.setAttribute('aria-hidden', 'true');
    ghostConnectors.setAttribute('data-callout-ghost', '');
    // The copied connector was drawn against the old stage origin.
    ghostConnectors.style.translate = `${snapshot.origin.left - origin.left}px ${snapshot.origin.top - origin.top}px`;
    const fadeInPlace = (card: HTMLElement, index: number): Animation[] => {
      const from = sourceBoxes[index];
      const source = sourceOrder[index];
      const ghost = document.createElement('div');
      ghost.className = card.className;
      ghost.setAttribute('aria-hidden', 'true');
      ghost.setAttribute('inert', '');
      ghost.setAttribute('data-callout-ghost', '');
      ghost.append(...snapshot.cardCopies[source].childNodes);
      Object.assign(ghost.style, {
        left: `${from.left - origin.left}px`, top: `${from.top - origin.top}px`, right: 'auto', bottom: 'auto',
        width: `${from.width}px`, height: `${from.height}px`, margin: '0', animation: 'none', pointerEvents: 'none',
      });
      root.append(ghost);
      const connector = snapshot.connectorCopies[source];
      if (connector) {
        connector.querySelectorAll<SVGElement>('path, circle').forEach(part => { part.style.animation = 'none'; });
        ghostConnectors.append(connector);
        if (!ghostConnectors.isConnected) root.prepend(ghostConnectors);
      }
      const fadeOut = { duration: GHOST_FADE_MS, easing: 'ease-in', fill: 'forwards' } as const;
      const out = ghost.animate([{ opacity: 1, scale: '1' }, { opacity: 0, scale: `${GHOST_SCALE}` }], fadeOut);
      const outConnector = connector?.animate([{ opacity: 1 }, { opacity: 0 }], fadeOut);
      out.onfinish = () => {
        if (!this.animations.includes(out)) return;
        ghost.remove();
        connector?.remove();
        if (!ghostConnectors.childElementCount) ghostConnectors.remove();
      };
      const fadeIn = card.animate([{ opacity: 0, scale: `${GHOST_SCALE}` }, { opacity: 1, scale: '1' }], {
        duration: CALLOUT_MOVE_MS - GHOST_FADE_MS / 2, delay: GHOST_FADE_MS / 2, easing: 'cubic-bezier(.2, .6, .35, 1)', fill: 'backwards',
      });
      return outConnector ? [out, outConnector, fadeIn] : [out, fadeIn];
    };
    this.animations = cards.flatMap((card, index) => {
      if (fadesInPlace[index]) return fadeInPlace(card, index);
      const from = sourceBoxes[index];
      const to = destinations[index];
      const content = card.querySelector<HTMLElement>(':scope > .astrid-callout-content')!;
      const padding = getComputedStyle(card);
      content.style.width = `${content.getBoundingClientRect().width}px`;
      const horizontalPadding = parseFloat(padding.paddingLeft) + parseFloat(padding.paddingRight);
      const outgoing = document.createElement('div');
      outgoing.className = 'astrid-callout-outgoing';
      outgoing.setAttribute('aria-hidden', 'true');
      outgoing.setAttribute('inert', '');
      Object.assign(outgoing.style, {
        position: 'absolute',
        top: padding.paddingTop,
        left: padding.paddingLeft,
        width: `${Math.max(0, from.width - horizontalPadding)}px`,
        transformOrigin: 'top left',
        pointerEvents: 'none',
      });
      outgoing.append(...sourceContent[index]);
      card.append(outgoing);
      // Animate from the captured geometry with a FLIP transform. The cards deliberately
      // alternate between CSS `left` and `right` anchors across audiences; animating those
      // positional properties directly lets the browser re-resolve the opposite anchor and
      // produces a one-frame jump on the third card. The final CSS layout stays authoritative,
      // while transform carries the card from its old box to the new one.
      const dx = from.left - to.left;
      const note = phone && from.height > to.height + .5
        ? keepClosingNote(card, snapshot.cardCopies[sourceOrder[index]])
        : null;
      const lift = note && isLowerPhoneLabel(card.dataset.callout) ? from.height - to.height : 0;
      const dy = from.top - to.top + lift;
      const frame = (box: DOMRect, transform: string) => ({
        transform,
        translate: '0 0',
        width: `${box.width}px`, height: `${box.height}px`,
      });
      card.dataset.layoutMoving = 'true';
      // The destination's CSS may anchor the card from the right/bottom. Changing
      // its width/height would then move its base position as well as the FLIP
      // transform (and jump on reversals). Pin the destination's top-left for the
      // duration so only the explicit transform and dimensions own the motion.
      card.style.left = `${to.left - origin.left}px`;
      card.style.top = `${to.top - origin.top}px`;
      card.style.right = 'auto';
      card.style.bottom = 'auto';
      // Prime the captured FLIP frame synchronously. Without this, a reversal can
      // expose the destination layout for one commit before WAAPI applies frame 0.
      card.style.setProperty('transform', `translate(${dx}px, ${dy}px)`);
      card.style.setProperty('translate', lift ? `0 ${-lift}px` : '0 0');
      card.style.setProperty('width', `${from.width}px`);
      card.style.setProperty('height', `${from.height}px`);
      const linked = phone && isLowerPhoneLabel(card.dataset.callout);
      const delay = tablet ? TABLET_DISCONNECT_MS : 0;
      const animation = card.animate([
        frame(from, `translate(${dx}px, ${dy}px)`),
        frame(to, 'translate(0, 0)'),
      ], {
        delay, duration: CALLOUT_MOVE_MS - delay, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: linked ? 'both' : 'none',
      });
      // This label changes which edge the line plugs into. WebKit may
      // advance a compositor transform while the SVG still shows the
      // previous frame. Let the connector paint both on the same clock.
      if (linked && typeof animation.pause === 'function') {
        animation.pause();
        animation.currentTime = 0;
        move.lowerLabel = animation;
      }
      // Height and vertical offset share the shorter disclosure clock.
      // Width and horizontal motion keep the ordinary 720 ms handoff.
      const close = note && card.animate([
        { height: `${from.height}px`, translate: `0 ${-lift}px` },
        { height: `${to.height}px`, translate: '0 0' },
      ], { duration: 205, easing: 'cubic-bezier(.22, .61, .36, 1)', fill: 'both' });
      animation.onfinish = () => {
        // A reversal replaces the move; late callbacks must not settle the new transition.
        if (!this.animations.includes(animation)) return;
        card.removeAttribute('data-layout-moving');
        card.style.removeProperty('transform');
        card.style.removeProperty('translate');
        card.style.removeProperty('width');
        card.style.removeProperty('height');
        for (const property of ['left', 'top', 'right', 'bottom']) card.style.removeProperty(property);
        content.style.removeProperty('width');
        if (linked) animation.cancel();
        close?.cancel();
        note?.remove();
        outgoing.remove();
      };
      // Roll each label through its slot with the sentence below the editor.
      // Moving just the type keeps the live chapter and disclosure targets still.
      const label = phone && content.querySelector<HTMLElement>(PHONE_LABEL);
      if (label) {
        const rise = this.props.audience === 'agent' ? to.height : -to.height;
        const motion = { duration: PHONE_TITLE_SWAP_MS, easing: 'cubic-bezier(.44, 0, .2, 1)' };
        // Clip any earlier roll at the edge where it was interrupted. Its
        // translated copy must not reappear from behind the new label.
        if (lift) {
          outgoing.style.top = 'auto';
          outgoing.style.bottom = '0';
        }
        outgoing.style.height = lift ? 'var(--astrid-phone-chip)' : `${to.height}px`;
        outgoing.style.overflow = 'clip';
        return [
          animation,
          ...(close ? [close] : []),
          label.animate([{ translate: `0 ${rise}px` }, { translate: '0 0' }], motion),
          outgoing.animate([{ translate: '0 0' }, { translate: `0 ${-rise}px` }], { ...motion, fill: 'forwards' }),
        ];
      }

      // Clip any earlier roll at the edge where it was interrupted.
      outgoing.style.height = `${from.height}px`;
      outgoing.style.overflow = 'clip';
      // Roll both faces through the travelling frame on one clock. Use
      // the height of the upper face, so unequal cards never overlap or
      // leave an empty frame in the middle. Reverse on the way to App.
      const rise = this.props.audience === 'agent' ? from.height : -to.height;
      const roll = { delay, duration: CALLOUT_ROLL_MS, easing: 'cubic-bezier(.44, 0, .2, 1)', fill: 'backwards' as const };
      return [
        animation,
        content.animate([{ translate: `0 ${rise}px` }, { translate: '0 0' }], roll),
        outgoing.animate([{ translate: '0 0' }, { translate: `0 ${-rise}px` }], { ...roll, fill: 'forwards' }),
      ];
    });
  }

  componentWillUnmount() {
    this.releaseWires?.();
    this.stop();
  }

  render() {
    return <div ref={this.root} className="astrid-callouts" data-audience={this.props.audience}
      aria-label={this.props.audience === 'agent' ? 'Example agent capabilities' : 'How the editor fits together'}>
      {this.props.children}
    </div>;
  }
}
