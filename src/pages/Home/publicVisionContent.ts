import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { conservePublicData } from './publicAstridNetwork';
import { latestPublishedRelease, verifiedRelease } from './publicVisionHighlights';

// CI publishes this static file from reviewed Astrid Dev main commits.
// The browser uses HTTP caching and never needs an Astrid App content release.
export const PUBLIC_VISION_URL =
  'https://raw.githubusercontent.com/banodoco/astrid-dev/vision-published/vision.json';
export const PUBLIC_VISION_REPO_URL = 'https://github.com/banodoco/astrid-dev';

/** One shared editorial format for pillars and guiding principles.
 * Fields are optional while legacy schema-v1 snapshots remain cached.
 * When present, all three must be present on all eight subjects. */
export interface PublicVisionCharacteristic {
  id: string;
  title: string;
  summary: string;
  detailsMarkdown: string;
}
export interface PublicVisionSubject {
  id: string;
  title: string;
  bodyMarkdown: string;
  statement?: string;
  explanationMarkdown?: string;
  characteristics?: PublicVisionCharacteristic[];
}
export interface PublicVisionPillar extends PublicVisionSubject {
  descriptor: string;
}
export type PublicVisionPrinciple = PublicVisionSubject;
export interface PublicVisionGap {
  id: string;
  title: string;
  assessment: string;
  assessmentDetail: string;
  appliesTo: string[];
  /** Primary relationship is explicit in new feeds; first appliesTo is the legacy fallback. */
  primaryAppliesTo?: string;
  /** Plan 53 refs use <kind>:<element>/<aspiration>; absent in older v1 feeds. */
  aspiration?: string;
  supportingAspirations?: string[];
  desiredMarkdown: string;
  currentMarkdown: string;
  missingMarkdown: string;
  closureEvidenceMarkdown: string;
  githubUrl: string;
}
export interface PublicVisionProject {
  id: string;
  title: string;
  goalMarkdown: string;
  status: 'active' | 'queued' | 'blocked' | 'paused' | 'done' | 'cancelled';
  owner: string;
  estimate: string;
  waitingOn: string;
  priorityOrder: number;
  gapIds: string[];
  /** Null for foundational enablers without a gap; first gap is the legacy fallback. */
  primaryGapId?: string | null;
  githubUrl: string;
}
export interface PublicVisionRoadmapRelease {
  number: number;
  title: string;
  kind: 'patch' | 'minor' | 'major';
  state: 'Draft' | 'Final' | 'Released';
  version?: string;
  highlightMarkdown: string;
  githubUrl: string;
  projectIds: string[];
}
export interface PublicVisionMilestone {
  version: string;
  title: string;
  aimMarkdown: string;
  proofMarkdown: string;
  githubUrl: string;
  releases: PublicVisionRoadmapRelease[];
  targetedProjectIds: string[];
}
export interface PublicVisionContent {
  schemaVersion: 1;
  source: { repository: string; revision: string };
  vision: { title: string; introMarkdown: string; contributeMarkdown?: string; agentPrompt?: string };
  pillars: PublicVisionPillar[];
  principles: PublicVisionPrinciple[];
  gaps: PublicVisionGap[];
  projects: PublicVisionProject[];
  /** Optional for cached schema-v1 snapshots published before the roadmap. */
  roadmap?: PublicVisionMilestone[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const validUrl = (value: unknown, prefix: string): boolean =>
  nonempty(value) && value.startsWith(prefix);
const statuses = new Set(['active', 'queued', 'blocked', 'paused', 'done', 'cancelled']);
const assessments = new Set(['open', 'partially evidenced', 'closed', 'needs recheck']);

/** Reject incompatible or partially published data instead of rendering misleading claims. */
export function parsePublicVisionContent(value: unknown): PublicVisionContent {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.source) ||
      value.source.repository !== 'banodoco/astrid-dev' ||
      !nonempty(value.source.revision) || !/^[0-9a-f]{40}$/.test(value.source.revision) ||
      !isRecord(value.vision) || !nonempty(value.vision.title) ||
      !nonempty(value.vision.introMarkdown) ||
      (value.vision.contributeMarkdown !== undefined && !nonempty(value.vision.contributeMarkdown)) ||
      (value.vision.agentPrompt !== undefined && !nonempty(value.vision.agentPrompt))) {
    throw new Error('Unsupported or malformed public vision feed');
  }
  const revision = value.source.revision;
  const sourceBlob = PUBLIC_VISION_REPO_URL + '/blob/' + revision + '/';
  const { pillars, principles, gaps, projects } = value;
  if (!Array.isArray(pillars) || pillars.length !== 4 ||
      !pillars.every(p => isRecord(p) && nonempty(p.id) && nonempty(p.title) &&
        nonempty(p.descriptor) && nonempty(p.bodyMarkdown)) ||
      !Array.isArray(principles) || principles.length < 1 ||
      !principles.every(p => isRecord(p) && nonempty(p.id) && nonempty(p.title) && nonempty(p.bodyMarkdown)) ||
      !Array.isArray(gaps) || gaps.length < 1 ||
      !gaps.every(g => isRecord(g) && nonempty(g.id) && nonempty(g.title) &&
        assessments.has(String(g.assessment)) && nonempty(g.desiredMarkdown) &&
        nonempty(g.currentMarkdown) && nonempty(g.missingMarkdown) &&
        nonempty(g.closureEvidenceMarkdown) && nonempty(g.assessmentDetail) &&
        (validUrl(g.githubUrl, sourceBlob + 'vision/gaps/') ||
         validUrl(g.githubUrl, sourceBlob + 'visions/gaps/')) &&
        Array.isArray(g.appliesTo) && g.appliesTo.length > 0 &&
        g.appliesTo.every(nonempty) &&
        (g.primaryAppliesTo === undefined ||
         (nonempty(g.primaryAppliesTo) && g.primaryAppliesTo === g.appliesTo[0]))) ||
      !Array.isArray(projects) || projects.length < 1 ||
      !projects.every((p, index) => isRecord(p) && nonempty(p.id) &&
        nonempty(p.title) && nonempty(p.goalMarkdown) &&
        statuses.has(String(p.status)) && p.priorityOrder === index + 1 &&
        validUrl(p.githubUrl, sourceBlob + 'plans/' + p.id + '/plan.md') &&
        Array.isArray(p.gapIds) && p.gapIds.every(nonempty) &&
        (p.primaryGapId === undefined ||
         (p.primaryGapId === null ? p.gapIds.length === 0 :
          nonempty(p.primaryGapId) && p.primaryGapId === p.gapIds[0])))) {
    throw new Error('Invalid public vision feed content');
  }
  const subjectsAll = [...pillars, ...principles];
  const anyStructured = subjectsAll.some(p =>
    'statement' in p || 'explanationMarkdown' in p || 'characteristics' in p);
  if (anyStructured && !subjectsAll.every(p =>
    nonempty(p.statement) && nonempty(p.explanationMarkdown) &&
    Array.isArray(p.characteristics) && p.characteristics.length >= 2 &&
    p.characteristics.length <= 6 &&
    p.characteristics.every((c: unknown) => isRecord(c) &&
      typeof c.id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.id) &&
      nonempty(c.title) && nonempty(c.summary) && nonempty(c.detailsMarkdown)) &&
    new Set(p.characteristics.map((c: { id: string }) => c.id)).size === p.characteristics.length)) {
    throw new Error('Incomplete or malformed structured vision characteristics');
  }
  const unique = (items: Array<{ id: string }>) => new Set(items.map(item => item.id)).size === items.length;
  const ids = new Set(gaps.map(gap => gap.id));
  const subjects = new Set([
    ...pillars.map(pillar => 'pillar:' + pillar.id),
    ...principles.map(principle => 'principle:' + principle.id),
  ]);
  if (!unique(pillars) || !unique(principles) || !unique(gaps) || !unique(projects) ||
      !gaps.every(gap => gap.appliesTo.every((ref: string) => subjects.has(ref))) ||
      !projects.every(project => project.gapIds.every((id: string) => ids.has(id)))) {
    throw new Error('Unresolved or duplicate public vision relationships');
  }
  const aspirationRefs = new Set([
    ...pillars.flatMap(pillar => (pillar.characteristics ?? []).map(
      (item: PublicVisionCharacteristic) => 'pillar:' + pillar.id + '/' + item.id)),
    ...principles.flatMap(principle => (principle.characteristics ?? []).map(
      (item: PublicVisionCharacteristic) => 'principle:' + principle.id + '/' + item.id)),
  ]);
  for (const gap of gaps) {
    if (gap.aspiration === undefined && gap.supportingAspirations === undefined) continue;
    const supporting = gap.supportingAspirations === undefined ? [] : gap.supportingAspirations;
    if (!nonempty(gap.aspiration) || !aspirationRefs.has(gap.aspiration) ||
        !Array.isArray(supporting) || !supporting.every(ref => nonempty(ref) && aspirationRefs.has(ref)) ||
        new Set([gap.aspiration, ...supporting]).size !== supporting.length + 1) {
      throw new Error('Unresolved or duplicate public vision aspirations');
    }
    const elements = [...new Set([gap.aspiration, ...supporting].map(ref => ref.split('/')[0]))];
    if (elements[0] !== (gap.primaryAppliesTo ?? gap.appliesTo[0]) ||
        elements.length !== gap.appliesTo.length ||
        elements.some((ref, index) => ref !== gap.appliesTo[index])) {
      throw new Error('Aspiration relationships disagree with their vision elements');
    }
  }
  if (value.roadmap !== undefined) {
    const versions = [...Array.from({ length: 9 }, (_, i) => '0.' + (i + 1)), '1.0'];
    const knownProjects = new Set(projects.map(project => project.id));
    const validIds = (ids: unknown): ids is string[] => Array.isArray(ids) &&
      ids.every(id => typeof id === 'string' && /^[0-9]+-[a-z0-9-]+$/.test(id)) &&
      new Set(ids).size === ids.length;
    let lastNumber = 0;
    if (!Array.isArray(value.roadmap) || value.roadmap.length !== versions.length ||
        !value.roadmap.every((milestone, index) => {
          if (!isRecord(milestone) || milestone.version !== versions[index] ||
              !nonempty(milestone.title) || !nonempty(milestone.aimMarkdown) ||
              !nonempty(milestone.proofMarkdown) ||
              milestone.githubUrl !== sourceBlob + 'strategy.md#version-' + versions[index].replace('.', '') ||
              !validIds(milestone.targetedProjectIds) ||
              !milestone.targetedProjectIds.every(id => knownProjects.has(id)) ||
              !Array.isArray(milestone.releases)) return false;
          const releases = milestone.releases;
          return releases.every((release, releaseIndex) => {
            if (!isRecord(release) || typeof release.number !== 'number' ||
                !Number.isSafeInteger(release.number) || release.number <= lastNumber ||
                !nonempty(release.title) || !nonempty(release.highlightMarkdown) ||
                !['patch', 'minor', 'major'].includes(String(release.kind)) ||
                !['Draft', 'Final', 'Released'].includes(String(release.state)) ||
                (release.version !== undefined && (typeof release.version !== 'string' ||
                  !/^\d+\.\d+\.\d+$/.test(release.version))) ||
                !validIds(release.projectIds) ||
                release.githubUrl !== sourceBlob + 'releases/' + release.number + '.md') return false;
            if (release.kind !== 'patch' &&
                (releaseIndex !== releases.length - 1 ||
                 release.kind !== (milestone.version === '1.0' ? 'major' : 'minor'))) return false;
            lastNumber = release.number;
            return true;
          });
        })) throw new Error('Invalid public vision roadmap');
  }
  return value as unknown as PublicVisionContent;
}

