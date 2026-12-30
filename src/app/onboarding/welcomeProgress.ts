import { APP_ENTRY_PATH } from '@/app/entryClassification.ts';
import { RUNTIME_DOCUMENT_SELECTOR_KEYS } from '@/app/runtime/runtimeDocument.ts';

export const WELCOME_PROGRESS_KEY = 'astrid:welcome-v1';
/**
 * Write-once completion. The phase record is read, checked and rewritten without a lock, so a stale tab can replace a
 * `complete` another tab stored in between; nothing but `resetWelcomePhase` ever touches this key.
 */
export const WELCOME_COMPLETE_KEY = 'astrid:welcome-complete-v1';
/** Written by `resetWelcomePhase`: a person who reset onboarding is not a returning visitor because older keys remain. */
const RESET_KEY = 'astrid:welcome-reset-v1';
const SETUP_DESTINATION_KEY = 'astrid:welcome-setup-destination';
const RUN_MODE_KEY = 'astrid:welcome-run-mode-v1';
export type WelcomeRunMode = 'hosted' | 'local';
/** `setup` (the old bare "Set up Astrid" page) is retired: a stored one migrates on read (see `readWelcomePhase`). */
export type WelcomePhase = 'tour' | 'choose' | 'connection' | 'local' | 'complete';
export type WelcomeEntry = WelcomePhase | 'editor';
const LEGACY_KEYS = [
  'astrid.runtime.connectedBefore',
  'astrid-setup-complete',
  'astrid-editor-tour-v1',
  'astrid:lastOpenedLocalProjectSlug',
] as const;
let memoryPhase: WelcomePhase | null = null;
let memoryReset = false;

function recordCompletion(): void {
  memoryPhase = 'complete';
  try { localStorage.setItem(WELCOME_COMPLETE_KEY, '1'); } catch { /* This visit still counts as complete. */ }
}

/** Whether completion is stored, adding the write-once marker to a `complete` record that predates it. Throws if blocked. */
function hasStoredCompletion(): boolean {
  if (localStorage.getItem(WELCOME_COMPLETE_KEY) === '1') return true;
  if (localStorage.getItem(WELCOME_PROGRESS_KEY) !== 'complete') return false;
  recordCompletion();
  return true;
}

/**
 * Fill in the durable record once for an existing browser profile. A stored `setup` (the retired setup page) becomes
 * `local` where that page led to local setup (a local build, or the local run mode) and `connection` everywhere else,
 * and the record is rewritten so the next read is plain.
 */
export function readWelcomePhase(localBuild = false): WelcomePhase | null {
  try {
    if (hasStoredCompletion()) return 'complete';
    const value = localStorage.getItem(WELCOME_PROGRESS_KEY);
    if (value === 'setup') {
      writeWelcomePhase(localBuild || readWelcomeRunMode() === 'local' ? 'local' : 'connection');
      return memoryPhase;
    }
    if (value === 'tour' || value === 'choose' || value === 'connection' || value === 'local') return value;
    if (value !== null) return null;
    const returning = !memoryReset && localStorage.getItem(RESET_KEY) === null
      && LEGACY_KEYS.some(key => localStorage.getItem(key) !== null);
    if (returning) {
      writeWelcomePhase('complete');
      return 'complete';
    }
    return memoryPhase;
  } catch { return memoryPhase; }
}

/**
 * Record progress (`null` clears it). `complete` is final: once stored, no later write replaces it, so a stale tab cannot
 * send a finished browser back through onboarding. Only `resetWelcomePhase` undoes it.
 */
export function writeWelcomePhase(phase: WelcomePhase | null): void {
  try {
    if (hasStoredCompletion()) memoryPhase = 'complete';
  } catch { /* The in-memory record still applies. */ }
  if (memoryPhase === 'complete') return;
  if (phase === 'complete') recordCompletion();
  memoryPhase = phase;
  try {
    if (phase === null) localStorage.removeItem(WELCOME_PROGRESS_KEY);
    else localStorage.setItem(WELCOME_PROGRESS_KEY, phase);
  } catch { /* This visit still progresses. */ }
}

/**
 * Forget all progress, completion included. The older keys that once meant "returning" (`LEGACY_KEYS`) are left alone,
 * since they belong to other state, but they no longer bring completion back: the reset is remembered.
 */
export function resetWelcomePhase(): void {
  memoryPhase = null;
  memoryReset = true;
  try {
    localStorage.removeItem(WELCOME_PROGRESS_KEY);
    localStorage.removeItem(WELCOME_COMPLETE_KEY);
    localStorage.setItem(RESET_KEY, '1');
  } catch { /* Nothing durable to forget. */ }
}

export function hasRememberedConnection(): boolean {
  try { return localStorage.getItem('astrid.runtime.connectedBefore') !== null; }
  catch { return false; }
}

