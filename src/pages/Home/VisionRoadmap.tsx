import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import type { PublicVisionMilestone, PublicVisionProject, PublicVisionRoadmapRelease } from './publicVisionContent';
import { VisionRoadmapSigil } from './VisionRoadmapSigil';
import './VisionRoadmap.css';

type Target =
  | { kind: 'milestone'; milestone: PublicVisionMilestone }
  | { kind: 'group'; milestone: PublicVisionMilestone }
  | { kind: 'release'; milestone: PublicVisionMilestone; release: PublicVisionRoadmapRelease };
type OpenTarget = { target: Target; anchor: HTMLButtonElement; pinned: boolean; left: number; top: number };

const keyFor = (target: Target) => target.kind + ':' +
  (target.kind === 'release' ? target.release.number : target.milestone.version);

// Presentation-only, two-line labels for the current authored milestone names.
// Full titles, goals, proof and links always come from the strategy feed.
const ROADMAP_LABELS: Record<string, readonly [string, string]> = {
  'Dependable': ['Dependable', 'foundations'],
  'Proven and fast': ['Proven', 'and fast'],
  'Extensible foundations': ['Extensible', 'foundations'],
  'Cloud': ['Cloud', 'activation'],
  'Image': ['Second modality', 'image'],
  'Creative primitives': ['Creative', 'primitives'],
  'Connected creative workspace': ['Connected', 'workspace'],
  'Create your own foundations': ['Build your own', 'foundations'],
  'Share creative workspaces': ['Share creative', 'workspaces'],
  'An open creative ecosystem': ['Open creative', 'ecosystem'],
};

function MilestoneLabel({ title }: { title: string }) {
  const words = title.split(' ');
  const split = Math.ceil(words.length / 2);
  const lines = ROADMAP_LABELS[title] ?? [words.slice(0, split).join(' '), words.slice(split).join(' ')];
  return <span className="astrid-roadmap-focus" aria-hidden="true">
    <span>{lines[0]}</span><span>{lines[1] || '\u00a0'}</span>
  </span>;
}

function ReleaseMark({ release }: { release: PublicVisionRoadmapRelease }) {
  return <span aria-hidden="true" className="astrid-roadmap-mark" data-kind={release.kind} data-state={release.state} />;
}

function ReleaseRow({ release }: { release: PublicVisionRoadmapRelease }) {
  return <li className="astrid-roadmap-release-row">
    <ReleaseMark release={release} />
    <div>
      <a href={release.githubUrl} target="_blank" rel="noreferrer">R{release.number} — {release.title} ↗</a>
      <span className="astrid-roadmap-meta">{release.kind} · {release.state === 'Final' ? 'Final brief' : 'Draft'}</span>
    </div>
  </li>;
}

function ProjectLinks({ ids, projects, title }: {
  ids: string[]; projects: Map<string, PublicVisionProject>; title: string;
}) {
  const linked = ids.flatMap(id => {
    const project = projects.get(id);
    return project ? [project] : [];
  });
  return linked.length ? <div className="astrid-roadmap-projects">
    <h4>{title}</h4>
    <ul>{linked.map(project => <li key={project.id}>
      <a href={project.githubUrl} target="_blank" rel="noreferrer">{project.title} ↗</a>
    </li>)}</ul>
  </div> : null;
}

function RoadmapDetails({ target, projects }: { target: Target; projects: Map<string, PublicVisionProject> }) {
  const milestone = target.milestone;
  if (target.kind === 'release') {
    const release = target.release;
    return <>
      <p className="astrid-roadmap-meta">Release {release.number} · {release.kind} · {release.state === 'Final' ? 'Final brief' : 'Draft'} · toward {milestone.version}</p>
      <h3>{release.title}</h3>
      <ReactMarkdown>{release.highlightMarkdown}</ReactMarkdown>
      <ProjectLinks ids={release.projectIds} projects={projects} title="Included projects" />
      <a className="astrid-roadmap-source" href={release.githubUrl} target="_blank" rel="noreferrer">Read release brief ↗</a>
    </>;
  }
  return <>
    <p className="astrid-roadmap-meta">{target.kind === 'group' ? 'Releases toward ' : 'Milestone '}{milestone.version}</p>
    <h3>{target.kind === 'group' ? milestone.releases.length + ' releases' : milestone.title}</h3>
    {target.kind === 'milestone' && <>
      <ReactMarkdown>{milestone.aimMarkdown}</ReactMarkdown>
      <h4>How we will prove it</h4>
      <ReactMarkdown>{milestone.proofMarkdown}</ReactMarkdown>
    </>}
    {milestone.releases.length > 0 && <>
      <h4>{target.kind === 'group' ? 'In release order' : 'Releases toward ' + milestone.version}</h4>
      <ol className="astrid-roadmap-release-list">{milestone.releases.map(release =>
        <ReleaseRow key={release.number} release={release} />)}</ol>
    </>}
    {target.kind === 'milestone' && <>
      <ProjectLinks ids={milestone.targetedProjectIds} projects={projects} title="Targeted projects · not allocated" />
      <a className="astrid-roadmap-source" href={milestone.githubUrl} target="_blank" rel="noreferrer">Read milestone in strategy ↗</a>
    </>}
  </>;
}

