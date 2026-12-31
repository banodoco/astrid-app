import type { ExtensionPendingWork, ExtensionPendingWorkState } from '@/sdk/context.ts';

/** One line of the editor's "work in progress" place: what is running, and a Stop for the newest of it. */
export interface PendingWorkItem {
  /** Stable while the same extension keeps the same status; the key to render it by. */
  readonly key: string;
  readonly status: string;
  /** Asks the newest open session with this status to stop. Resolves at once when none is open. */
  stop(): Promise<void>;
}

/** What the editor shell reads: the combined state, and each running piece of work. */
export interface PendingWorkSnapshot extends ExtensionPendingWorkState {
  readonly work: readonly PendingWorkItem[];
}

const EMPTY: PendingWorkSnapshot = Object.freeze({ writing: false, unsaved: false, work: Object.freeze([]) });

interface Session {
  readonly extensionId: string;
  readonly work: ExtensionPendingWork;
}

const groupKey = (session: Session) => JSON.stringify([session.extensionId, session.work.status]);

/** Editor-local pending work from any extension, aggregated for navigation. */
export function createPendingWorkRegistry() {
  const reports = new Map<string, ExtensionPendingWorkState>();
  /** Open sessions in the order they began; an ended session is removed, so it can never be stopped. */
  const sessions = new Set<Session>();
  const listeners = new Set<() => void>();
  let current = EMPTY;

  /** The newest open session of a group, read at the moment of use so no stale snapshot reaches a closed one. */
  const newest = (key: string) => [...sessions].reverse().find((session) => groupKey(session) === key);

  const publish = () => {
    const keys = [...new Set([...sessions].map(groupKey))];
    const work = keys.map((key): PendingWorkItem => ({
      key,
      status: newest(key)!.work.status,
      stop: async () => { await newest(key)?.work.stop(); },
    }));
    const writing = work.length > 0 || [...reports.values()].some((state) => state.writing);
    const unsaved = [...reports.values()].some((state) => state.unsaved);
    const same = writing === current.writing && unsaved === current.unsaved
      && work.length === current.work.length
      && work.every((item, index) => item.key === current.work[index].key && item.status === current.work[index].status);
    if (same) return;
    current = Object.freeze({ writing, unsaved, work: Object.freeze(work) });
    for (const listener of listeners) listener();
  };
  return {
    report(extensionId: string, state: ExtensionPendingWorkState) {
      reports.set(extensionId, { writing: !!state.writing, unsaved: !!state.unsaved });
      publish();
    },
    /** Register work in progress; the returned function ends this session and no other. */
    begin(extensionId: string, work: ExtensionPendingWork): () => void {
      const session: Session = { extensionId, work };
      sessions.add(session);
      publish();
      return () => {
        if (sessions.delete(session)) publish();
      };
    },
    /** The extension went away: drop whatever it still has registered. */
    clear(extensionId: string) {
      reports.delete(extensionId);
      for (const session of [...sessions]) if (session.extensionId === extensionId) sessions.delete(session);
      publish();
    },
    snapshot: () => current,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

export type PendingWorkRegistry = ReturnType<typeof createPendingWorkRegistry>;
