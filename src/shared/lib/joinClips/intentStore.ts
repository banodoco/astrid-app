import type { PendingJoinClipScope } from '@/shared/lib/joinClips/pendingQueue';

type JoinClipsIntentListener = (scope: PendingJoinClipScope) => void;
const listeners = new Set<JoinClipsIntentListener>();

/** Notification only. The acknowledged Runtime document remains the sole queue authority. */
export function notifyJoinClipsIntent(scope: PendingJoinClipScope): void {
  if (!scope.projectId || !scope.actorId || !scope.realmId) return;
  const notification = Object.freeze({ ...scope });
  listeners.forEach(listener => {
    try {
      listener(notification);
    } catch { /* a listener cannot invalidate another listener's notification */ }
  });
}

export function subscribeJoinClipsIntents(listener: JoinClipsIntentListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** @internal For unit-test isolation only. */
export function _clearJoinClipsIntentsForTesting(): void {
  listeners.clear();
}
