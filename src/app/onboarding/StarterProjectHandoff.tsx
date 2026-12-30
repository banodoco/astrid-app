import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button.tsx';
import { CardDisclosure, EditorCard } from '@/shared/components/RuntimeConnection/EditorCard.tsx';
import { EditorCardLayer } from '@/shared/components/RuntimeConnection/EditorCardLayer.tsx';
import type { Project } from '@/integrations/runtime/generated.ts';
import { useRuntimeConnection } from '@/integrations/runtime/RuntimeConnectionProvider.tsx';
import { useRuntimeRequestWait } from '@/integrations/runtime/useRuntimeRequestWait.ts';
import { prepareStarterProject, STARTER_INTENT_PATTERN, type StarterProjectSelection } from './prepareStarterProject.ts';

export const PENDING_STARTER_PROJECT_KEY = 'astrid:onboarding:pending-project-v1';
/** The pending intent when browser storage refuses it. */
let memoryIntent: string | undefined;

function readPendingIntent(): string | undefined {
  try {
    const stored = localStorage.getItem(PENDING_STARTER_PROJECT_KEY);
    if (stored && STARTER_INTENT_PATTERN.test(stored)) return stored;
  } catch { /* The in-memory copy applies. */ }
  return memoryIntent;
}

function writePendingIntent(intentId: string): void {
  try {
    localStorage.setItem(PENDING_STARTER_PROJECT_KEY, intentId);
    memoryIntent = undefined;
  } catch {
    memoryIntent = intentId;
  }
}

function finishIntent(intentId: string | undefined): void {
  if (intentId === undefined) return;
  try {
    if (localStorage.getItem(PENDING_STARTER_PROJECT_KEY) === intentId) localStorage.removeItem(PENDING_STARTER_PROJECT_KEY);
  } catch { /* Runtime discovery still recovers a completed project without browser storage. */ }
  if (memoryIntent === intentId) memoryIntent = undefined;
}

/**
 * Mount only inside the connected Runtime gate. Each attempt lasts no longer than the connection it started on: losing
 * the gate, leaving, or retrying aborts it, and the next one discovers the workspace again before writing anything.
 */
export function StarterProjectHandoff({ onReady, onContinueWithoutProject }: {
  onReady: (selection: StarterProjectSelection) => void;
  onContinueWithoutProject?: () => void;
}) {
  const { isConnected, binding, subscribeGateLoss } = useRuntimeConnection();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [archived, setArchived] = useState<Project[] | null>(null);
  const [emptied, setEmptied] = useState(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const bindingRef = useRef(binding);
  bindingRef.current = binding;
  const activeAttempt = useRef<AbortController | null>(null);
  /** One intent for "Create a new project", so asking again after an unknown outcome cannot create two. */
  const createIntent = useRef<string>();
  /** The click's authorization to create. A lost connection withdraws it: reconnecting only looks. */
  const createRequested = useRef(false);
  /**
   * Entering the first workspace authorizes its first project once. Losing the connection spends that: whatever
   * reconnecting finds, an empty workspace is never given a project until the person asks for one.
   */
  const firstProjectAuthorized = useRef(true);
  /** The handoff has navigated away. */
  const left = useRef(false);
  const stillWaiting = useRuntimeRequestWait(isConnected && !error && !archived && !emptied, attempt);

  useEffect(() => {
    const withdrawCreation = () => {
      createRequested.current = false;
      firstProjectAuthorized.current = false;
    };
    if (!isConnected) {
      createRequested.current = false;
      // Not connected yet is not a loss: only a connection an attempt already ran on spends the first-project authorization.
      if (activeAttempt.current) withdrawCreation();
      return undefined;
    }
    if (left.current) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    activeAttempt.current = controller;
    // Before any request. The gate keeps this mounted beneath its overlay, so only this says the connection is gone.
    const unsubscribe = subscribeGateLoss(() => {
      withdrawCreation();
      controller.abort();
    });
    setError(null);
    setArchived(null);
    setEmptied(false);
    const pendingIntentId = readPendingIntent();
    let mutationIntentId: string | undefined;
    void prepareStarterProject({
      pendingIntentId,
      createIntentId: createRequested.current ? createIntent.current : undefined,
      rediscoveryOnly: !firstProjectAuthorized.current,
      binding: bindingRef.current,
      signal,
      onMutate: intentId => {
        mutationIntentId = intentId;
        writePendingIntent(intentId);
      },
    }).then(outcome => {
      if (signal.aborted) return;
      if ('archivedProjects' in outcome) {
        setArchived(outcome.archivedProjects);
        return;
      }
      if ('emptyWorkspace' in outcome) {
        setEmptied(true);
        return;
      }
      left.current = true;
      onReadyRef.current(outcome);
      finishIntent(pendingIntentId);
      finishIntent(mutationIntentId);
    }, reason => {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Please retry project setup.');
    });
    return () => {
      unsubscribe();
      controller.abort();
    };
  }, [isConnected, attempt, subscribeGateLoss]);

  const retry = () => setAttempt(value => value + 1);
  const createProject = () => {
    createIntent.current ??= crypto.randomUUID();
    createRequested.current = true;
    retry();
  };
  const openEditor = onContinueWithoutProject && (() => {
    left.current = true;
    activeAttempt.current?.abort();
    onContinueWithoutProject();
  });
  const state = error ? 'error' : archived ? 'archived' : emptied ? 'empty' : stillWaiting ? 'waiting' : 'opening';
  const title = {
    error: "Couldn't open your project",
    archived: 'Your projects are archived',
    empty: 'Your workspace has no project yet',
    waiting: 'Still getting your project ready',
    opening: 'Opening your project…',
  }[state];
  const primary = archived || emptied
    ? <Button className="h-11 w-full rounded-xl" onClick={createProject}>Create a new project</Button>
    : <Button className="h-11 w-full rounded-xl" onClick={retry}>Try again</Button>;
  return <main aria-label="Opening your project">
    <EditorCardLayer cardKey={state}>
      <EditorCard title={title}
        sentence={error ? <span role="alert">Astrid on this computer couldn&apos;t set it up.</span>
          : <span role="status">{archived ? 'Every project in this workspace is archived, so nothing was opened or created.'
            : emptied ? 'Astrid reconnected and found no project, so nothing was created. Create one when you are ready.'
            : stillWaiting ? 'Astrid on this computer is taking longer than usual. You can keep waiting or try again.'
              : 'Astrid is connected and getting your project ready.'}</span>}>
        {state !== 'opening' && <div className="space-y-3">
          {error && <CardDisclosure label="Details"><p className="break-words font-mono text-xs">{error}</p></CardDisclosure>}
          {archived && <ul aria-label="Archived projects" className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-border/70 bg-muted/30 p-3 text-left text-sm">
            {archived.map(project => <li key={project.project_id} className="truncate">{project.name || project.slug}</li>)}
          </ul>}
          <div className={openEditor ? 'grid gap-2 sm:grid-cols-2' : ''}>
            {primary}
            {openEditor && <Button className="h-11 w-full rounded-xl" variant="outline" onClick={openEditor}>Open editor</Button>}
          </div>
        </div>}
      </EditorCard>
    </EditorCardLayer>
  </main>;
}
