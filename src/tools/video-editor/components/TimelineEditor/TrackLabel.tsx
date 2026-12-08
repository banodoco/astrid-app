import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { DraggableAttributes } from '@dnd-kit/core';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { SyntheticListenerMap } from '@dnd-kit/core/dist/hooks/utilities';
import { Check, GripVertical, Settings, Trash2, Video, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/shared/components/ui/button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/shared/components/ui/dialog.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select.tsx';
import { Slider } from '@/shared/components/ui/slider.tsx';
import { cn } from '@/shared/components/ui/contracts/cn.ts';
import { usePortalMousedownGuard } from '@/shared/hooks/usePortalMousedownGuard.ts';
import {
  ExtensionContextMenuItems,
  hasEligibleExtensionContextMenuItems,
} from '@/tools/video-editor/components/TimelineEditor/ExtensionContextMenuItems.tsx';
import { VideoEditorRuntimeContext } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { trackStatus } from '@/tools/video-editor/data/timelineOutputProjection.ts';
import { buildTimelineStatusRegistry, type TimelineStatusRecord } from '@/tools/video-editor/data/timelineStatusRegistry.ts';
import { useTimelineEditorDataSafe, useTimelineEditorOpsSafe, useTimelineStoreApiSafe } from '@/tools/video-editor/hooks/timelineStore.ts';
import { withTimelineRowStatus } from '@/tools/video-editor/hooks/useTimelineTrackManagement.ts';
import { isTrackMuted } from '@/tools/video-editor/lib/editor-utils.ts';
import { trackLabelAttrs } from '@/tools/video-editor/lib/timeline-dom.ts';
import type { TimelineDeviceClass } from '@/tools/video-editor/lib/mobile-interaction-model.ts';
import type { TimelineStatus, TrackBlendMode, TrackDefinition, TrackFit } from '@/tools/video-editor/types/index.ts';
import type { TargetContextPayload } from '@astrid/editor-sdk';

interface TrackLabelProps {
  id: string;
  track: TrackDefinition;
  isSelected: boolean;
  hasClips: boolean;
  deviceClass?: TimelineDeviceClass;
  onSelect: (trackId: string) => void;
  onChange: (trackId: string, patch: Partial<TrackDefinition>) => void;
  onRemove: (trackId: string) => void;
}

interface TrackLabelContentProps {
  track: TrackDefinition;
  /** Read-only context shown in the label without changing the persisted name. */
  displayLabel?: string;
  isSelected: boolean;
  hasClips: boolean;
  deviceClass?: TimelineDeviceClass;
  onSelect: (trackId: string) => void;
  onChange: (trackId: string, patch: Partial<TrackDefinition>) => void;
  onRemove: (trackId: string) => void;
  readOnly?: boolean;
  /** Retain the desktop name field during a save-readiness hold, without actions. */
  showReadOnlyTrackName?: boolean;
  rowDragging?: boolean;
  dragListeners?: SyntheticListenerMap;
  dragAttributes?: DraggableAttributes;
}

export const FIT_OPTIONS: { value: TrackFit; label: string }[] = [
  { value: 'cover', label: 'Cover' },
  { value: 'contain', label: 'Contain' },
  { value: 'manual', label: 'Manual' },
];

export const BLEND_OPTIONS: { value: TrackBlendMode; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'darken', label: 'Darken' },
  { value: 'lighten', label: 'Lighten' },
  { value: 'soft-light', label: 'Soft Light' },
  { value: 'hard-light', label: 'Hard Light' },
];

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return <div className="text-[11px] font-medium text-muted-foreground">{children}</div>;
}

interface TrackContextMenuState {
  x: number;
  y: number;
  target: TargetContextPayload;
}

function validateTrackContextMenuTarget(
  target: TargetContextPayload,
  currentTrackId: string,
): string | null {
  if (target.target !== 'track') return null;
  if (target.trackId !== currentTrackId) {
    return `Track "${target.trackId}" is no longer available.`;
  }
  return null;
}

