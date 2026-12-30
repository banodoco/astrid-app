import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Project } from '@/types/project';
import { AstridRuntimeClient, RuntimeUnavailableError } from '@/integrations/runtime/client';
import { ApiError } from '@/integrations/runtime/generated';
import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';
import { preloadingService } from '@/shared/lib/preloading';
import { UserPreferences } from '@/shared/settings/userPreferences';
import { determineProjectIdToSelect } from './useProjectCRUD';
import { setProjectSelectionFallbackId } from '@/shared/contexts/projectSelectionStore';
import { getRuntimeDocumentProjectId, hasRuntimeDocumentIdentity, isRuntimeDocumentMode } from '@/app/runtime/runtimeDocument';

interface UseProjectSelectionOptions {
  userId: string | null;
  userPreferences: UserPreferences | undefined;
  isLoadingPreferences: boolean;
  updateUserSettings: (scope: 'user', patch: Partial<UserPreferences>) => Promise<void>;
}

function urlOwnsSelection(): boolean {
  if (typeof window === 'undefined') return false;
  return hasRuntimeDocumentIdentity(window.location.search)
    || isRuntimeDocumentMode(window.location.search, window.location.pathname);
}

interface SelectionSession {
  owner: object;
  active: boolean;
  client: AstridRuntimeClient;
  projects: Project[] | null;
  restoredProjectId: string | null | undefined;
  hasChoice: boolean;
  hasExplicitReset: boolean;
  writes: Promise<void>;
}

function canRetryReset(error: unknown): boolean {
  return error instanceof TypeError || error instanceof RuntimeUnavailableError
    || (error instanceof DOMException && error.name === 'TimeoutError')
    || (error instanceof ApiError && (error.status >= 500 || error.status === 408 || error.status === 429));
}

