import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { VisionMarkdown } from './VisionMarkdown';
import { ChevronDown } from 'lucide-react';
import { PublicAstridSocialLinks } from './PublicAstridSocialLinks.tsx';
import { PublicAstridSky, usePublicAstridSkyControls } from './PublicAstridSky.tsx';
import type { PublicAstridSkySession } from './publicAstridSkySession';
import { usePublicAstridSkySession } from './usePublicAstridSkySession';
import { useInPageLink } from './useInPageLink';
import { NORTH_STAR_ART, NorthStarMink, type NorthStarArt } from './PublicAstridNorthStarArt.tsx';
import { usePublicAstridEnvironment, type PublicAstridEnvironment } from './publicAstridLifecycle';
import { usePublicVisionContent, PUBLIC_VISION_REPO_URL, type PublicVisionGap, type PublicVisionProject } from './publicVisionContent';
import { VisionDetailDialog } from './VisionDetailDialog';
import { VisionDialog } from './VisionDialog';
import { VisionPrincipleSigil } from './VisionPrincipleSigil';
import { VisionSectionNav } from './VisionSectionNav';
import { PublicAstridPlanet } from './planet/PublicAstridPlanet';
import { visionHighlights } from './publicVisionHighlights';
import { VisionRoadmap } from './VisionRoadmap';
import { aspirationsForSubject, type VisionSubject } from './visionHierarchy';
import type { PublicVisionContent } from './publicVisionContent';
import './PublicAstridVision.css';
import './VisionMobileLayout.css';
import { PixelUnderline } from '@/shared/components/PixelUnderline';

export { PublicAstridPlanet };

// Keep the line break with the edited headline. Future feed subjects
// still use the normal wrapping and the full title in the detail dialog.
const headlineBreaks = new Map([
  ['A tool for artistic ambition', 'A tool for'],
  ['Agent-powered molten software', 'Agent-powered'],
  ['Unlocking collective intelligence', 'Unlocking collective'],
  ['A tool we shape together', 'A tool we'],
]);

function PillarTitle({ title }: { title: string }) {
  const first = headlineBreaks.get(title);
  return first
    ? <span className="astrid-pillar-title"><span>{first}</span> {title.slice(first.length + 1)}</span>
    : <>{title}</>;
}

const PILLAR_ART: readonly NorthStarArt[] = [
  NORTH_STAR_ART.art,
  NORTH_STAR_ART.adapt,
  NORTH_STAR_ART.knowledge,
  NORTH_STAR_ART.community,
];
// The source feed owns every status; the page only decides how to display them.
type GapFilter = 'current' | 'all' | 'open' | 'partially evidenced' | 'needs recheck' | 'closed';
type ProjectFilter = 'current' | 'all' | PublicVisionProject['status'];
const GAP_FILTERS: ReadonlyArray<{ value: GapFilter; label: string }> = [
  { value: 'current', label: 'Current' }, { value: 'all', label: 'All' },
  { value: 'open', label: 'Open' }, { value: 'partially evidenced', label: 'Partially evidenced' },
  { value: 'needs recheck', label: 'Needs recheck' }, { value: 'closed', label: 'Closed' },
];
const PROJECT_FILTERS: ReadonlyArray<{ value: ProjectFilter; label: string }> = [
  { value: 'current', label: 'Current' }, { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' }, { value: 'queued', label: 'Queued' },
  { value: 'blocked', label: 'Blocked' }, { value: 'paused', label: 'Paused' },
  { value: 'done', label: 'Done' }, { value: 'cancelled', label: 'Cancelled' },
];

const MarkdownText = memo(function MarkdownText({ value, className }: { value: string; className?: string }) {
  return <div className={className ? 'astrid-vision-markdown ' + className : 'astrid-vision-markdown'}>
    <VisionMarkdown>{value}</VisionMarkdown>
  </div>;
});

/** Keep hyphenated compounds such as "open-source" whole when a title wraps. */
function KeepHyphenated({ value }: { value: string }) {
  return <>{value.split(/(\S+-\S+)/).map((part, i) =>
    i % 2 ? <span key={i} className="astrid-vision-nowrap">{part}</span> : part)}</>;
}

function VisionTitle({ value }: { value: string }) {
  // Use the short display title for the current manifesto, both before
  // and after hydration. A new title in the live feed still takes over.
  const phrase = 'artistic potential';
  if (value === HERO_TITLE) {
    return <>Unlock the <PixelUnderline>{phrase}</PixelUnderline>{' '}
      <span className="astrid-vision-nowrap">of open-source AI</span></>;
  }
  const at = value.indexOf(phrase);
  if (at < 0) return <KeepHyphenated value={value} />;
  return <><KeepHyphenated value={value.slice(0, at)} /><PixelUnderline>{phrase}</PixelUnderline>
    <KeepHyphenated value={value.slice(at + phrase.length)} /></>;
}

/** One little crisp pixel arrow shared by the pillar and principle cards. */
function PixelArrow() {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" fill="none"
      stroke="currentColor" strokeWidth="2" shapeRendering="crispEdges"
      aria-hidden="true" focusable="false">
      <path d="M4 14L13 5M8 5h5v5" />
    </svg>
  );
}

