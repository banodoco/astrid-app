/**
 * Runtime project selection snapshot for non-React consumers.
 *
 * This replaces ad-hoc window globals with an explicit typed access layer.
 */
function readProjectFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  if (params.has('project') || params.has('timeline')) return params.get('project')?.trim() || null;
  return null;
}

function hasExplicitDocumentInUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.has('project') || params.has('timeline');
}

interface ProjectSelectionSnapshot {
  selectedProjectId: string | null;
}

type ProjectSelectionListener = (snapshot: ProjectSelectionSnapshot) => void;

function normalizeSelectedProjectId(selectedProjectId: string | null | undefined): string | null {
  return selectedProjectId && selectedProjectId.trim().length > 0 ? selectedProjectId : null;
}

let snapshot: ProjectSelectionSnapshot = { selectedProjectId: null };
let initialized = false;
const listeners = new Set<ProjectSelectionListener>();

export function initializeProjectSelectionStore(
  // The hook publishes the validated Runtime choice after restore. Until then,
  // only an explicit document URL can supply project identity.
  initialSelectedProjectId: string | null = readProjectFromUrl(),
): ProjectSelectionSnapshot {
  const normalized: ProjectSelectionSnapshot = {
    selectedProjectId: normalizeSelectedProjectId(initialSelectedProjectId),
  };
  const shouldNotify = initialized && snapshot.selectedProjectId !== normalized.selectedProjectId;
  snapshot = normalized;
  initialized = true;

  if (shouldNotify) {
    for (const listener of listeners) {
      listener(normalized);
    }
  }

  return getProjectSelectionSnapshot();
}

export function setProjectSelectionSnapshot(next: ProjectSelectionSnapshot): void {
  initializeProjectSelectionStore(next.selectedProjectId ?? null);
}

/** Update the fallback used by non-React bridge consumers. */
export function setProjectSelectionFallbackId(selectedProjectId: string | null): void {
  setProjectSelectionSnapshot({ selectedProjectId });
}

export function getProjectSelectionSnapshot(): ProjectSelectionSnapshot {
  return { ...snapshot };
}

export function getProjectSelectionFallbackId(): string | null {
  return hasExplicitDocumentInUrl() ? readProjectFromUrl() : snapshot.selectedProjectId;
}

/** @internal Only for test isolation — do not call in production code. */
export function resetProjectSelectionStoreForTests(): void {
  snapshot = { selectedProjectId: null };
  initialized = false;
  listeners.clear();
}
