import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { VisionMarkdown } from './VisionMarkdown';
import type { PublicVisionMilestone, PublicVisionProject, PublicVisionRoadmapRelease } from './publicVisionContent';
import { latestPublishedRelease } from './publicVisionHighlights';
import { VisionRoadmapSigil } from './VisionRoadmapSigil';
import './VisionRoadmap.css';

type Target =
  | { kind: 'milestone'; milestone: PublicVisionMilestone }
  | { kind: 'group'; milestone: PublicVisionMilestone }
  | { kind: 'release'; milestone: PublicVisionMilestone; release: PublicVisionRoadmapRelease };
type Interaction = 'hover' | 'tap' | 'keyboard';
type OpenTarget = { target: Target; anchor: HTMLButtonElement; mode: Interaction };
type OpenRelease = { release: PublicVisionRoadmapRelease; anchor: HTMLButtonElement; mode: Interaction };
const isPhone = () => window.matchMedia('(max-width: 760px) and ((width < 720px) or (height < 600px) or (not (pointer: coarse)))').matches;
const canHover = () => !isPhone() && window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

const keyFor = (target: Target) => target.kind + ':' +
  (target.kind === 'release' ? target.release.number : target.milestone.version);

// Break the canonical title into two lines without changing its words.
const ROADMAP_BREAKS: Record<string, number> = {
  'Dependable foundations': 1,
  'Proven and fast': 1,
  'Extensible foundations': 1,
  'Cloud activation': 1,
  'Second modality: image': 2,
  'Additional primitives': 1,
  'Connected workspace': 1,
  'Build your own foundations': 3,
  'Share creative workspaces': 2,
  'Open creative ecosystem': 2,
};

function MilestoneLabel({ title }: { title: string }) {
  const words = title.split(' ');
  const split = ROADMAP_BREAKS[title] ?? Math.ceil(words.length / 2);
  return <span className="astrid-roadmap-focus" aria-hidden="true">
    <span>{words.slice(0, split).join(' ')}</span><span>{words.slice(split).join(' ') || '\u00a0'}</span>
  </span>;
}

function ReleaseMark({ release }: { release: PublicVisionRoadmapRelease }) {
  return <span aria-hidden="true" className="astrid-roadmap-mark" data-kind={release.kind} data-state={release.state} />;
}

function ReleaseRow({ release, selected, onHover, onActivate }: {
  release: PublicVisionRoadmapRelease;
  selected: boolean;
  onHover: (event: PointerEvent<HTMLButtonElement>, release: PublicVisionRoadmapRelease) => void;
  onActivate: (event: MouseEvent<HTMLButtonElement>, release: PublicVisionRoadmapRelease) => void;
}) {
  return <li className="astrid-roadmap-release-row">
    <button type="button" className="astrid-roadmap-release-open" data-state={release.state} aria-expanded={selected}
      aria-controls={selected ? 'astrid-roadmap-release-details' : undefined}
      onPointerEnter={event => onHover(event, release)}
      onPointerMove={event => onHover(event, release)}
      onClick={event => onActivate(event, release)}>
      <ReleaseMark release={release} />
      <span className="astrid-roadmap-release-copy">
        <span>R{release.number} — {release.title}</span>
        <span className="astrid-roadmap-meta">{release.kind} · {release.state === 'Final' ? 'Final brief' : release.state}</span>
      </span>
      <span className="astrid-roadmap-release-chevron" aria-hidden="true">›</span>
    </button>
  </li>;
}

function ProjectLinks({ ids, projects, title, targeted = false }: {
  ids: string[]; projects: Map<string, PublicVisionProject>; title: string; targeted?: boolean;
}) {
  const linked = ids.flatMap(id => {
    const project = projects.get(id);
    return project ? [project] : [];
  });
  return linked.length ? <div className="astrid-roadmap-projects" data-targeted={targeted || undefined}>
    <h4>{title}</h4>
    {targeted && <p className="astrid-roadmap-target-note">Strategic targets, not allocated to a release.</p>}
    <ul>{linked.map(project => <li key={project.id}>
      <a href={project.githubUrl} target="_blank" rel="noreferrer">{project.title} ↗</a>
    </li>)}</ul>
  </div> : null;
}