/** Count exactly the primary groups rendered in the subject popup, including
 * completed work where that popup includes it. Supporting links never duplicate counts. */
const SubjectCounts = memo(function SubjectCounts({ content, kind, id }: { content: PublicVisionContent } & VisionSubject) {
  const hierarchy = aspirationsForSubject(content, { kind, id });
  const groups = [...hierarchy.aspirations.flatMap(item => item.gaps), ...hierarchy.legacyGaps];
  const gaps = new Set(groups.map(item => item.gap.id)).size;
  const projects = new Set(groups.flatMap(item => item.projects.map(project => project.id))).size;
  const goals = hierarchy.aspirations.length;
  return <span className="astrid-vision-subject-counts">
    <span>{goals} {goals === 1 ? 'goal' : 'goals'}</span><span aria-hidden="true"> · </span>
    <span>{gaps} {gaps === 1 ? 'gap' : 'gaps'}</span><span aria-hidden="true"> · </span>
    <span>{projects} {projects === 1 ? 'project' : 'projects'}</span>
  </span>;
});

/** The mink at its workbench; the sparks are a looping sprite sheet anchored to the soldering iron's tip. */
function Tinkerer({ active }: { active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    if (typeof IntersectionObserver !== 'function') { setInView(true); return; }
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting),
      { rootMargin: '80px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);
  return (
    <div className="astrid-vision-tinkerer" ref={ref} aria-hidden="true" data-animating={active && inView || undefined}>
      <img loading="lazy" decoding="async" src="/astrid-mink-tinkering.png" alt="" />
      <span className="astrid-vision-spark-frame"><span className="astrid-vision-sparks" /></span>
    </div>
  );
}

function useScrollReveal(active: boolean, reducedMotion: boolean, content: PublicVisionContent | null) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!content) return;
    const targets = [...(ref.current?.querySelectorAll<HTMLElement>('[data-reveal]:not([data-shown])') ?? [])]
      .filter(element => !element.closest('dialog'));
    if (!targets.length) return;
    const show = (element: Element) => element.setAttribute('data-shown', 'true');
    // Match the reveal rule in PublicAstridVision.css. The touch layout
    // already shows all chapters. Keep them shown across later resizes
    // without measuring each card or registering a mobile observer.
    if (reducedMotion || typeof IntersectionObserver !== 'function' ||
      !window.matchMedia('(min-width: 961px) and (pointer: fine) and (prefers-reduced-motion: no-preference)').matches) {
      targets.forEach(show);
      return;
    }
    if (!active) return;
    // Reveal even partially visible cards before the first paint.
    const top = window.visualViewport?.offsetTop ?? 0;
    const bottom = top + (window.visualViewport?.height ?? window.innerHeight);
    const initiallyVisible = targets.filter(element => {
      const bounds = element.getBoundingClientRect();
      return bounds.height > 0 && bounds.bottom > top && bounds.top < bottom;
    });
    initiallyVisible.forEach(show);
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        show(entry.target);
        observer.unobserve(entry.target);
      }
    }, { rootMargin: '0px' });
    targets.filter(target => !target.hasAttribute('data-shown')).forEach(target => observer.observe(target));
    return () => observer.disconnect();
  }, [active, reducedMotion, content]);
  return ref;
}

const GapPoint = memo(function GapPoint({ gap, openProjects }: { gap: PublicVisionGap; openProjects: PublicVisionProject[] }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const plans = open
    ? openProjects.filter(project => (project.primaryGapId ?? project.gapIds[0]) === gap.id).slice(0, 3)
    : [];
  return (
    <li className="astrid-vision-part" id={'gap-' + gap.id.toLowerCase()} data-open={open || undefined}>
      <h3>
        <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(value => !value)}>
          <span className="astrid-vision-part-number" aria-hidden="true">{gap.id}</span>
          <span className="astrid-vision-part-title">{gap.title}</span>
          <ChevronDown aria-hidden="true" size={20} strokeWidth={1.75} />
        </button>
      </h3>
      {/* Keep the aria-controls target, but only parse Markdown for expanded gaps. */}
      <div className="astrid-vision-part-body" id={bodyId} hidden={!open}>
        {open && <>
          <div className="astrid-vision-part-vision">
            <p className="astrid-vision-label">What we're working toward</p>
            <MarkdownText value={gap.desiredMarkdown} />
          </div>
          <div className="astrid-vision-part-issue">
            <p className="astrid-vision-label">Where we stand</p>
            <span className="astrid-vision-gap-state">{gap.assessment}</span>
            <MarkdownText value={gap.currentMarkdown} />
            <p className="astrid-vision-label astrid-vision-gap-missing-label">What's missing</p>
            <MarkdownText value={gap.missingMarkdown} />
            {plans.length > 0 && (
              <div className="astrid-vision-gap-plans">
                <p className="astrid-vision-label">Related projects</p>
                {plans.map(plan => <a key={plan.id} href={plan.githubUrl} target="_blank" rel="noreferrer">{plan.title}</a>)}
              </div>
            )}
            <a className="astrid-vision-source-link" href={gap.githubUrl} target="_blank" rel="noreferrer">Read full gap and evidence on GitHub</a>
          </div>
        </>}
      </div>
    </li>
  );
});

