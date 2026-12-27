import { useEffect, useState } from 'react';
import type { CanonicalShotOccurrence } from '@/tools/video-editor/data/shotCompositionAdapter.ts';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types/index.ts';
import type { VideoEditorAssetResolver } from '@/tools/video-editor/lib/browser-runtime.ts';
import { mediaCrossOrigin } from '@/shared/lib/media/mediaCrossOrigin';
import type { ReferenceInspector } from '../../data/referenceInspector.ts';
import { ReferenceControls } from './ReferenceControls.tsx';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
const rows = (value: unknown): RecordValue[] =>
  Array.isArray(value) ? value.map(record).filter((item): item is RecordValue => !!item) : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const words = (value: unknown): string => Array.isArray(value)
  ? value.filter((item): item is string => typeof item === 'string').join(', ') : text(value);
const planOf = (occurrence?: CanonicalShotOccurrence) => record(record(occurrence?.revision.metadata)?.plan);
const nameOf = (occurrence: CanonicalShotOccurrence) =>
  text(record(occurrence.revision.metadata)?.name) || text(record(occurrence.revision.metadata)?.title)
  || text(occurrence.revision.name) || occurrence.shotId;

// TS-21's built-in vocabulary; custom declarations live on the timeline, not the plan.
const builtInTags: Record<string, readonly [string, string]> = {
  start: ['Start', '#22c55e'], end: ['End', '#ef4444'], keyframe: ['Keyframe', '#f59e0b'],
  character: ['Character', '#a78bfa'], look: ['Look', '#ec4899'], motion: ['Motion', '#38bdf8'],
  source: ['Source', '#64748b'], mask: ['Mask', '#f97316'], voice: ['Voice', '#14b8a6'],
  layout: ['Layout', '#6366f1'],
};

const planColours: Record<string, string> = {
  planned: '#94a3b8', in_progress: '#38bdf8', take_ready: '#f59e0b', approved: '#22c55e',
};

export function ShotPlanStatusChip({ plan }: { plan: unknown }) {
  const value = record(plan);
  const status = text(value?.status);
  if (!status) return null;
  const colour = planColours[status] ?? '#94a3b8';
  const note = text(value?.intent).replace(/\s+/g, ' ').trim();
  const title = note ? status + ' — ' + note : status;
  return <span data-testid="shot-plan-status-chip" title={title} aria-label={title}
    className="inline-flex shrink-0 items-center rounded px-1 text-[10px] font-medium"
    style={{ color: colour, backgroundColor: 'rgba(0,0,0,0.65)' }}>{status}</span>;
}

function TagChip({ id, meta }: { id: string; meta: unknown }) {
  const declared = rows(record(record(meta)?.astrid)?.use_tags).find((tag) => tag.id === id);
  const builtin = builtInTags[id];
  const label = builtin?.[0] ?? (text(declared?.label) || id);
  const colour = builtin?.[1] ?? (text(declared?.colour) || '#94a3b8');
  return <span className="rounded border px-1 text-[10px]" style={{ borderColor: colour, color: colour }}>{label}</span>;
}

type Material = { token?: string; src?: string; kind?: string; thumbnail?: string };
type CardProps = {
  plan: unknown;
  shotName: string;
  occurrenceId?: string;
  config?: ResolvedTimelineConfig | null;
  occurrences?: readonly CanonicalShotOccurrence[];
  assetResolver?: VideoEditorAssetResolver;
  onAsk?: (prompt: string) => void;
  references?: ReferenceInspector | null;
  parentRevision?: string;
  refresh?: () => void;
};

function findShot(occurrences: readonly CanonicalShotOccurrence[], ref: string) {
  const placed = occurrences.find((entry) => entry.occurrenceId === ref);
  if (placed) return placed;
  const matches = occurrences.filter((entry) => entry.shotId === ref || nameOf(entry) === ref);
  if (matches.length && matches.every((entry) => entry.shotId === matches[0].shotId && entry.revisionId === matches[0].revisionId)) {
    return matches[0];
  }
}

function mediaMaterial(token: string, config?: ResolvedTimelineConfig | null, occurrence?: CanonicalShotOccurrence): Material {
  const entry = Object.values(config?.registry ?? {}).find((asset) =>
    asset.media_id === token || asset.handle === token);
  const raw = rows(occurrence?.revision.assets).find((asset) => asset.object_id === token || asset.media_id === token);
  return { token, src: entry?.src, thumbnail: entry?.thumbnailUrl, kind: entry?.type ?? (text(raw?.media_type) || text(raw?.type)) };
}

