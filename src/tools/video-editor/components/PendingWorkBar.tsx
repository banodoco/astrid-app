import { useState } from 'react';
import { Button } from '@/shared/components/ui/button.tsx';
import { toast } from '@/shared/components/ui/toast.tsx';
import type { PendingWorkItem } from '@/tools/video-editor/runtime/pendingWorkRegistry.ts';

/**
 * The editor's one persistent place for work an extension has in progress, with the words the
 * extension gave and a Stop. It lives outside every panel, so Stop stays reachable when the panel
 * is hidden, collapsed or full screen.
 */
export function PendingWorkBar({ work }: { work: readonly PendingWorkItem[] }) {
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set());
  const stop = async (item: PendingWorkItem) => {
    setStopping((current) => new Set(current).add(item.key));
    try {
      await item.stop();
    } catch {
      toast.error(`Could not stop: ${item.status}. Try Stop again.`);
    } finally {
      setStopping((current) => {
        const next = new Set(current);
        next.delete(item.key);
        return next;
      });
    }
  };
  return (
    <div role="status" data-testid="pending-work-bar" className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-muted/60 px-3 py-1 text-sm">
      {work.map((item) => (
        <div key={item.key} className="flex items-center gap-2">
          <span>{item.status}</span>
          <Button size="sm" variant="destructive" disabled={stopping.has(item.key)} onClick={() => void stop(item)}>Stop</Button>
        </div>
      ))}
    </div>
  );
}