function RoadmapDetails({ target, projects, selectedRelease, onReleaseHover, onReleaseActivate }: {
  target: Target;
  projects: Map<string, PublicVisionProject>;
  selectedRelease?: number;
  onReleaseHover: (event: PointerEvent<HTMLButtonElement>, release: PublicVisionRoadmapRelease) => void;
  onReleaseActivate: (event: MouseEvent<HTMLButtonElement>, release: PublicVisionRoadmapRelease) => void;
}) {
  const milestone = target.milestone;
  if (target.kind === 'release') {
    const release = target.release;
    return <>
      <p className="astrid-roadmap-meta">Release {release.number} · {release.kind} · {release.state === 'Final' ? 'Final brief' : release.state} · toward {milestone.version}</p>
      <h3>{release.title}</h3>
      <VisionMarkdown>{release.highlightMarkdown}</VisionMarkdown>
      <ProjectLinks ids={release.projectIds} projects={projects} title="Included projects" />
      <a className="astrid-roadmap-source" href={release.githubUrl} target="_blank" rel="noreferrer">Read release brief ↗</a>
    </>;
  }
  const completed = target.kind === 'milestone'
    ? Array.from(new Set(milestone.releases.flatMap(release => release.projectIds)))
      .filter(id => projects.get(id)?.status === 'done')
    : [];
  const targets = milestone.targetedProjectIds;
  return <>
    <p className="astrid-roadmap-meta">{target.kind === 'group' ? 'Releases toward ' : 'Milestone '}{milestone.version}</p>
    <h3>{target.kind === 'group' ? milestone.releases.length + ' releases' : milestone.title}</h3>
    {target.kind === 'milestone' && <>
      {(completed.length > 0 || targets.length > 0) && <div className="astrid-roadmap-comparison">
        <ProjectLinks ids={completed} projects={projects} title={`Completed projects (${completed.length})`} />
        <ProjectLinks ids={targets} projects={projects} title={`Targeted projects (${targets.length})`} targeted />
      </div>}
      <VisionMarkdown>{milestone.aimMarkdown}</VisionMarkdown>
      <h4>How we will prove it</h4>
      <VisionMarkdown>{milestone.proofMarkdown}</VisionMarkdown>
    </>}
    {milestone.releases.length > 0 && <>
      <h4>{target.kind === 'group' ? 'In release order' : 'Releases toward ' + milestone.version}</h4>
      <ol className="astrid-roadmap-release-list">{milestone.releases.map(release =>
        <ReleaseRow key={release.number} release={release} selected={selectedRelease === release.number}
          onHover={onReleaseHover} onActivate={onReleaseActivate} />)}</ol>
    </>}
  </>;
}