function clipMaterial(id: string, config?: ResolvedTimelineConfig | null, occurrence?: CanonicalShotOccurrence): Material | undefined {
  const timeline = record(record(occurrence?.revision.internal_timeline_revision)?.timeline);
  const clip = rows(timeline?.clips).find((item) => item.id === id);
  if (clip) {
    const asset = rows(occurrence?.revision.assets).find((item) => item.asset_id === (clip.asset_id ?? clip.asset));
    const token = text(asset?.object_id) || text(asset?.media_id);
    if (token) return mediaMaterial(token, config, occurrence);
    return {};
  }
  const parentClip = config?.clips.find((item) => item.id === id);
  if (!parentClip) return undefined;
  const entry = parentClip.assetEntry ?? (parentClip.asset ? config?.registry[parentClip.asset] : undefined);
  return { token: entry?.media_id, src: entry?.src, thumbnail: entry?.thumbnailUrl, kind: entry?.type };
}

function linkedTake(link: RecordValue, occurrence?: CanonicalShotOccurrence) {
  const plan = planOf(occurrence);
  const takes = rows(plan?.takes);
  if (text(link.step)) return takes.find((take) => take.step === link.step);
  const ref = text(link.take);
  if (ref === 'approved' && plan?.status === 'approved' && takes.length === 1) return takes[0];
  return takes.find((take) => take.generation === ref || take.media === ref || take.clip === ref);
}

function takeMaterial(take: RecordValue, config?: ResolvedTimelineConfig | null, occurrence?: CanonicalShotOccurrence) {
  if (text(take.media)) return mediaMaterial(text(take.media), config, occurrence);
  if (text(take.clip)) return clipMaterial(text(take.clip), config, occurrence);
  return undefined;
}

function inputView(input: RecordValue, props: CardProps, occurrence?: CanonicalShotOccurrence) {
  const { config, occurrences = [] } = props;
  if (text(input.make)) return { kind: 'make', label: text(input.make), have: false };
  if (text(input.media)) return { kind: 'media', label: text(input.media), material: mediaMaterial(text(input.media), config, occurrence), have: true };
  if (text(input.clip)) {
    const material = clipMaterial(text(input.clip), config, occurrence);
    return { kind: 'clip', label: text(input.clip), material, have: !!material };
  }
  const link = record(input.from);
  if (link) {
    const shot = findShot(occurrences, text(link.shot));
    const take = linkedTake(link, shot);
    const ref = shot ? nameOf(shot) : text(link.shot);
    const suffix = text(link.take) || text(link.step);
    return { kind: 'from', label: ref + (suffix ? ' · ' + suffix : ''), have: !!take,
      material: take ? takeMaterial(take, config, shot) : undefined };
  }
  return { kind: 'unknown', label: 'Unknown input', have: false };
}

// The read-only host resolver may resolve media that are not placed on the timeline.
// Never use a raw managed ID as an image URL; missing/failed previews remain labelled.
function MaterialThumbnail({ material, label, resolver }: {
  material?: Material; label: string; resolver?: VideoEditorAssetResolver;
}) {
  const token = material?.token;
  const candidate = material?.thumbnail || material?.src;
  const immediate = candidate !== token ? candidate : undefined;
  const [resolved, setResolved] = useState<{ token: string; url: string } | null>(null);
  useEffect(() => {
    if (immediate || !token || !resolver?.resolveAssetUrl) return;
    let active = true;
    Promise.resolve().then(() => resolver.resolveAssetUrl(token)).then((url) => {
      if (active && typeof url === 'string' && url !== token) setResolved({ token, url });
    }).catch(() => { /* An unavailable preview does not edit or invalidate the plan. */ });
    return () => { active = false; };
  }, [immediate, token, resolver]);
  const src = immediate || (resolved?.token === token ? resolved?.url : undefined);
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!src || failedSrc === src) return <span className="text-[10px] text-muted-foreground">No preview</span>;
  const isVideo = !material?.thumbnail && (material?.kind === 'video' || material?.kind?.startsWith('video/'));
  return isVideo
    ? <video aria-label={label} src={src} crossOrigin={mediaCrossOrigin(src)} muted preload="metadata"
        className="h-full w-full object-cover" onError={() => setFailedSrc(src)} />
    : <img alt={label} src={src} crossOrigin={mediaCrossOrigin(src)} className="h-full w-full object-cover"
        onError={() => setFailedSrc(src)} />;
}