/** All positions are version intervals, not a calendar or a publication forecast. */
export function VisionRoadmap({ milestones, projects }: {
  milestones: PublicVisionMilestone[]; projects: PublicVisionProject[];
}) {
  const root = useRef<HTMLElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState<OpenTarget | null>(null);
  const active = useRef<OpenTarget | null>(null);
  const cancelClose = () => window.clearTimeout(closeTimer.current);
  const dismiss = (restoreFocus = false) => {
    cancelClose();
    const previous = active.current;
    active.current = null;
    setOpen(null);
    if (restoreFocus) previous?.anchor.focus();
  };
  const deferClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      if (!active.current?.pinned) dismiss();
    }, 380);
  };
  const show = (target: Target, anchor: HTMLButtonElement, pinned: boolean) => {
    cancelClose();
    const section = root.current?.getBoundingClientRect();
    if (!section) return;
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(380, section.width);
    const left = Math.max(0, Math.min(section.width - width, rect.left + rect.width / 2 - section.left - width / 2));
    // Align below the full label row, without covering adjacent release targets.
    const track = root.current?.querySelector('.astrid-roadmap-track')?.getBoundingClientRect();
    const top = (track?.bottom ?? rect.bottom) - section.top - 8;
    const next = { target, anchor, pinned, left, top };
    active.current = next;
    setOpen(next);
  };
  const hover = (event: PointerEvent<HTMLButtonElement>, target: Target) => {
    if (event.pointerType === 'mouse' && window.matchMedia('(min-width: 761px) and (hover: hover)').matches) {
      if (active.current?.pinned && keyFor(active.current.target) === keyFor(target)) {
        cancelClose();
        return;
      }
      show(target, event.currentTarget, false);
    }
  };
  const click = (event: MouseEvent<HTMLButtonElement>, target: Target) => {
    if (active.current?.pinned && keyFor(active.current.target) === keyFor(target)) {
      dismiss();
      return;
    }
    show(target, event.currentTarget, true);
    if (event.detail === 0) window.requestAnimationFrame(() => popover.current?.querySelector('button')?.focus());
  };

  useEffect(() => {
    const outside = (event: globalThis.PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) {
        window.clearTimeout(closeTimer.current);
        active.current = null;
        setOpen(null);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !active.current) return;
      window.clearTimeout(closeTimer.current);
      const anchor = active.current.anchor;
      active.current = null;
      setOpen(null);
      anchor.focus();
    };
    const resize = () => {
      window.clearTimeout(closeTimer.current);
      active.current = null;
      setOpen(null);
    };
    // A rapid pointer move out of the roadmap may cross an overlapping sibling
    // without delivering a leave to the original marker. Close transient cards.
    const move = (event: globalThis.PointerEvent) => {
      const current = active.current;
      if (!current || current.pinned) return;
      const node = event.target as Node;
      if (current.anchor.contains(node) || popover.current?.contains(node)) {
        window.clearTimeout(closeTimer.current);
        return;
      }
      if (!root.current?.contains(node)) {
        window.clearTimeout(closeTimer.current);
        active.current = null;
        setOpen(null);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape);
    window.addEventListener('resize', resize);
    return () => {
      window.clearTimeout(closeTimer.current);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('resize', resize);
    };
  }, []);

  const bindings = (target: Target) => ({
    'aria-expanded': !!open && keyFor(open.target) === keyFor(target),
    'aria-controls': open && keyFor(open.target) === keyFor(target) ? 'astrid-roadmap-details' : undefined,
    onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => hover(event, target),
    onPointerLeave: deferClose,
    onClick: (event: MouseEvent<HTMLButtonElement>) => click(event, target),
  });
  const projectMap = new Map(projects.map(project => [project.id, project]));
  // A roadmap stage is not a claim about the installed product's semantic version.
  const nextIndex = milestones.findIndex(item => !item.releases.some(release => release.kind !== 'patch' && release.state === 'Final'));
  const nextMilestone = nextIndex < 0 ? undefined : milestones[nextIndex];
  const currentStage = nextIndex < 0 ? milestones.at(-1)?.version ?? '0.0' : nextIndex === 0 ? '0.0' : milestones[nextIndex - 1].version;

  return <section ref={root} id="astrid-vision-roadmap" className="astrid-vision-roadmap" data-details-open={!!open || undefined} aria-labelledby="astrid-vision-roadmap-title">
    <div className="astrid-vision-section-head" data-reveal>
      <p className="astrid-vision-eyebrow" data-index="04">Roadmap</p>
      <h2 id="astrid-vision-roadmap-title">Our path to 1.0</h2>
    </div>
    <div className="astrid-roadmap-scroll" role="region" aria-label="Roadmap timeline" onScroll={() => dismiss()}>
      <div className="astrid-roadmap-track">
        <div className="astrid-roadmap-origin">
          <VisionRoadmapSigil version="0.0" />
          <MilestoneLabel title="Starting point" />
          <span className="astrid-roadmap-checkpoint" aria-hidden="true" />
          <span className="astrid-roadmap-version">0.0</span>
        </div>
        {milestones.map(milestone => {
          const target: Target = { kind: 'milestone', milestone };
          const releases = milestone.releases;
          return <div key={milestone.version} className="astrid-roadmap-interval" data-version={milestone.version} data-has-releases={releases.length > 0 || undefined}
            data-current-interval={milestone.version === nextMilestone?.version || undefined}
            data-release-count={Math.min(releases.length, 3)}>
            {releases.length > 2 ? <button type="button" className="astrid-roadmap-group"
              aria-label={releases.length + ' releases toward ' + milestone.version}
              {...bindings({ kind: 'group', milestone })}>
              <span>{releases.length}</span>
              <small>releases</small>
            </button> : releases.map((release, index) =>
              <button type="button" key={release.number} className="astrid-roadmap-release"
                style={{ '--release-position': ((index + 1) / (releases.length + 1) * 100) + '%' } as CSSProperties}
                aria-label={'Release ' + release.number + ': ' + release.title + ', toward ' + milestone.version}
                {...bindings({ kind: 'release', milestone, release })}>
                <ReleaseMark release={release} />
                <small>R{release.number}</small>
              </button>)}
            <button type="button" className="astrid-roadmap-milestone"
              data-final={releases.some(release => release.kind !== 'patch' && release.state === 'Final') || undefined}
              data-current={milestone.version === nextMilestone?.version || undefined}
              aria-label={'Version ' + milestone.version + ': ' + milestone.title}
              {...bindings(target)}>
              <VisionRoadmapSigil version={milestone.version} />
              <MilestoneLabel title={milestone.title} />
              <span className="astrid-roadmap-checkpoint" aria-hidden="true" />
              <span className="astrid-roadmap-version">{milestone.version}</span>
              <span aria-hidden="true" className="astrid-roadmap-more">+</span>
            </button>
          </div>;
        })}
      </div>
    </div>
    <div className="astrid-roadmap-stage">
      <span className="astrid-roadmap-stage-label"><span aria-hidden="true" className="astrid-roadmap-stage-dot" />Current state</span>
      <span className="astrid-roadmap-stage-value">{currentStage}{nextMilestone && <> <span aria-hidden="true">→</span> {nextMilestone.version}</>}</span>
      {nextMilestone && <span className="astrid-roadmap-stage-next">{nextMilestone.title} is next</span>}
    </div>
    {open && <div ref={popover} id="astrid-roadmap-details" role="region" aria-label="Roadmap details"
      className="astrid-roadmap-popover" style={{ left: open.left, top: open.top }}
      onPointerEnter={cancelClose} onPointerLeave={deferClose}
      onFocusCapture={cancelClose}>
      <button type="button" className="astrid-roadmap-close" aria-label="Close roadmap details" onClick={() => dismiss(true)}>×</button>
      <RoadmapDetails target={open.target} projects={projectMap} />
    </div>}
  </section>;
}