// Horizontal scrolling only moves the thumb. Keep it independent of the
// timeline so dragging it does not rebuild every milestone and its handlers.
function RoadmapScrollControl({ scroll, visible }: { scroll: RefObject<HTMLDivElement>; visible: boolean }) {
  const [overflow, setOverflow] = useState({ max: 0, value: 0, thumb: 100 });
  useEffect(() => {
    const element = scroll.current;
    if (!visible || !element) return;
    const measure = () => {
      const { scrollWidth, clientWidth, scrollLeft } = element;
      const max = Math.max(0, Math.round(scrollWidth - clientWidth));
      const value = clamp(Math.round(scrollLeft), 0, max);
      const thumb = Math.min(100, 100 * clientWidth / Math.max(1, scrollWidth));
      setOverflow(previous => previous.max === max && previous.value === value && previous.thumb === thumb
        ? previous : { max, value, thumb });
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    element.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      element.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [scroll, visible]);

  if (!overflow.max) return null;
  return <div className="astrid-roadmap-scroll-control">
    <span aria-hidden="true">‹</span>
    <input type="range" min={0} max={overflow.max} value={overflow.value}
      aria-label="Scroll roadmap horizontally"
      style={{ '--scroll-thumb': overflow.thumb + '%' } as CSSProperties}
      onChange={event => { if (scroll.current) scroll.current.scrollLeft = Number(event.currentTarget.value); }} />
    <span aria-hidden="true">›</span>
  </div>;
}

/** All positions are version intervals, not a calendar or a publication forecast. */
export const VisionRoadmap = memo(function VisionRoadmap({ milestones, projects, visible = true }: {
  milestones: PublicVisionMilestone[]; projects: PublicVisionProject[];
  visible?: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const releasePopover = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const releaseTimer = useRef<number | undefined>(undefined);
  const active = useRef<OpenTarget | null>(null);
  const activeRelease = useRef<OpenRelease | null>(null);
  const pointer = useRef('');
  const primaryScrollTime = useRef(-Infinity);
  const primaryPlacement = useRef<{ side: 'left' | 'right'; topLimit: number; bottomLimit: number; childWidth: number } | null>(null);
  const [open, setOpen] = useState<OpenTarget | null>(null);
  const [secondary, setSecondary] = useState<OpenRelease | null>(null);
  const showingDetails = open !== null;

  function cancelClose() {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  }
  function cancelReleaseClose() {
    window.clearTimeout(releaseTimer.current);
    releaseTimer.current = undefined;
  }
  function closeRelease(restoreFocus = false) {
    cancelReleaseClose();
    const previous = activeRelease.current;
    activeRelease.current = null;
    setSecondary(null);
    if (restoreFocus) window.requestAnimationFrame(() => previous?.anchor.focus({ preventScroll: true }));
  }
  function dismiss(restoreFocus = false) {
    cancelClose();
    closeRelease();
    const previous = active.current;
    active.current = null;
    setOpen(null);
    if (restoreFocus) previous?.anchor.focus({ preventScroll: true });
  }
  function deferClose() {
    if (active.current?.mode !== 'hover' || closeTimer.current !== undefined) return;
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = undefined;
      if (active.current?.mode === 'hover') dismiss();
    }, 280);
  }
  function deferReleaseClose() {
    if (activeRelease.current?.mode !== 'hover' || releaseTimer.current !== undefined) return;
    releaseTimer.current = window.setTimeout(() => {
      releaseTimer.current = undefined;
      if (activeRelease.current?.mode === 'hover') closeRelease();
    }, 240);
  }
  function show(target: Target, anchor: HTMLButtonElement, mode: Interaction) {
    cancelClose();
    if (active.current && keyFor(active.current.target) === keyFor(target) && active.current.mode === mode) return;
    closeRelease();
    primaryScrollTime.current = -Infinity;
    const next = { target, anchor, mode };
    active.current = next;
    setOpen(next);
  }
  function showRelease(release: PublicVisionRoadmapRelease, anchor: HTMLButtonElement, mode: Interaction) {
    cancelClose();
    cancelReleaseClose();
    if (activeRelease.current?.release.number === release.number && activeRelease.current.mode === mode) return;
    const next = { release, anchor, mode };
    activeRelease.current = next;
    setSecondary(next);
  }
  function activate(event: MouseEvent<HTMLButtonElement>, target: Target) {
    // A mouse click does not pin a transient hover card. Touch and keyboard
    // are explicit toggles, independent of the browser's synthetic hover.
    const mode: Interaction = event.detail === 0 ? 'keyboard'
      : pointer.current === 'touch' || pointer.current === 'pen' || !canHover() ? 'tap' : 'hover';
    if (mode !== 'hover' && active.current?.mode !== 'hover' &&
        active.current && keyFor(active.current.target) === keyFor(target)) {
      dismiss();
      return;
    }
    show(target, event.currentTarget, mode);
    if (mode === 'keyboard') window.requestAnimationFrame(() => popover.current?.querySelector<HTMLButtonElement>('.astrid-roadmap-close')?.focus({ preventScroll: true }));
  }
  function activateRelease(event: MouseEvent<HTMLButtonElement>, release: PublicVisionRoadmapRelease) {
    const mode: Interaction = event.detail === 0 ? 'keyboard'
      : pointer.current === 'touch' || pointer.current === 'pen' || !canHover() ? 'tap' : 'hover';
    if (mode !== 'hover' && activeRelease.current?.release.number === release.number) {
      closeRelease(true);
      return;
    }
    showRelease(release, event.currentTarget, mode);
    if (mode === 'keyboard') window.requestAnimationFrame(() => releasePopover.current?.querySelector<HTMLButtonElement>('.astrid-roadmap-close')?.focus({ preventScroll: true }));
  }

  // Fixed, measured cards use viewport coordinates rather than the bottom
  // of the section. Flip above when needed and cap the internal scroll area.
  useLayoutEffect(() => {
    primaryPlacement.current = null;
    const card = popover.current;
    if (!card || !open) return;
    const body = card.querySelector<HTMLElement>('.astrid-roadmap-detail-body');
    if (body) body.scrollTop = 0;
    if (isPhone()) return;
    const margin = 12;
    const gap = 8;
    const viewportWidth = document.documentElement.clientWidth;
    const header = document.querySelector('.astrid-vision-bar')?.getBoundingClientRect();
    const topLimit = Math.min(window.innerHeight / 3, Math.max(margin, (header?.bottom ?? 0) + gap));
    const bottomLimit = window.innerHeight - margin;
    const maxHeight = Math.max(80, bottomLimit - topLimit);
    const anchor = open.anchor.getBoundingClientRect();
    const reserve = open.target.kind !== 'release' && open.target.milestone.releases.length > 0;
    const width = Math.min(380, reserve ? Math.floor((viewportWidth - 2 * margin - gap) / 2) : viewportWidth - 2 * margin);
    const childWidth = Math.min(340, Math.floor((viewportWidth - 2 * margin - gap) / 2));
    card.style.width = width + 'px';
    card.style.maxHeight = Math.min(520, maxHeight) + 'px';
    const desired = card.getBoundingClientRect().height;
    const center = anchor.left + anchor.width / 2;
    let left = clamp(center - width / 2, margin, viewportWidth - width - margin);
    // Keep room for a second, independent release card without moving the
    // primary card when a row is hovered.
    const side = center < viewportWidth / 2 ? 'right' : 'left';
    if (reserve) left = side === 'right'
      ? clamp(left, margin, viewportWidth - margin - width - childWidth - gap)
      : clamp(left, margin + childWidth + gap, viewportWidth - margin - width);
    const below = bottomLimit - anchor.bottom - gap;
    const above = anchor.top - gap - topLimit;
    const useBelow = below >= desired || below >= above;
    const space = Math.max(0, useBelow ? below : above);
    // Extremely short viewports still get an internally scrolling card.
    const heightLimit = Math.min(520, maxHeight, Math.max(160, space));
    card.style.maxHeight = heightLimit + 'px';
    const height = card.getBoundingClientRect().height;
    const top = clamp(useBelow ? anchor.bottom + gap : anchor.top - gap - height,
      topLimit, bottomLimit - height);
    card.style.left = left + 'px';
    card.style.top = top + 'px';
    card.style.visibility = 'visible';
    primaryPlacement.current = { side, topLimit, bottomLimit, childWidth };
  }, [open]);

  // A secondary release must never resize, remeasure or reset the primary
  // card's scroll area. Its position depends on the settled primary geometry.
  useLayoutEffect(() => {
    const child = releasePopover.current;
    const parent = popover.current;
    const placement = primaryPlacement.current;
    if (!child || !parent || !secondary || !placement || isPhone()) return;
    const { side, topLimit, bottomLimit, childWidth } = placement;
    const margin = 12;
    const gap = 8;
    const rect = parent.getBoundingClientRect();
    child.style.width = childWidth + 'px';
    child.style.maxHeight = Math.min(520, Math.max(80, bottomLimit - topLimit)) + 'px';
    const height = child.getBoundingClientRect().height;
    const row = secondary.anchor.getBoundingClientRect();
    const left = side === 'right' ? rect.right + gap : rect.left - childWidth - gap;
    child.style.left = clamp(left, margin, document.documentElement.clientWidth - childWidth - margin) + 'px';
    child.style.top = clamp(row.top, topLimit, bottomLimit - height) + 'px';
    child.style.visibility = 'visible';
    const body = child.querySelector<HTMLElement>('.astrid-roadmap-detail-body');
    if (body) body.scrollTop = 0;
  }, [secondary]);

  useEffect(() => {
    if (!visible) {
      if (active.current) dismiss();
      return;
    }
    // These global listeners only keep an open card positioned or dismiss
    // it. Pointer type for the first activation is captured on the section.
    if (!showingDetails) return;
    const contains = (element: HTMLElement | null | undefined, target: EventTarget | null) =>
      target instanceof Node && !!element?.contains(target);
    const outside = (event: globalThis.PointerEvent) => {
      const node = event.target;
      const marker = node instanceof Element && node.closest('.astrid-roadmap-milestone, .astrid-roadmap-release, .astrid-roadmap-group');
      if (!contains(popover.current, node) && !contains(releasePopover.current, node) &&
          !(marker && root.current?.contains(marker))) dismiss();
    };
    const move = (event: globalThis.PointerEvent) => {
      if (event.pointerType !== 'mouse' || !active.current) return;
      const node = event.target;
      const overPrimary = contains(popover.current, node);
      const overSecondary = contains(releasePopover.current, node);
      if (contains(active.current.anchor, node) || overPrimary || overSecondary) cancelClose();
      else deferClose();
      if (overSecondary || contains(activeRelease.current?.anchor, node)) cancelReleaseClose();
      else if (overPrimary) deferReleaseClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !active.current) return;
      if (activeRelease.current) closeRelease(true);
      else dismiss(true);
    };
    // A page scroll invalidates an anchored card. Scrolling inside either
    // detail card is independent and must not dismiss it.
    const pageScroll = () => { if (active.current) dismiss(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape);
    window.addEventListener('resize', pageScroll);
    window.addEventListener('scroll', pageScroll, { passive: true });
    return () => {
      cancelClose();
      cancelReleaseClose();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('resize', pageScroll);
      window.removeEventListener('scroll', pageScroll);
    };
    // Event handlers operate on live refs, not render-time state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, showingDetails]);

  const bindings = (target: Target) => ({
    'aria-expanded': !!open && keyFor(open.target) === keyFor(target),
    'aria-controls': open && keyFor(open.target) === keyFor(target) ? 'astrid-roadmap-details' : undefined,
    onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'mouse' && canHover()) show(target, event.currentTarget, 'hover');
    },
    onPointerLeave: deferClose,
    onClick: (event: MouseEvent<HTMLButtonElement>) => activate(event, target),
  });
  const releaseBindings = {
    onReleaseHover: (event: PointerEvent<HTMLButtonElement>, release: PublicVisionRoadmapRelease) => {
      if (event.pointerType === 'mouse' && canHover() &&
          performance.now() - primaryScrollTime.current > 160) showRelease(release, event.currentTarget, 'hover');
    },
    onReleaseActivate: activateRelease,
  };
  const projectMap = useMemo(() => new Map(projects.map(project => [project.id, project])), [projects]);
  const latest = latestPublishedRelease(milestones);
  // Older feeds with no release record can only show a milestone interval.
  const nextIndex = milestones.findIndex(item => !item.releases.some(release => release.kind !== 'patch' && release.state !== 'Draft'));
  const nextMilestone = nextIndex < 0 ? undefined : milestones[nextIndex];
  const currentStage = nextIndex < 0 ? milestones.at(-1)?.version ?? '0.0' : nextIndex === 0 ? '0.0' : milestones[nextIndex - 1].version;

  return <section ref={root} id="astrid-vision-roadmap" className="astrid-vision-roadmap"
    onPointerDownCapture={event => { pointer.current = event.pointerType; }}
    data-details-open={showingDetails || undefined} aria-labelledby="astrid-vision-roadmap-title">
    <div className="astrid-vision-section-head" data-reveal>
      <p className="astrid-vision-eyebrow" data-index="03">Roadmap</p>
      <h2 id="astrid-vision-roadmap-title">Our path to 1.0</h2>
    </div>
    <div ref={scroll} className="astrid-roadmap-scroll" role="region" aria-label="Roadmap timeline" onScroll={() => { if (active.current) dismiss(); }}>
      <div className="astrid-roadmap-track">
        <div className="astrid-roadmap-origin" data-progress="complete">
          <VisionRoadmapSigil version="0.0" />
          <MilestoneLabel title="Starting point" />
          <span className="astrid-roadmap-checkpoint" aria-hidden="true" />
          <span className="astrid-roadmap-version">0.0</span>
        </div>
        {milestones.map((milestone, index) => {
          const target: Target = { kind: 'milestone', milestone };
          const releases = milestone.releases;
          const complete = releases.some(release => release.kind !== 'patch' && release.state !== 'Draft');
          const progress = complete ? 'complete' : milestone.version === nextMilestone?.version ? 'current' : 'future';
          return <div key={milestone.version} className="astrid-roadmap-interval" data-version={milestone.version}
            data-has-targets={milestone.targetedProjectIds.length > 0 || undefined} data-has-releases={releases.length > 0 || undefined}
            data-progress={progress}
            data-current-interval={progress === 'current' || undefined}
            data-release-count={Math.min(releases.length, 3)}>
            {releases.length > 2 ? <button type="button" className="astrid-roadmap-group" data-progress={progress}
              aria-label={releases.length + ' releases toward ' + milestone.version}
              {...bindings({ kind: 'group', milestone })}>
              <span>{releases.length}</span>
              <small>releases</small>
            </button> : releases.map((release, index) =>
              <button type="button" key={release.number} className="astrid-roadmap-release" data-release-index={index} data-state={release.state}
                style={{ '--release-position': ((index + 1) / (releases.length + 1) * 100) + '%' } as CSSProperties}
                aria-label={'Release ' + release.number + ': ' + release.title + ', toward ' + milestone.version}
                {...bindings({ kind: 'release', milestone, release })}>
                <ReleaseMark release={release} />
                <small>R{release.number}</small>
              </button>)}
            <button type="button" className="astrid-roadmap-milestone"
              data-progress={progress}
              data-final={complete || undefined}
              data-current={progress === 'current' || undefined}
              aria-label={'Version ' + milestone.version + ': ' + milestone.title}
              aria-describedby={releases.length || milestone.targetedProjectIds.length ? 'astrid-roadmap-summary-' + milestone.version : undefined}
              {...bindings(target)}>
              <span className="astrid-roadmap-from" aria-hidden="true">{milestones[index - 1]?.version ?? '0.0'}</span>
              <span className="astrid-roadmap-caption">
                <VisionRoadmapSigil version={milestone.version} />
                <MilestoneLabel title={milestone.title} />
              </span>
              <span className="astrid-roadmap-checkpoint" aria-hidden="true" />
              <span className="astrid-roadmap-version">{milestone.version}</span>
              <span aria-hidden="true" className="astrid-roadmap-more">+</span>
              {(releases.length > 0 || milestone.targetedProjectIds.length > 0) && <span
                className="astrid-roadmap-summary" id={'astrid-roadmap-summary-' + milestone.version}>
                {releases.length > 0 && <span className="astrid-roadmap-release-count">{releases.length} {releases.length === 1 ? 'release' : 'releases'}</span>}
                {milestone.targetedProjectIds.length > 0 && <span className="astrid-roadmap-target-count"
                  aria-label={milestone.targetedProjectIds.length + ' targeted projects, not allocated to releases'}>
                  <span className="astrid-roadmap-target-number">{milestone.targetedProjectIds.length}</span>{' '}
                  <span className="astrid-roadmap-target-label"><span className="astrid-roadmap-target-word">project </span>{milestone.targetedProjectIds.length === 1 ? 'target' : 'targets'}</span>
                </span>}
              </span>}
            </button>
          </div>;
        })}
      </div>
    </div>
    <RoadmapScrollControl scroll={scroll} visible={visible} />
    <div className="astrid-roadmap-stage">
      <span className="astrid-roadmap-stage-label"><span aria-hidden="true" className="astrid-roadmap-stage-dot" />Current state:</span>
      <span className="astrid-roadmap-stage-value">
        {latest?.version ?? <>{currentStage}{nextMilestone && <> <span aria-hidden="true">→</span> {nextMilestone.version}</>}</>}
      </span>
    </div>
    {open && <div ref={popover} id="astrid-roadmap-details" role="region" aria-label="Roadmap details"
      className="astrid-roadmap-popover" data-covered={!!secondary || undefined}
      onPointerEnter={cancelClose} onPointerLeave={deferClose}
      onFocusCapture={cancelClose}>
      <button type="button" className="astrid-roadmap-close" aria-label="Close roadmap details" onClick={() => dismiss(true)}>×</button>
      <div className="astrid-roadmap-detail-body"
        onScroll={() => {
          primaryScrollTime.current = performance.now();
          cancelClose();
        }}
        onWheel={() => {
          primaryScrollTime.current = performance.now();
          cancelClose();
          if (activeRelease.current?.mode === 'hover') closeRelease();
        }}>
        <RoadmapDetails target={open.target} projects={projectMap} selectedRelease={secondary?.release.number} {...releaseBindings} />
      </div>
      {open.target.kind === 'milestone' && <div className="astrid-roadmap-strategy-footer">
        <a href={open.target.milestone.githubUrl} target="_blank" rel="noreferrer" aria-label="Read milestone in strategy">Strategy ↗</a>
      </div>}
    </div>}
    {open && secondary && <div ref={releasePopover} id="astrid-roadmap-release-details" role="region" aria-label="Release details"
      className="astrid-roadmap-popover astrid-roadmap-secondary"
      onPointerEnter={() => { cancelClose(); cancelReleaseClose(); }}
      onPointerLeave={() => { deferClose(); deferReleaseClose(); }}
      onFocusCapture={() => { cancelClose(); cancelReleaseClose(); }}>
      <button type="button" className="astrid-roadmap-close" aria-label="Close release details" onClick={() => closeRelease(true)}>×</button>
      <div className="astrid-roadmap-detail-body">
        <RoadmapDetails target={{ kind: 'release', milestone: open.target.milestone, release: secondary.release }}
          projects={projectMap} {...releaseBindings} />
      </div>
    </div>}
  </section>;
});