/** Runtime owns durable resume; this hook owns only the current window's choice. */
export function useProjectSelection({ userId, userPreferences }: UseProjectSelectionOptions) {
  const isUrlOwnedMode = urlOwnsSelection();
  const urlProjectId = getRuntimeDocumentProjectId();
  // Old CRUD callbacks must not supply a previous user's catalog to a new session,
  // including when the same user signs out and then signs back in.
  const owner = useMemo(() => ({ userId, isUrlOwnedMode, urlProjectId }), [userId, isUrlOwnedMode, urlProjectId]);
  const [selection, setSelection] = useState(() => ({ owner, projectId: urlProjectId }));
  const selectedProjectId = selection.owner === owner ? selection.projectId : urlProjectId;
  const selectedProjectIdRef = useRef(selectedProjectId);
  const sessionRef = useRef<SelectionSession | null>(null);

  // Retain the coordinator's interface without consulting its retired selection field.
  const userPreferencesRef = useRef(userPreferences);
  useEffect(() => { userPreferencesRef.current = userPreferences; }, [userPreferences]);

  const publish = useCallback((projectId: string | null) => {
    selectedProjectIdRef.current = projectId;
    setProjectSelectionFallbackId(projectId);
    setSelection(previous => previous.owner === owner && previous.projectId === projectId
      ? previous : { owner, projectId });
    preloadingService.onProjectChange(projectId);
  }, [owner]);

  const isCurrent = useCallback((session: SelectionSession) =>
    session.active && sessionRef.current === session && session.owner === owner && !urlOwnsSelection(), [owner]);

  const persist = useCallback((session: SelectionSession, projectId: string | null) => {
    // Allocate before queuing, once for this intent. Never replace a key after an
    // uncertain response: Runtime replay must not clear a newer window's selection.
    const resetKey = projectId === null
      ? globalThis.crypto?.randomUUID?.() ?? 'selection-reset-' + Date.now() + '-' + Math.random().toString(36).slice(2)
      : null;
    // Keep this window's mutations in order, including all retries of a reset.
    session.writes = session.writes.then(async () => {
      if (!isCurrent(session)) return;
      if (projectId !== null) {
        await session.client.selectProject(projectId, 'workspace');
        return;
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!isCurrent(session)) return;
        try {
          await session.client.clearProjectSelection(resetKey!);
          return;
        } catch (error) {
          if (attempt === 2 || !canRetryReset(error)) throw error;
        }
      }
    }).catch(error => {
      if (isCurrent(session)) {
        normalizeAndPresentError(error, { context: 'ProjectContext.selection', toastTitle: 'Failed to save project selection' });
      }
    });
  }, [isCurrent]);

  const choose = useCallback((session: SelectionSession, projectId: string | null, isExplicitChoice = true) => {
    // Both explicit choices and catalog fallbacks supersede any pending read.
    session.hasChoice = true;
    session.hasExplicitReset = isExplicitChoice && projectId === null;
    publish(projectId);
    persist(session, projectId);
  }, [persist, publish]);

  const applyRestore = useCallback((session: SelectionSession) => {
    if (!isCurrent(session) || session.hasChoice || session.projects === null
      || session.restoredProjectId === undefined) return;
    const projectId = determineProjectIdToSelect(session.projects, null, session.restoredProjectId);
    // An empty catalog has not established a choice. Keep the saved Runtime
    // selection available for a later nonempty catalog in this same session.
    session.hasChoice = projectId !== null;
    publish(projectId);
    // Reading a valid selection does not write it back. A missing/deleted choice
    // follows the existing first-project default, using only the accepted catalog.
    if (projectId !== null && projectId !== session.restoredProjectId) persist(session, projectId);
  }, [isCurrent, persist, publish]);

  useEffect(() => {
    publish(isUrlOwnedMode ? urlProjectId : null);
    if (!userId || isUrlOwnedMode) {
      sessionRef.current = null;
      return;
    }
    const controller = new AbortController();
    const session: SelectionSession = {
      owner, active: true, client: new AstridRuntimeClient({ signal: controller.signal }),
      projects: null, restoredProjectId: undefined, hasChoice: false, hasExplicitReset: false, writes: Promise.resolve(),
    };
    sessionRef.current = session;
    void (async () => {
      try {
        const identity = await session.client.getRecoverableIdentity();
        if (!isCurrent(session) || session.hasChoice) return;
        let saved: Record<string, unknown> | null;
        try {
          saved = await session.client.currentProject();
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 404 && error.code === 'not_found')) throw error;
          saved = null;
        }
        if (!isCurrent(session) || session.hasChoice) return;
        if (saved === null) {
          session.restoredProjectId = null;
        } else {
          const project = saved.project as Record<string, unknown> | null;
          if (saved.actor_id !== identity.actorId || (saved.scope !== 'workspace' && saved.scope !== 'user')
            || !project || project.realm_id !== identity.realmId
            || typeof project.project_id !== 'string' || !project.project_id.trim()
            || (project.archived !== undefined && typeof project.archived !== 'boolean')) {
            throw new Error('Runtime project selection does not match the authenticated actor and realm');
          }
          session.restoredProjectId = project.archived ? null : project.project_id;
        }
        applyRestore(session);
      } catch (error) {
        if (isCurrent(session) && !session.hasChoice) {
          normalizeAndPresentError(error, { context: 'ProjectContext.restore', toastTitle: 'Failed to restore project selection' });
        }
      }
    })();
    return () => {
      session.active = false;
      controller.abort();
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [userId, isUrlOwnedMode, urlProjectId, owner, publish, isCurrent, applyRestore]);

  const handleSetSelectedProjectId = useCallback((projectId: string | null) => {
    const session = sessionRef.current;
    if (session && isCurrent(session)) choose(session, projectId);
  }, [isCurrent, choose]);

  /** Only this epoch-bound callback may establish that a catalog is current. */
  const handleProjectsLoaded = useCallback((projects: Project[], isNewDefault: boolean) => {
    const session = sessionRef.current;
    if (!session || !isCurrent(session)) return;
    session.projects = projects;
    if (isNewDefault && projects.length) {
      choose(session, projects[0].id);
    } else if (session.hasChoice) {
      const current = selectedProjectIdRef.current;
      // Reconsider an automatic empty fallback, but never undo an explicit reset.
      if (current !== null || !session.hasExplicitReset) {
        const next = determineProjectIdToSelect(projects, current, null);
        if (next !== current) choose(session, next, false);
      }
    } else {
      applyRestore(session);
    }
  }, [isCurrent, choose, applyRestore]);

  const applyCrossDeviceSync = useCallback((_projects: Project[]) => {
    const session = sessionRef.current;
    // The coordinator can still hold a previous user's array during a switch.
    // Re-evaluate only a catalog accepted by handleProjectsLoaded for this owner.
    if (session) applyRestore(session);
  }, [applyRestore]);

  const handleProjectCreated = useCallback((project: Project) => {
    handleSetSelectedProjectId(project.id);
  }, [handleSetSelectedProjectId]);

  const handleProjectDeleted = useCallback((remainingProjects: Project[]) => {
    const session = sessionRef.current;
    if (!session || !isCurrent(session)) return;
    session.projects = remainingProjects;
    choose(session, determineProjectIdToSelect(remainingProjects, null, null));
  }, [isCurrent, choose]);

  return {
    selectedProjectId,
    setSelectedProjectId: handleSetSelectedProjectId,
    applyCrossDeviceSync,
    handleProjectsLoaded,
    handleProjectCreated,
    handleProjectDeleted,
    userPreferencesRef,
  };
}