function Details({ label, value }: { label: string; value: string }) {
  return value ? <div><div className="text-muted-foreground">{label}</div><div className="whitespace-pre-wrap break-words">{value}</div></div> : null;
}

export function ShotPlanCard(props: CardProps) {
  const { config, occurrences = [], occurrenceId, shotName, onAsk, assetResolver } = props;
  const plan = record(props.plan);
  if (!plan) return null;
  const occurrence = occurrences.find((entry) => entry.occurrenceId === occurrenceId);
  const inputs = rows(plan.inputs).map((input) => ({ input, ...inputView(input, props, occurrence) }));
  const takes = rows(plan.takes);
  const steps = rows(plan.steps);
  let priorDone = true;
  const stepStatuses = steps.map((step) => {
    const name = text(step.name);
    const done = takes.some((take) => take.step === name);
    const ready = priorDone
      && inputs.filter(({ input }) => !input.step || input.step === name).every((input) => input.have);
    const status = done ? 'done' : ready ? 'ready' : 'waiting';
    priorDone = priorDone && done;
    return status;
  });
  return (
    <section data-testid="shot-plan-inspector" aria-label="Shot plan" className="mt-3 space-y-3 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Shot plan</h3>
        <ShotPlanStatusChip plan={plan} />
      </div>
      <Details label="Overall note" value={text(plan.intent)} />
      <Details label="Line" value={text(plan.line)} />
      <Details label="On screen" value={words(plan.on_screen)} />
      <Details label="Method" value={words(plan.method)} />
      {steps.length > 0 && <div>
        <h4 className="mb-1 text-muted-foreground">Steps</h4>
        <ol className="space-y-1">
          {steps.map((step, index) => {
            const name = text(step.name);
            const status = stepStatuses[index];
            return <li key={index} className="rounded border p-2" title={text(step.note)}>
              <div className="flex justify-between gap-2"><span>{name}</span><span className="text-muted-foreground">{status}</span></div>
              <p className="text-muted-foreground">{text(step.note)}</p>
            </li>;
          })}
        </ol>
      </div>}
      {inputs.length > 0 && <div>
        <h4 className="mb-1 text-muted-foreground">Inputs</h4>
        <ul className="grid grid-cols-2 gap-2">
          {inputs.map(({ input, kind, label, material }, index) => <li key={index} data-input-kind={kind}
            title={text(input.note)} className={'min-w-0 overflow-hidden rounded border p-1 ' + (kind === 'make' ? 'border-dashed' : '')}>
            <div className="flex aspect-video items-center justify-center overflow-hidden rounded bg-muted/40">
              {kind === 'make' ? <span className="text-muted-foreground">To make</span>
                : <MaterialThumbnail material={material} label={label} resolver={assetResolver} />}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {text(input.use) && <TagChip id={text(input.use)} meta={config?.meta} />}
              <span className="text-[10px] text-muted-foreground">{kind}</span>
            </div>
            <p className="break-all">{label}</p>
          </li>)}
        </ul>
      </div>}
      {plan.version === 2 && occurrenceId && <ReferenceControls
        key={JSON.stringify([occurrenceId, props.parentRevision])} inputs={inputs}
        occurrenceId={occurrenceId} revision={props.parentRevision ?? ''} controls={plan.controls}
        client={props.references} refresh={props.refresh} />}
      {takes.length > 0 && <div>
        <h4 className="mb-1 text-muted-foreground">Takes</h4>
        <ul className="space-y-1">
          {takes.map((take, index) => <li key={index} className="rounded border p-2">
            <p className="break-all">{text(take.generation) || text(take.media) || text(take.clip)}</p>
            <Details label="Step" value={text(take.step)} />
            <Details label="Covers" value={words(take.covers)} />
            <Details label="Note" value={text(take.note)} />
          </li>)}
        </ul>
      </div>}
      <Details label="Check" value={text(plan.check)} />
      <footer className="space-y-2 border-t pt-2">
        <p className="text-muted-foreground">To change this plan, ask the agent</p>
        <button type="button" className="rounded border px-2 py-1 hover:bg-muted disabled:opacity-50"
          disabled={!onAsk || !shotName} onClick={() => onAsk?.('Ask about this shot: ' + shotName)}>Ask about this shot</button>
      </footer>
    </section>
  );
}