function TrackExtensionContextMenu({
  menu,
  menuRef,
  trackId,
  closeMenu,
}: {
  menu: TrackContextMenuState;
  menuRef: React.RefObject<HTMLDivElement>;
  trackId: string;
  closeMenu: () => void;
}) {
  const [adjusted, setAdjusted] = useState<{ x: number; y: number } | null>(null);
  const runtime = useContext(VideoEditorRuntimeContext);
  const commandRegistry = runtime?.commandRegistry;
  const extensions = runtime?.extensionRuntime?.extensions ?? [];
  const items = commandRegistry
    ? commandRegistry.getSnapshot().contextMenuItems.filter((item) => item.target === menu.target.target)
    : [];

  useLayoutEffect(() => {
    const node = menuRef.current;
    if (!node) {
      setAdjusted(null);
      return;
    }

    const recompute = () => {
      const rect = node.getBoundingClientRect();
      const pad = 8;
      setAdjusted({
        x: Math.max(pad, Math.min(menu.x, window.innerWidth - rect.width - pad)),
        y: Math.max(pad, Math.min(menu.y, window.innerHeight - rect.height - pad)),
      });
    };

    recompute();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(recompute);
    observer.observe(node);
    return () => observer.disconnect();
  }, [menu.x, menu.y, menuRef]);

  usePortalMousedownGuard(menuRef);

  const pos = adjusted ?? menu;

  return createPortal(
    <div
      ref={menuRef}
      className="fixed z-50 min-w-[10rem] overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95"
      style={{ left: pos.x, top: pos.y, visibility: adjusted ? 'visible' : 'hidden' }}
    >
      <ExtensionContextMenuItems
        items={items}
        target={menu.target}
        extensions={extensions}
        commandRegistry={commandRegistry}
        closeMenu={closeMenu}
        validateTarget={(target) => validateTrackContextMenuTarget(target, trackId)}
      />
    </div>,
    document.body,
  );
}

/** Shared vocabulary picker. Menus use an inline select so their outside-click
 * dismissal never races a portalled option. Track settings keep the existing select.
 */