/* One published snapshot, kept for the whole session and, so a repeat visit paints
   the page's copy before the network answers, in local storage too. Only validated
   snapshots are stored, and every mount still revalidates against the feed. */
const CACHE_KEY = 'astrid-public-vision';

/** One validated snapshot and one request owner for both Home preloading and
 * Vision. Joining an in-flight preload must not start a second cold request. */
// An access-controlled static build can carry its signed-off revision in
// the document. Validate it just like a response before painting any copy.
function embeddedVision(): PublicVisionContent | null {
  if (typeof document === 'undefined') return null;
  const raw = document.getElementById('astrid-vision-snapshot')?.textContent;
  if (!raw) return null;
  try {
    return parsePublicVisionContent(JSON.parse(raw));
  } catch {
    return null;
  }
}
const bundled = embeddedVision();
let fresh: PublicVisionContent | null = bundled;
let pending: Promise<PublicVisionContent> | null = null;
let cacheRead = false;
// Retain the exact source alongside its validated value. A repeat response
// (e.g. opening Vision after Home warmed it) can reuse the React tree without
// parsing every project, writing storage or assuming a revision is unique.
let cached: { raw: string; content: PublicVisionContent } | null = null;

function readCachedVision(): PublicVisionContent | null {
  if (cacheRead) return cached?.content ?? null;
  cacheRead = true;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    cached = { raw, content: parsePublicVisionContent(JSON.parse(raw)) };
    return cached.content;
  } catch {
    // A missing, unreadable or outdated snapshot simply warms nothing.
    return null;
  }
}