/**
 * The canonical hero copy. The manifesto paints it on the first frame, so the page
 * never waits on the remote feed; the published feed carries this same title and
 * intro, so arriving content hydrates the same nodes without a shift.
 */
const HERO_TITLE = 'A tool to unlock the artistic potential of the open-source AI community';
const HERO_LEAD = 'Astrid aims to help individuals and the community as a whole pursue artistic work beyond what they thought possible.';

const PROJECT_GOAL_LINES = 5;

const ProjectRow = memo(function ProjectRow({ project }: { project: PublicVisionProject }) {
  return (
    <li className="astrid-vision-project-row">
      <div className="astrid-vision-project-head">
        <span className="astrid-vision-project-status" data-status={project.status}>{project.status}</span>
        <h3>{project.title}</h3>
      </div>
      <div className="astrid-vision-project-goal">
        <MarkdownText value={project.goalMarkdown} />
      </div>
      <a href={project.githubUrl} target="_blank" rel="noreferrer">Project details on GitHub</a>
    </li>
  );
});

function ProjectList({ projects, phone, children }: { projects: PublicVisionProject[]; phone: boolean; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  // At 640px the CSS line budget changes even for a fixed-size body.
  // Reobserve on this boundary so every row gets a fresh measurement.
  useLayoutEffect(() => {
    const bodies = [...(list.current?.querySelectorAll<HTMLElement>('.astrid-vision-project-goal > .astrid-vision-markdown') ?? [])];
    if (!bodies.length) return;
    // The closed dialog has no layout. Once it opens, all previews share the
    // same responsive line budget. Use the delivered heights and only adjust
    // the fade, without rendering the Markdown again or resizing the content.
    const updateFades = (entries: Pick<ResizeObserverEntry, 'target' | 'contentRect'>[]) => {
      const frame = entries[0]?.target.parentElement;
      if (!frame) return;
      const style = getComputedStyle(frame);
      const line = Number.parseFloat(style.lineHeight);
      const lines = Number.parseFloat(style.getPropertyValue('--goal-lines')) || PROJECT_GOAL_LINES;
      for (const { target, contentRect } of entries) {
        target.parentElement?.toggleAttribute('data-clamped', Number.isFinite(line) && contentRect.height > line * lines + 2);
      }
    };
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(updateFades);
      bodies.forEach(body => observer.observe(body));
      return () => observer.disconnect();
    }

    // VisionDialog calls showModal in its first frame. Older browsers without
    // ResizeObserver need one measurement after that and on window resizes.
    const measure = () => updateFades(bodies.map(target => ({ target, contentRect: target.getBoundingClientRect() })));
    let frame = window.requestAnimationFrame(() => { frame = window.requestAnimationFrame(measure); });
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
    };
  }, [projects, phone]);

  return (
    <ul className="astrid-vision-issues-list astrid-vision-project-list" id="astrid-vision-project-list" ref={list}>
      {projects.map(project => <ProjectRow key={project.id} project={project} />)}
      {children}
    </ul>
  );
}

const VISION_QUIET_TEXT = '.astrid-vision-hero-copy, .astrid-vision-section-head, .astrid-vision-standards, .astrid-vision-parts-head, .astrid-vision-part h3, .astrid-vision-part-vision, .astrid-vision-issues-head, .astrid-vision-project-list';