export function TimelineStatusPicker({
  value, meta, label, disabled = false, canDeclare = true, inline = false, onSelect,
}: {
  value: TimelineStatus;
  meta?: Record<string, unknown>;
  label: string;
  disabled?: boolean;
  canDeclare?: boolean;
  inline?: boolean;
  onSelect: (status: TimelineStatus, declaration?: TimelineStatusRecord) => void | Promise<void>;
}) {
  const registry = buildTimelineStatusRegistry(meta);
  const [creating, setCreating] = useState(false);
  const [id, setId] = useState('x-');
  const [name, setName] = useState('');
  const [colour, setColour] = useState('#64748b');
  const [renders, setRenders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submit = async (status: TimelineStatus, declaration?: TimelineStatusRecord) => {
    setPending(true);
    setError(null);
    try {
      await onSelect(status, declaration);
      setCreating(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change status');
    } finally {
      setPending(false);
    }
  };
  const select = (next: string) => {
    if (next === 'new-status') {
      setCreating(true);
      setError(null);
    } else {
      const row = registry.get(next as TimelineStatus);
      if (row) void submit(row.id);
    }
  };
  const options = [...registry.values()];
  const creatingValid = /^x-[a-z0-9][a-z0-9-]*$/.test(id) && name.trim().length > 0
    && !registry.has(id as TimelineStatus);
  return (
    <div className="space-y-2" onKeyDown={event => {
      if (event.key !== 'Escape') event.stopPropagation();
    }}>
      {inline ? (
        <select aria-label={label} className="w-full rounded border bg-background p-1 text-xs"
          value={creating ? 'new-status' : value} disabled={disabled || pending}
          onChange={event => select(event.target.value)}>
          {options.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
          <option value="new-status" disabled={!canDeclare}>New status…</option>
        </select>
      ) : (
        <Select disabled={disabled || pending} value={creating ? 'new-status' : value} onValueChange={select}>
          <SelectTrigger className="h-9 text-xs" aria-label={label}>
            <SelectValue>{creating ? 'New status…' : registry.get(value)?.label ?? value}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {options.map(row => <SelectItem key={row.id} value={row.id}>{row.label}</SelectItem>)}
            <SelectItem value="new-status" disabled={!canDeclare}>New status…</SelectItem>
          </SelectContent>
        </Select>
      )}
      {creating && (
        <div className="space-y-2 text-xs">
          <label className="block">Status id<input aria-label="Status id" className="block w-full rounded border bg-background p-1" value={id} onChange={event => setId(event.target.value)} disabled={disabled || pending} /></label>
          <label className="block">Status label<input aria-label="Status label" className="block w-full rounded border bg-background p-1" value={name} onChange={event => setName(event.target.value)} disabled={disabled || pending} /></label>
          <label className="flex items-center gap-2">Colour<input aria-label="Status colour" type="color" value={colour} onChange={event => setColour(event.target.value)} disabled={disabled || pending} /></label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={renders} onChange={event => setRenders(event.target.checked)} disabled={disabled || pending} />Included in export</label>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={disabled || pending || !creatingValid}
              onClick={() => void submit(id as TimelineStatus, { id: id as TimelineStatus, label: name.trim(), colour, renders, description: '' })}>Create status</Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => { setCreating(false); setError(null); }}>Cancel</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function TrackSettingsFields({
  track,
  onChange,
  disabled = false,
  className,
}: {
  track: TrackDefinition;
  disabled?: boolean;
  /** Lays the fields out; each field is a direct child. */
  className?: string;
  onChange: (trackId: string, patch: Partial<TrackDefinition>) => void;
}) {
  const timeline = useTimelineEditorDataSafe();
  const ops = useTimelineEditorOpsSafe();
  const runtime = useContext(VideoEditorRuntimeContext);
  const meta = timeline?.resolvedConfig?.meta;
  const status = trackStatus(track);
  const statusRecord = buildTimelineStatusRegistry(meta).get(status);
  const statusDisabled = disabled || runtime?.timelineEditability?.checkTimeline?.().allowed === false
    || runtime?.timelineEditability?.check({ clipId: '__track-status__', sourceTrackId: track.id, targetTrackId: track.id }).allowed === false;
  return (
    <div className={cn('space-y-4 pt-2', className)}>
      <div className="space-y-1.5">
        <FieldLabel>Use</FieldLabel>
        <TimelineStatusPicker label="Track status" value={status} meta={meta} disabled={statusDisabled}
          canDeclare={Boolean(timeline && ops)}
          onSelect={(next, declaration) => {
            if (runtime?.timelineEditability?.checkTimeline?.().allowed === false
              || runtime?.timelineEditability?.check({ clipId: '__track-status__', sourceTrackId: track.id, targetTrackId: track.id }).allowed === false) throw new Error('Track is read-only');
            if (!declaration) { onChange(track.id, { status: next }); return; }
            const current = timeline?.dataRef.current;
            if (!current || !ops) throw new Error('Timeline is unavailable');
            ops.applyEdit({ type: 'config', resolvedConfig: withTimelineRowStatus(current.resolvedConfig, 'track', track.id, next, declaration) }, { selectedTrackId: track.id });
          }} />
        <p className="text-xs text-muted-foreground">
          {statusRecord?.renders ? 'Included in final output.' : 'Excluded from final output.'}
          {' '}Applies to all items on this track.
        </p>
      </div>
      {track.kind === 'visual' && (
        <>
          <div className="space-y-1.5">
            <FieldLabel>Fit</FieldLabel>
            <Select
              disabled={disabled}
              value={track.fit ?? 'contain'}
              onValueChange={(value) => onChange(track.id, { fit: value as TrackFit })}
            >
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {FIT_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <FieldLabel>Scale ({((track.scale ?? 1) * 100).toFixed(0)}%)</FieldLabel>
            <Slider
              disabled={disabled}
              value={[track.scale ?? 1]}
              min={0.1}
              max={2}
              step={0.05}
              onValueChange={(v) => onChange(track.id, { scale: v })}
            />
          </div>
          <div className="space-y-1.5">
            <FieldLabel>Opacity ({((track.opacity ?? 1) * 100).toFixed(0)}%)</FieldLabel>
            <Slider
              disabled={disabled}
              value={[track.opacity ?? 1]}
              min={0}
              max={1}
              step={0.05}
              onValueChange={(v) => onChange(track.id, { opacity: v })}
            />
          </div>
          <div className="space-y-1.5">
            <FieldLabel>Blend Mode</FieldLabel>
            <Select
              disabled={disabled}
              value={track.blendMode ?? 'normal'}
              onValueChange={(value) => onChange(track.id, { blendMode: value as TrackBlendMode })}
            >
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {BLEND_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      )}
      {track.kind === 'audio' && (
        <div className="space-y-2">
          <div className="space-y-1.5">
            <FieldLabel>Default Volume ({((track.volume ?? 1) * 100).toFixed(0)}%)</FieldLabel>
            <Slider
              disabled={disabled}
              value={[track.volume ?? 1]}
              min={0}
              max={1}
              step={0.05}
              onValueChange={(v) => onChange(track.id, { volume: v })}
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            className="gap-1.5"
            onClick={() => onChange(track.id, { muted: !isTrackMuted(track) })}
          >
            {isTrackMuted(track) ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {isTrackMuted(track) ? 'Unmute Track' : 'Mute Track'}
          </Button>
        </div>
      )}
    </div>
  );
}

interface TrackSettingsDialogProps {
  track: TrackDefinition;
  triggerClassName: string;
  iconClassName: string;
  onChange: (trackId: string, patch: Partial<TrackDefinition>) => void;
}

function TrackSettingsDialog({
  track,
  triggerClassName,
  iconClassName,
  onChange,
}: TrackSettingsDialogProps) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn(triggerClassName, 'text-muted-foreground')}
          title="Track settings"
          aria-label="Track settings"
          onClick={(event) => event.stopPropagation()}
        >
          <Settings className={iconClassName} />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{track.label} — Track settings</DialogTitle>
          <DialogDescription>
            Choose how this track is used, and defaults for new items.
          </DialogDescription>
        </DialogHeader>
        <TrackSettingsFields track={track} onChange={onChange} />
      </DialogContent>
    </Dialog>
  );
}

const subscribeWithoutTimeline = () => () => {};

/** Read the project vocabulary and inherited lane status reactively, without
 * subscribing each clip to unrelated changes in the whole editor data slice. */
export function useTimelineStatusRecord(status?: TimelineStatus, trackId?: string): TimelineStatusRecord {
  const store = useTimelineStoreApiSafe();
  const subscribe = store?.subscribe ?? subscribeWithoutTimeline;
  const meta = useSyncExternalStore(subscribe, () => store?.getState().data.data?.config.meta);
  const effective = useSyncExternalStore(subscribe, () =>
    status ?? store?.getState().data.data?.tracks.find(track => track.id === trackId)?.status ?? 'output',
  );
  const registry = useMemo(() => buildTimelineStatusRegistry(meta), [meta]);
  return registry.get(effective) ?? {
    id: effective,
    label: effective,
    colour: '#64748b',
    renders: false,
    description: 'Undeclared status.',
  };
}

export function TimelineStatusChip({ status, className }: { status: TimelineStatusRecord; className?: string }) {
  const hover = [status.label, status.description, ...(!status.renders ? ['not in export'] : [])].filter(Boolean).join(' — ');
  return (
    <span
      data-timeline-status={status.id}
      title={hover}
      aria-label={hover}
      className={cn('pointer-events-auto inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm text-[10px] font-semibold leading-none text-slate-950', className)}
      style={{ backgroundColor: status.colour }}
    >
      {status.label.trim().charAt(0).toUpperCase()}
    </span>
  );
}

export function TrackLabelContent({
  track,
  displayLabel,
  isSelected,
  hasClips,
  deviceClass = 'desktop',
  onSelect,
  onChange,
  onRemove,
  readOnly = false,
  showReadOnlyTrackName = false,
  rowDragging = false,
  dragListeners,
  dragAttributes,
}: TrackLabelContentProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [contextMenu, setContextMenu] = useState<TrackContextMenuState | null>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const runtime = useContext(VideoEditorRuntimeContext);
  const commandRegistry = runtime?.commandRegistry;
  const extensions = runtime?.extensionRuntime?.extensions ?? [];

  const closeMenu = useCallback(() => setContextMenu(null), []);

  useEffect(() => {
    if (!confirmingDelete) return;
    confirmTimerRef.current = setTimeout(() => setConfirmingDelete(false), 2000);
    return () => { if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current); };
  }, [confirmingDelete]);

  const handleRemoveClick = useCallback((event: React.MouseEvent) => {
    event.stopPropagation();
    if (!hasClips) {
      onRemove(track.id);
      return;
    }
    if (confirmingDelete) {
      setConfirmingDelete(false);
      onRemove(track.id);
    } else {
      setConfirmingDelete(true);
    }
  }, [confirmingDelete, hasClips, onRemove, track.id]);

  useEffect(() => {
    if (!contextMenu) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        closeMenu();
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu();
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [contextMenu, closeMenu]);

  const handleContextMenu = useCallback((event: React.MouseEvent) => {
    const target: TargetContextPayload = { target: 'track', trackId: track.id };
    if (!hasEligibleExtensionContextMenuItems(commandRegistry, extensions, target)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    onSelect(track.id);
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      target,
    });
  }, [commandRegistry, extensions, onSelect, readOnly, track.id]);

  // Touch selects the track for the shared Inspector; desktop keeps hover actions.
  const showTrackActions = !readOnly && deviceClass === 'desktop';
  const showTrackName = showTrackActions || (readOnly && showReadOnlyTrackName && deviceClass === 'desktop');
  const status = useTimelineStatusRecord(track.status);

  return (
    <>
      <div
        className={cn(
          'group relative flex h-9 items-center gap-1 border-b border-border text-xs text-foreground',
          deviceClass === 'desktop' ? 'px-2' : 'px-1.5',
          isSelected ? 'bg-accent/70' : 'bg-card/60 hover:bg-accent/50',
        )}
        {...trackLabelAttrs(track.id)}
        data-track-dragging={rowDragging ? 'true' : undefined}
        onClick={() => onSelect(track.id)}
        onContextMenu={readOnly ? undefined : handleContextMenu}
      >
        <span className="pointer-events-none relative z-10 flex shrink-0 items-center gap-1 text-muted-foreground">
          {track.kind === 'visual' ? <Video className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          <TimelineStatusChip status={status} />
        </span>

        {/* Full label shown at rest; on desktop it fades out for the hover overlay */}
        <span
          className={cn('min-w-0 flex-1 truncate', showTrackName && (rowDragging || readOnly ? 'opacity-0' : 'transition-opacity group-hover:opacity-0'))}
          title={displayLabel ?? track.label}
        >
          {displayLabel ?? track.label}
        </span>

        {showTrackName ? (
          /* Keep the existing activator mounted during a drag. The name stays
             visible without hover, and unrelated actions release its space. */
          <div className={cn('absolute inset-0 flex items-center gap-1 px-2', rowDragging || readOnly ? 'opacity-100' : 'opacity-0 transition-opacity group-hover:opacity-100')}>
            <span className="w-[34px] shrink-0" />
            <input
              className="min-w-0 flex-1 bg-transparent text-xs outline-none"
              value={rowDragging ? displayLabel ?? track.label : track.label}
              aria-label="Track name"
              readOnly={readOnly || rowDragging}
              onChange={readOnly ? undefined : (event) => onChange(track.id, { label: event.target.value })}
              onClick={(event) => event.stopPropagation()}
            />
            {showTrackActions && <div className="flex shrink-0 items-center">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6 cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
                title="Reorder track"
                aria-label="Reorder track"
                onClick={(event) => event.stopPropagation()}
                {...dragAttributes}
                {...dragListeners}
              >
                <GripVertical className="h-3.5 w-3.5" />
              </Button>
              <TrackSettingsDialog
                track={track}
                triggerClassName={cn('h-6 w-6', rowDragging && 'hidden')}
                iconClassName="h-3.5 w-3.5"
                onChange={onChange}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('h-6 w-6', rowDragging && 'hidden', confirmingDelete ? 'text-destructive hover:text-destructive' : 'text-muted-foreground')}
                title={confirmingDelete ? 'Click again to confirm deletion' : 'Remove track'}
                onClick={handleRemoveClick}
              >
                {confirmingDelete ? <Check className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
              </Button>
            </div>}
          </div>
        ) : null}
      </div>
      {contextMenu && (
        <TrackExtensionContextMenu
          menu={contextMenu}
          menuRef={menuRef}
          trackId={track.id}
          closeMenu={closeMenu}
        />
      )}
    </>
  );
}

export function TrackLabel({
  id,
  track,
  isSelected,
  hasClips,
  deviceClass,
  onSelect,
  onChange,
  onRemove,
}: TrackLabelProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <TrackLabelContent
        track={track}
        isSelected={isSelected}
        hasClips={hasClips}
        deviceClass={deviceClass}
        onSelect={onSelect}
        onChange={onChange}
        onRemove={onRemove}
        rowDragging={isDragging}
        dragListeners={listeners}
        dragAttributes={attributes}
      />
    </div>
  );
}