function writeCachedVision(raw: string) {
  try {
    window.localStorage.setItem(CACHE_KEY, raw);
  } catch {
    // Storage may be unavailable or full; the session copy still stands.
  }
}

// The wordmark follows the existing preload and any subsequent Vision
// retry. Only a change to the published version needs to repaint Home.
const versionListeners = new Set<() => void>();
function subscribeVersion(listener: () => void) {
  versionListeners.add(listener);
  return () => { versionListeners.delete(listener); };
}
function publishedVersion() {
  const latest = latestPublishedRelease((fresh ?? readCachedVision())?.roadmap);
  return latest?.version && latest.number >= verifiedRelease.number ? latest.version : verifiedRelease.version;
}

export function usePublishedVersion() {
  return useSyncExternalStore(subscribeVersion, publishedVersion, () => verifiedRelease.version);
}

function requestPublicVisionContent(): Promise<PublicVisionContent> {
  if (bundled) return Promise.resolve(bundled);
  if (pending) return pending;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10_000);
  pending = fetch(PUBLIC_VISION_URL, {
    signal: controller.signal, credentials: 'same-origin', mode: 'cors', cache: 'default',
  }).then(async response => {
    if (!response.ok) throw new Error('Vision feed unavailable');
    const raw = await response.text();
    if (cached?.raw === raw) {
      fresh = cached.content;
      return fresh;
    }
    const next = parsePublicVisionContent(JSON.parse(raw));
    fresh = next;
    cached = { raw, content: next };
    cacheRead = true;
    writeCachedVision(raw);
    for (const listener of versionListeners) listener();
    return next;
  }).finally(() => {
    window.clearTimeout(timeout);
    pending = null;
  });
  return pending;
}

/** Warm the same bounded request the Vision page will join. */
export function preloadPublicVisionContent() {
  if (fresh || typeof fetch !== 'function') return;
  // On metered or very slow connections, leave the bandwidth for Home.
  // The wordmark can use the cached release until Vision is actually opened.
  if (conservePublicData()) return;
  void requestPublicVisionContent().catch(() => {});
}

export function usePublicVisionContent() {
  // The last published snapshot paints the copy on the first render; the feed
  // below replaces it in place the moment it answers.
  const [content, setContent] = useState<PublicVisionContent | null>(() => fresh ?? readCachedVision());
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(current => current + 1), []);

  useEffect(() => {
    let mounted = true;
    setError(false);
    // The request belongs to the shared cache, not an individual mount. A
    // route change or StrictMode cleanup must not abort another subscriber.
    void requestPublicVisionContent().then(next => {
      if (mounted) setContent(next);
    }).catch(() => {
      if (mounted) setError(true);
    });
    return () => { mounted = false; };
  }, [attempt]);

  return { content, error, retry };
}