export function readWelcomeRunMode(): WelcomeRunMode | null {
  try { const value = localStorage.getItem(RUN_MODE_KEY); return value === 'hosted' || value === 'local' ? value : null; }
  catch { return null; }
}

export function writeWelcomeRunMode(mode: WelcomeRunMode): void {
  try { localStorage.setItem(RUN_MODE_KEY, mode); } catch { /* This visit still progresses. */ }
}

/** Preserve the one-time setup completion across the destination reload when localStorage is unavailable. */
export function rememberSetupDestination(url: URL): void {
  try {
    const current = window.history.state;
    const state = current && typeof current === 'object' ? current as Record<string, unknown> : {};
    window.history.replaceState({ ...state, [SETUP_DESTINATION_KEY]: `${url.pathname}${url.search}${url.hash}` }, '');
  } catch { /* Session progress remains the fallback. */ }
}

/**
 * A link to work (a Runtime document selector, canonical or legacy, or the tour's explicit Open editor): its destination
 * always wins over onboarding.
 */
export function isWorkLink(url: URL): boolean {
  return url.searchParams.get('entry') === 'editor' || RUNTIME_DOCUMENT_SELECTOR_KEYS.some(key => url.searchParams.has(key));
}

/** Consume the one-shot destination a finished setup left on this history entry (see `rememberSetupDestination`). */
function takeSetupDestination(url: URL): boolean {
  try {
    const current = window.history.state;
    if (!current || typeof current !== 'object' || (current as Record<string, unknown>)[SETUP_DESTINATION_KEY] !== `${url.pathname}${url.search}${url.hash}`) return false;
    const state = { ...(current as Record<string, unknown>) };
    delete state[SETUP_DESTINATION_KEY];
    window.history.replaceState(state, '');
    return true;
  } catch { return false; }
}

/**
 * The destination on a page the person's own launcher served (`isLaunchedLocalWorkspace`). It is an editor client, so the
 * welcome record has no say: work links and a finished setup's one-shot destination (even one still carrying `connect`)
 * open the editor, and any other bare entry goes through the gated connection, which then replaces the address with a
 * work link. Reads nothing from localStorage.
 */
export function localWorkspaceEntryFor(url: URL): 'editor' | 'connection' {
  if (url.pathname !== APP_ENTRY_PATH || isWorkLink(url)) return 'editor';
  return takeSetupDestination(url) ? 'editor' : 'connection';
}

/**
 * Pick the only owner for this URL and phase on every other page (hosted, relay, static). Work links take precedence over
 * onboarding: they open the editor, whose own Runtime gate connects (or, on a phone, says to open the link on a computer)
 * and then loads the destination. Seeing one marks welcome complete, as continuing past the old setup page did, so the
 * link is never answered with the demo.
 */
export function entryFor(url: URL, phase: WelcomePhase | null, localBuild = false): WelcomeEntry {
  if (url.pathname !== APP_ENTRY_PATH) return 'editor';
  if (takeSetupDestination(url)) return url.searchParams.get('connect') === '1' && !isWorkLink(url) ? 'connection' : 'editor';
  if (isWorkLink(url)) {
    writeWelcomePhase('complete');
    return 'editor';
  }
  if (phase === 'local') return 'local';
  // The installer's handoff resumes at connection; a local build has nothing to connect before its local setup.
  if (url.searchParams.get('connect') === '1') {
    // A hosted connect link is a deliberate hosted connection; record it so a reload (the gate drops the flag) stays there.
    if (!localBuild) writeWelcomeRunMode('hosted');
    return phase === 'complete' || phase === 'connection' || !localBuild ? 'connection' : 'local';
  }
  if (localBuild && phase === 'choose') return 'local';
  // Someone who chose to run Astrid on their computer never drifts into the hosted connection (and its permission question).
  if (!localBuild && phase === 'connection' && readWelcomeRunMode() === 'local') return 'local';
  return phase === 'complete' ? 'editor' : phase ?? 'tour';
}

/**
 * The address that replaces the welcome: the current query and hash, with the installer's `connect` flag consumed and any
 * document selector replaced by the chosen one. It is always a work link, so it opens the editor even with storage blocked.
 */
export function completeWelcome(selection?: {projectId: string; timelineId: string | null}): string {
  writeWelcomePhase('complete');
  const params = new URLSearchParams(window.location.search);
  // Every selector goes, legacy ones included: left behind, `runtimeProject` or `runtimeTimeline` would still select a
  // different Runtime document than the one chosen here.
  for (const key of ['connect', 'entry', ...RUNTIME_DOCUMENT_SELECTOR_KEYS]) params.delete(key);
  if (selection) {
    params.set('project', selection.projectId);
    if (selection.timelineId) params.set('timeline', selection.timelineId);
  } else params.set('entry', 'editor');
  const target = `${APP_ENTRY_PATH}?${params}${window.location.hash}`;
  rememberSetupDestination(new URL(target, window.location.origin));
  return target;
}