export function PublicAstridVision({
  onGoHome, environment: suppliedEnvironment, skySession: suppliedSkySession,
  parked = false, planetHostRef, onPlanetObscured,
}: {
  onGoHome?: () => void;
  environment?: PublicAstridEnvironment;
  skySession?: PublicAstridSkySession;
  parked?: boolean;
  planetHostRef?: (host: HTMLDivElement | null) => void;
  onPlanetObscured?: (obscured: boolean) => void;
} = {}) {
  const { content: source, error, retry } = usePublicVisionContent();
  const content = useMemo(() => source && visionHighlights(source), [source]);
  const loading = !content && !error;
  const [showSkeleton, setShowSkeleton] = useState(false);
  useEffect(() => {
    if (!loading) { setShowSkeleton(false); return; }
    // Reserve layout immediately, but do not flash placeholder bars for fast
    // responses. A genuinely slow first load retains its accessible status.
    const timer = window.setTimeout(() => setShowSkeleton(true), 150);
    return () => window.clearTimeout(timer);
  }, [loading]);
  const SOURCE_URL = content ? PUBLIC_VISION_REPO_URL + '/tree/' + content.source.revision : PUBLIC_VISION_REPO_URL;
  const PILLARS = content?.pillars.map((pillar, i) => ({ ...pillar, art: PILLAR_ART[i] })) ?? [];
  const environment = usePublicAstridEnvironment(suppliedEnvironment);
  // A parked page keeps its DOM — so returning to it never reloads the hero —
  // but it is not the page on screen. Its own effects follow `visible`, while
  // the shared sky session keeps following the document: parking must never
  // pause the sky that Home is still showing.
  const { visible: documentVisible, reducedMotion, phone } = environment;
  const visible = documentVisible && !parked;
  const homeLink = useInPageLink(onGoHome);
  const skySession = usePublicAstridSkySession(suppliedSkySession, environment);
  const skyControls = usePublicAstridSkyControls(skySession, visible);
  const palette = skyControls.palette;
  const [gapFilter, setGapFilter] = useState<GapFilter>('current');
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>('current');
  const [showAllProjects, setShowAllProjects] = useState(false);
  const [showAllGaps, setShowAllGaps] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const [selectedSubject, setSelectedSubject] = useState<VisionSubject | null>(null);
  const [selectedCatalog, setSelectedCatalog] = useState<'gaps' | 'projects' | null>(null);
  const dialogOpen = Boolean(selectedSubject || selectedCatalog);
  useLayoutEffect(() => {
    if (parked) {
      setSelectedSubject(null);
      setSelectedCatalog(null);
    }
    onPlanetObscured?.(dialogOpen);
  }, [parked, onPlanetObscured, dialogOpen]);
  useEffect(() => {
    // The modal fixes the body, which temporarily resets scrollY. Leave
    // the header in place until the dialog restores the page position.
    const header = headerRef.current;
    if (!visible || dialogOpen || !header) return;
    let condensed = header.hasAttribute('data-condensed');
    const update = () => {
      const next = window.scrollY > 72;
      if (next === condensed) return;
      condensed = next;
      if (next) header.dataset.condensed = 'true';
      else delete header.dataset.condensed;
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [visible, dialogOpen]);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  // Restore keyboard focus after a dialog, but don't leave touch users with
  // a persistent WebKit focus rectangle around the whole card.
  const lastInteractionWasPointer = useRef(false);
  const detailOpenedByPointer = useRef(false);
  const openSubject = (subject: VisionSubject, trigger: HTMLButtonElement) => {
    detailOpenedByPointer.current = lastInteractionWasPointer.current;
    detailTrigger.current = trigger;
    setSelectedCatalog(null);
    setSelectedSubject(subject);
  };
  const closeSubject = useCallback(() => {
    const trigger = detailTrigger.current;
    setSelectedSubject(null);
    setSelectedCatalog(null);
    if (['#astrid-vision-parts', '#astrid-vision-projects'].includes(window.location.hash)) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
    const pointerClose = detailOpenedByPointer.current;
    // Keyboard users get focus back. Touch users don't inherit the large
    // outline caused by Safari restoring focus to a full-card button.
    const active = document.activeElement;
    // A queued native close must not steal a newer explicit focus choice.
    const ownsFocus = !active || active === document.body || active === document.documentElement ||
      active === trigger || active.closest('dialog.astrid-vision-details') !== null;
    if (ownsFocus) {
      if (pointerClose) trigger?.blur();
      else if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      window.requestAnimationFrame(() => {
        if (pointerClose && document.activeElement === trigger) trigger?.blur();
      });
    }
  }, []);
  const openCatalog = (catalog: 'gaps' | 'projects', trigger: HTMLButtonElement) => {
    detailOpenedByPointer.current = lastInteractionWasPointer.current;
    detailTrigger.current = trigger;
    setSelectedSubject(null);
    setGapFilter('all');
    setProjectFilter('all');
    setShowAllGaps(true);
    setShowAllProjects(true);
    setSelectedCatalog(catalog);
  };
  // Old section bookmarks still lead to the corresponding catalog, not a dead anchor.
  useEffect(() => {
    if (!content || !visible) return;
    const followCatalogHash = () => {
      const catalog = window.location.hash === '#astrid-vision-parts' ? 'gaps'
        : window.location.hash === '#astrid-vision-projects' ? 'projects' : null;
      if (!catalog) return;
      detailOpenedByPointer.current = false;
      detailTrigger.current = document.getElementById('astrid-see-all-' + catalog) as HTMLButtonElement | null;
      setSelectedSubject(null);
      setGapFilter('all'); setProjectFilter('all');
      setShowAllGaps(true); setShowAllProjects(true);
      setSelectedCatalog(catalog);
    };
    followCatalogHash();
    window.addEventListener('hashchange', followCatalogHash);
    return () => window.removeEventListener('hashchange', followCatalogHash);
  }, [content, visible]);
  const [agentCopyState, setAgentCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const agentCopyTimer = useRef<number>();
  const contributionIntro = content?.vision.contributeMarkdown
    ?.replace(/\n\n\[Give these instructions to your agent\]\([^)]+\)\s*$/, '') ?? '';
  const showAgentCopyStatus = (state: 'copied' | 'failed') => {
    window.clearTimeout(agentCopyTimer.current);
    setAgentCopyState(state);
    // Success is temporary; a failed copy keeps its GitHub fallback visible.
    if (state === 'copied') {
      agentCopyTimer.current = window.setTimeout(() => setAgentCopyState('idle'), 3000);
    }
  };
  const copyAgentInstructions = () => {
    const prompt = content?.vision.agentPrompt;
    if (!prompt || !navigator.clipboard?.writeText) { showAgentCopyStatus('failed'); return; }
    void navigator.clipboard.writeText(prompt)
      .then(() => showAgentCopyStatus('copied'))
      .catch(() => showAgentCopyStatus('failed'));
  };
  useEffect(() => {
    setAgentCopyState('idle');
    window.clearTimeout(agentCopyTimer.current);
    return () => window.clearTimeout(agentCopyTimer.current);
  }, [content?.source.revision]);
  const pageRef = useScrollReveal(visible, reducedMotion, content);
  useLayoutEffect(() => {
    if (!visible) return undefined;
    return skySession.registerPaletteTarget(pageRef.current, 'vision');
  }, [skySession, visible, pageRef]);
  // These are CSS playback switches only. Change just the outgoing and
  // incoming cards when scrolling, without rendering the entire page.
  const minks = useRef<Record<'tapped' | 'centred', HTMLElement | null>>({ tapped: null, centred: null });
  const setMink = useCallback((kind: 'tapped' | 'centred', card: HTMLElement | null) => {
    const active = minks.current;
    const previous = active[kind];
    if (previous === card) return;
    active[kind] = card;
    if (previous && previous !== active.tapped && previous !== active.centred) delete previous.dataset.play;
    if (card) card.dataset.play = 'true';
  }, []);
  const playTimer = useRef<number>();
  const play = (card: HTMLElement) => {
    if (!visible || reducedMotion) return;
    window.clearTimeout(playTimer.current);
    setMink('tapped', card);
    playTimer.current = window.setTimeout(() => setMink('tapped', null), 3000);
  };
  useEffect(() => () => window.clearTimeout(playTimer.current), []);
  useEffect(() => {
    if (visible && !reducedMotion) return;
    window.clearTimeout(playTimer.current);
    setMink('tapped', null);
    setMink('centred', null);
  }, [visible, reducedMotion, setMink]);
  // Two cards share each row: give them separate scroll milestones in DOM order.
  // Layout offsets (not reveal-transformed rectangles) keep the thresholds stable.
  const principlesRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = principlesRef.current;
    if (!visible || reducedMotion || !phone || !list) { setMink('centred', null); return; }
    if (dialogOpen) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const viewportTop = window.visualViewport?.offsetTop ?? 0;
      const bounds = list.getBoundingClientRect();
      const listTop = bounds.top - viewportTop;
      if (bounds.bottom <= viewportTop || listTop >= viewportHeight) {
        setMink('centred', null);
        return;
      }
      const cards = Array.from(list.children) as HTMLElement[];
      if (!cards.length) return;
      const scrollY = window.scrollY;
      const firstOffset = cards[0].offsetTop;
      const rows: { top: number; height: number; indices: number[] }[] = [];
      cards.forEach((card, index) => {
        const top = listTop + card.offsetTop - firstOffset;
        const row = rows.find(row => Math.abs(row.top - top) < 2);
        if (row) { row.indices.push(index); row.height = Math.max(row.height, card.offsetHeight); }
        else rows.push({ top, height: card.offsetHeight, indices: [index] });
      });
      let selected: number | null = null;
      let nextRowStart = 0;
      for (const row of rows) {
        // A row may already be visible at scrollY=0. Clamp its entry to real
        // scroll space so the left card still gets a turn before the right.
        // Monotonic row starts also cover two short rows visible on arrival.
        // Give each card a longer share of scroll travel, rather than
        // switching as soon as two adjacent cards enter the same screen band.
        const step = Math.min(row.height * .6, viewportHeight * .30);
        const start = Math.max(nextRowStart, row.top + scrollY - viewportHeight * .76);
        row.indices.forEach((index, column) => {
          if (scrollY >= start + step * column) selected = index;
        });
        nextRowStart = start + step * row.indices.length;
      }
      if (selected !== null) {
        const row = rows.find(row => row.indices.includes(selected!))!;
        if (row.top + row.height <= 0 || row.top >= viewportHeight) selected = null;
      }
      setMink('centred', selected === null ? null : cards[selected]);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    resize?.observe(list);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    measure();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      resize?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
    };
  }, [phone, visible, reducedMotion, content, dialogOpen, setMink]);
  // Mirror the pillar minks: each principle's pixel sigil animates as its
  // card crosses the center of the phone viewport, without requiring hover.
  const sigilsRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = sigilsRef.current;
    if (!visible || reducedMotion || !phone || !list || typeof IntersectionObserver !== 'function') {
      return undefined;
    }
    const cards = [...list.querySelectorAll<HTMLElement>('[data-principle]')];
    let active: HTMLElement | undefined;
    let disposed = false;
    const observer = new IntersectionObserver(() => {
      if (disposed) return;
      const middle = window.innerHeight / 2;
      const match = cards.find(card => {
        const bounds = card.getBoundingClientRect();
        return bounds.top <= middle && bounds.bottom >= middle;
      });
      if (active === match) return;
      if (active) delete active.dataset.sigilActive;
      active = match;
      if (active) active.dataset.sigilActive = 'true';
    }, { rootMargin: '-45% 0px -45% 0px' });
    cards.forEach(card => observer.observe(card));
    return () => {
      disposed = true;
      observer.disconnect();
      if (active) delete active.dataset.sigilActive;
    };
  }, [phone, visible, reducedMotion, content]);
  const currentProjects = useMemo(() => selectedCatalog && content
    ? content.projects.filter(project => project.status !== 'done' && project.status !== 'cancelled')
    : [], [content, selectedCatalog]);
  const filteredGaps = selectedCatalog === 'gaps' && content ? content.gaps.filter(gap =>
    gapFilter === 'all' || (gapFilter === 'current' ? gap.assessment !== 'closed' : gap.assessment === gapFilter)) : [];
  const gapsToShow = showAllGaps ? filteredGaps : filteredGaps.slice(0, 10);
  const projectsToShow = useMemo(() => {
    if (selectedCatalog !== 'projects' || !content) return [];
    if (projectFilter === 'all') return content.projects;
    if (projectFilter === 'current') return showAllProjects ? currentProjects : currentProjects.slice(0, 8);
    return content.projects.filter(project => project.status === projectFilter);
  }, [selectedCatalog, content, projectFilter, showAllProjects, currentProjects]);
  return (
    <main className="astrid-vision" ref={pageRef} tabIndex={-1} hidden={parked} {...(parked ? { inert: '' } : {})}
      data-dialog-open={dialogOpen || undefined}
      onPointerDownCapture={() => { lastInteractionWasPointer.current = true; }}
      onKeyDownCapture={() => { lastInteractionWasPointer.current = false; }}
      data-astrid-visual-active={visible} data-dusk style={{
      '--astrid-paper': palette.paper,
      '--astrid-dusk': palette.dusk,
      '--astrid-dusk-ink': palette.ink,
      '--astrid-dusk-firm': palette.firm,
      '--astrid-dusk-ink-page': palette.inkPage,
      ...palette.tokens,
    } as CSSProperties}>
      {visible && <PublicAstridSky
        session={skySession}
        active={visible && !dialogOpen}
        geometryRoot={pageRef}
        geometryOwner="vision"
        reducedMotion={reducedMotion}
        quietBehind={VISION_QUIET_TEXT}
      />}
      <header className="astrid-vision-bar" ref={headerRef}>
        <a className="astrid-vision-brand" href="/home" aria-label="Astrid home" {...homeLink}>
          <img src="/astrid-mink-provisional.webp" alt="" />
          <span className="astrid-vision-brand-name">Astrid</span>
        </a>
        {content && <VisionSectionNav visible={visible && !dialogOpen} reducedMotion={reducedMotion}
          includeHelp={true} includeRoadmap={!!content.roadmap} />}
      </header>

      <section id="astrid-vision-manifesto" className="astrid-vision-manifesto" aria-labelledby="astrid-vision-title">
        <div className="astrid-vision-hero">
          <div className="astrid-vision-hero-copy">
            <p className="astrid-vision-eyebrow" data-index="01">Vision</p>
            <div className="astrid-vision-hero-text"
              role={loading ? 'status' : undefined}
              aria-label={loading ? "Loading Astrid's vision" : undefined}>
              {/* The canonical headline and intro paint on the first frame; the feed
                  only ever hydrates these same nodes, so nothing is hidden while
                  vision.json is in flight. */}
              <h1 id="astrid-vision-title">
                <VisionTitle value={content?.vision.title ?? HERO_TITLE} />
              </h1>
              <div>
                <MarkdownText className="astrid-vision-lead"
                  value={content?.vision.introMarkdown ?? HERO_LEAD} />
              </div>
              {!content && error && (
                <p className="astrid-vision-lead" role="alert">
                  The live vision is temporarily unavailable. <button type="button" onClick={retry}>Try again</button> · <a href={PUBLIC_VISION_REPO_URL + '/blob/main/vision/README.md'} target="_blank" rel="noreferrer">Read on GitHub</a>
                </p>
              )}
              <p className="astrid-vision-source-attribution">
                Populated by the <a href={PUBLIC_VISION_REPO_URL} target="_blank" rel="noreferrer">Astrid Dev repository</a>.
              </p>
            </div>
          </div>
          {planetHostRef ? <div ref={planetHostRef} style={{ display: 'contents' }} /> :
            <PublicAstridPlanet session={skySession} live={!reducedMotion}
              active={visible && !selectedSubject && !selectedCatalog} />}
        </div>
      </section>

      {!content && !error && (
        <div className="astrid-vision-loading-sections" aria-hidden="true" data-skeleton-visible={showSkeleton || undefined}>
          <section className="astrid-vision-loading-group">
            <div className="astrid-vision-skeleton-line astrid-vision-skeleton-section-title" />
            <div className="astrid-vision-loading-pillars">
              {Array.from({ length: 4 }, (_, i) => <div key={i} className="astrid-vision-loading-pillar">
                <div className="astrid-vision-skeleton-line astrid-vision-skeleton-label" />
                <div className="astrid-vision-skeleton-line" />
                <div className="astrid-vision-skeleton-line astrid-vision-skeleton-line-short" />
              </div>)}
            </div>
          </section>
          <section className="astrid-vision-loading-group">
            <div className="astrid-vision-skeleton-line astrid-vision-skeleton-section-title" />
            <div className="astrid-vision-loading-principles">
              {Array.from({ length: 4 }, (_, i) => <div key={i} className="astrid-vision-loading-principle">
                <div className="astrid-vision-skeleton-line" />
                <div className="astrid-vision-skeleton-line astrid-vision-skeleton-line-short" />
              </div>)}
            </div>
          </section>
        </div>
      )}
      {content && (<>
      <div className="astrid-vision-chapters">
      <section id="astrid-vision-pillars" className="astrid-vision-north-star astrid-vision-goals" aria-labelledby="astrid-vision-north-star-title">
        <div className="astrid-vision-section-head" data-reveal>
          <p className="astrid-vision-eyebrow" data-index="02">Goals</p>
          <h2 id="astrid-vision-north-star-title">What we’re building</h2>
        </div>
        <ol className="astrid-vision-principles" ref={principlesRef}>
          {PILLARS.map((pillar, index) => (
            <li key={pillar.id} data-ns-host data-reveal
              style={{ '--reveal-delay': (index % 2) * 90 + 'ms' } as CSSProperties}
              onClick={event => play(event.currentTarget)}>
              <span className="astrid-vision-pillar-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <div className="astrid-vision-pillar-stage"><NorthStarMink art={pillar.art} /></div>
              <h3 data-pillar={pillar.id}><PillarTitle title={pillar.title} /></h3>
              <p>{pillar.descriptor}</p>
              <span className="astrid-vision-pillar-details">
                <SubjectCounts content={content} kind="pillar" id={pillar.id} /> <span className="astrid-vision-card-arrow"><PixelArrow /></span>
              </span>
              <button type="button" className="astrid-vision-card-open"
                aria-label={'Explore ' + pillar.title + ': gaps and projects'}
                onClick={event => openSubject({ kind: 'pillar', id: pillar.id }, event.currentTarget)} />
            </li>
          ))}
        </ol>

        <div className="astrid-vision-standards">
          <div className="astrid-vision-section-head" data-reveal>
            <h2 id="astrid-vision-standards-title">What guides us</h2>
          </div>
          <ol className="astrid-vision-standards-list" ref={sigilsRef}>
            {content.principles.map(principle => (
              <li key={principle.id} data-reveal data-principle={principle.id}>
                <VisionPrincipleSigil principleId={principle.id} />
                <div>
                  <h3>{principle.title}</h3>
                  {principle.statement
                    ? <p className="astrid-vision-principle-statement">{principle.statement}</p>
                    : <MarkdownText value={principle.bodyMarkdown} />}
                </div>
                <span className="astrid-vision-principle-corner">
                  <SubjectCounts content={content} kind="principle" id={principle.id} /> <span className="astrid-vision-card-arrow"><PixelArrow /></span>
                </span>
                <button type="button" className="astrid-vision-card-open"
                  aria-label={'Explore ' + principle.title + ': gaps and projects'}
                  onClick={event => openSubject({ kind: 'principle', id: principle.id }, event.currentTarget)} />
              </li>
            ))}
          </ol>
        </div>
      </section>
      </div>
      {content.roadmap && <VisionRoadmap visible={visible && !dialogOpen} milestones={content.roadmap} projects={content.projects} />}

      </>)}
      {content && selectedSubject && (
        <VisionDetailDialog key={selectedSubject.kind}
          content={content} subject={selectedSubject} onSelect={setSelectedSubject} onClose={closeSubject} />
      )}
      {content && selectedCatalog && (
        <VisionDialog key={selectedCatalog} title={selectedCatalog === 'gaps' ? 'All gaps' : 'All projects'}
          eyebrow="Explore the work" className="astrid-vision-catalog"
          identity={content.source.revision + ':' + selectedCatalog} onClose={closeSubject}>
          {selectedCatalog === 'gaps' ? (
      <section id="astrid-vision-parts" className="astrid-vision-parts" aria-label="Gap catalog">
        <div className="astrid-vision-context-row">
          <p className="astrid-vision-section-context">These are the gaps between where we are now and where we want to get to, and the evidence we're using to assess our progress. <a href={PUBLIC_VISION_REPO_URL + '/blob/main/docs/contribution-workflow.md#define-or-reassess-a-vision-gap'} target="_blank" rel="noreferrer">What makes a gap?</a></p>
          <div className="astrid-vision-filter-bar">
            <label htmlFor="astrid-vision-gap-filter">Status</label>
            <select id="astrid-vision-gap-filter" aria-label="Filter gaps by status" value={gapFilter}
              onChange={event => { setGapFilter(event.target.value as GapFilter); setShowAllGaps(false); }}>
              {GAP_FILTERS.map(option => <option key={option.value} value={option.value}>
                {option.label} ({option.value === 'current' ? content.gaps.filter(gap => gap.assessment !== 'closed').length : option.value === 'all'
                  ? content.gaps.length : content.gaps.filter(gap => gap.assessment === option.value).length})
              </option>)}
            </select>
          </div>
        </div>
        <ol id="astrid-vision-gap-list">{gapsToShow.map(gap => <GapPoint key={gap.id} gap={gap} openProjects={currentProjects} />)}</ol>
        {filteredGaps.length === 0 && <p className="astrid-vision-filter-empty" role="status">No gaps with this status yet.</p>}
        {filteredGaps.length > 10 && (
          <button className="astrid-vision-more-button astrid-vision-gaps-more" type="button"
            aria-expanded={showAllGaps} aria-controls="astrid-vision-gap-list"
            onClick={() => setShowAllGaps(value => !value)}>
            {showAllGaps ? 'Show fewer gaps' : 'Show all gaps'}
          </button>
        )}
      </section>

          ) : (
      <section id="astrid-vision-projects" className="astrid-vision-issues astrid-vision-projects" aria-label="Project catalog">
        <div className="astrid-vision-context-row">
          <p className="astrid-vision-section-context">These projects come directly from the <a href={SOURCE_URL + '/plans'} target="_blank" rel="noreferrer">Astrid Dev catalog</a>, in priority order. A listing doesn't mean someone has already started work.</p>
          <div className="astrid-vision-filter-bar">
            <label htmlFor="astrid-vision-project-filter">Status</label>
            <select id="astrid-vision-project-filter" aria-label="Filter projects by status" value={projectFilter}
              onChange={event => { setProjectFilter(event.target.value as ProjectFilter); setShowAllProjects(false); }}>
              {PROJECT_FILTERS.map(option => <option key={option.value} value={option.value}>
                {option.label} ({option.value === 'current' ? currentProjects.length : option.value === 'all'
                  ? content.projects.length : content.projects.filter(project => project.status === option.value).length})
              </option>)}
            </select>
          </div>
        </div>
        <ProjectList projects={projectsToShow} phone={phone}>
          {projectFilter === 'current' && !showAllProjects && currentProjects.length > 8 && (
            <li className="astrid-vision-project-more">
              <button type="button" aria-expanded="false" aria-controls="astrid-vision-project-list" onClick={() => setShowAllProjects(true)}>
                <span className="astrid-vision-project-more-label">Explore the work</span>
                <strong>View all {currentProjects.length} current projects</strong>
                <span aria-hidden="true">↗</span>
              </button>
            </li>
          )}
        </ProjectList>
        {projectsToShow.length === 0 && <p className="astrid-vision-filter-empty" role="status">No projects with this status yet.</p>}
        {projectFilter === 'current' && showAllProjects && currentProjects.length > 8 && (
          <button className="astrid-vision-more-button" type="button" onClick={() => setShowAllProjects(false)}>
            Show fewer projects
          </button>
        )}
        <p className="astrid-vision-issues-more">
          <a href={SOURCE_URL + '/plans'} target="_blank" rel="noreferrer">Explore every plan and its technical details on GitHub</a>
        </p>
      </section>

          )}
        </VisionDialog>
      )}
      {content && (
        <section className="astrid-vision-contribute" id="astrid-vision-contribute"
          aria-labelledby="astrid-vision-contribute-title">
          <div className="astrid-vision-contribute-copy" data-reveal>
            <p className="astrid-vision-eyebrow" data-index={content.roadmap ? "04" : "03"}>Help</p>
            <h2 id="astrid-vision-contribute-title">Want to help build Astrid?</h2>
            <MarkdownText value={contributionIntro} />
            {content.vision.agentPrompt ? (
              <button className="astrid-vision-copy-agent-button" type="button" onClick={copyAgentInstructions} aria-live="polite">
                <span className="astrid-vision-copy-agent-measure" aria-hidden="true">Instructions copied for your agent</span>
                <span>{agentCopyState === 'copied' ? 'Instructions copied for your agent' : 'Copy instructions for agents'}</span>
              </button>
            ) : (
              <a className="astrid-vision-copy-agent-fallback" href={PUBLIC_VISION_REPO_URL + '#want-to-contribute-give-this-to-your-agent'}
                target="_blank" rel="noreferrer">See agent instructions on GitHub</a>
            )}
            <div className="astrid-vision-catalog-actions">
              <button id="astrid-see-all-projects" type="button" aria-haspopup="dialog"
                onClick={event => openCatalog('projects', event.currentTarget)}>See all projects</button>
              <span className="astrid-vision-catalog-divider" aria-hidden="true">|</span>
              <button id="astrid-see-all-gaps" type="button" aria-haspopup="dialog"
                onClick={event => openCatalog('gaps', event.currentTarget)}>See all gaps</button>
            </div>
            {agentCopyState === 'failed' && (
              <p className="astrid-vision-copy-agent-status" role="alert">
                Couldn’t copy. <a href={PUBLIC_VISION_REPO_URL + '#want-to-contribute-give-this-to-your-agent'}
                  target="_blank" rel="noreferrer">Open instructions on GitHub</a>.
              </p>
            )}
          </div>
          <Tinkerer active={visible && !reducedMotion && !selectedSubject && !selectedCatalog} />
        </section>
      )}
      <footer className="astrid-vision-footer">
        {error && content && <p className="astrid-vision-content-source" role="status">Showing the last loaded vision; the latest update could not be checked. <button type="button" onClick={retry}>Retry</button></p>}
        <div className="astrid-vision-end" />
        <PublicAstridSocialLinks className="astrid-vision-social" />
      </footer>
    </main>
  );
}
