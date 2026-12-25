import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getAdmittedElementSelection, subscribeAdmittedElements } from '../../runtime/admitted-elements';
import { resolveElementInspectionState } from '@/tools/video-editor/clip-types/ClipTypeRegistry.ts';
import { CodePathParamEditor } from '@/tools/video-editor/components/SequenceCreator/CodePathParamEditor.tsx';
import { useVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import type { ClipPanelProps } from './ClipPanelBody.tsx';
import { resolveAstridElementParamDescriptor } from './astrid-element-param-descriptor.ts';

type JsonSchemaPropertyShape = {
  type?: unknown;
  items?: { type?: unknown } | null;
};

/**
 * Property shapes the inspector exposes. CodePathParamEditor renders
 * number/integer, boolean and string controls natively and edits arrays of
 * primitives as JSON, so an array of numbers — a tint such as
 * `color: [r, g, b, a]` — stays editable and must not be hidden. Objects and
 * arrays of objects have no native control, so they stay hidden rather than
 * exposing a raw JSON editor.
 */
function isSupportedParamProperty(property: unknown): boolean {
  if (!property || typeof property !== 'object' || Array.isArray(property)) return false;
  const shape = property as JsonSchemaPropertyShape;
  const type = Array.isArray(shape.type)
    ? shape.type.find((entry) => entry !== 'null')
    : shape.type;
  if (type === 'number' || type === 'integer' || type === 'boolean' || type === 'string') return true;
  if (type !== 'array') return false;
  const itemType = Array.isArray(shape.items?.type)
    ? shape.items.type.find((entry) => entry !== 'null')
    : shape.items?.type;
  return itemType === 'string' || itemType === 'number' || itemType === 'integer';
}

function supportedSchema(schema: object): { schema: object; supportedCount: number } {
  const properties = (schema as { properties?: unknown }).properties;
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
    return { schema, supportedCount: 0 };
  }
  const entries = Object.entries(properties).filter(([, property]) => isSupportedParamProperty(property));
  return {
    schema: { ...schema, properties: Object.fromEntries(entries) },
    supportedCount: entries.length,
  };
}

/** Byte-stable key for plain-JSON params, so basis checks ignore key order. */
function stableParamsKey(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((entry) => stableParamsKey(entry)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableParamsKey(entry)}`).join(',')}}`;
}

type PinnedIdentity = {
  readonly id?: unknown;
  readonly kind?: unknown;
  readonly packId?: unknown;
  readonly revision?: unknown;
};

function pinnedIdentityKey(identity: PinnedIdentity | null | undefined): string {
  if (!identity) return '';
  return [identity.id, identity.kind, identity.packId ?? '', identity.revision]
    .map((part) => String(part ?? ''))
    .join('\0');
}

/**
 * Snapshot of the clip identity and params a staged edit was made against.
 * Accept refuses when the live clip no longer matches this basis.
 */
type EditBasis = {
  readonly clipId: string | null;
  readonly paramsKey: string;
  readonly identityKey: string;
};

/**
 * Host-owned facts about one clip's rendered output copy. The host owns
 * currentness (the saved clip is compared on the host side), so the panel
 * presents these facts and never derives them from the pinned source revision.
 */
export type AstridOutputCopy = {
  /**
   * `current`: the copy matches the saved clip. `stale`: an older copy exists.
   * `unavailable`: no verified copy exists.
   */
  readonly status: 'current' | 'stale' | 'unavailable';
  /** Render quality the copy was produced at; null when no copy exists. */
  readonly quality: string | null;
  /** The attempt that produced the copy; null when no copy exists. */
  readonly provenance: {
    readonly renderIdentity: string;
    readonly taskId: string;
    readonly attemptId: string;
  } | null;
};

/**
 * Output copies by clip id, supplied by the editor host. Without a record for
 * a clip the panel claims nothing about its copy.
 */
export const AstridOutputCopyContext = createContext<Readonly<Record<string, AstridOutputCopy>> | null>(null);

function OutputCopyFacts({ copy }: { copy: AstridOutputCopy }) {
  return (
    <div className="space-y-1" data-testid="astrid-output-copy">
      <p className="text-xs text-muted-foreground" data-testid="astrid-output-copy-status">
        {`Output copy ${copy.status}`}
      </p>
      {copy.quality === null ? null : (
        <p className="text-xs text-muted-foreground" data-testid="astrid-output-copy-quality">
          {`Render quality ${copy.quality}`}
        </p>
      )}
      {copy.provenance === null ? null : (
        <p className="text-xs text-muted-foreground" data-testid="astrid-output-copy-provenance">
          {`Rendered by ${copy.provenance.renderIdentity} (task ${copy.provenance.taskId}, attempt ${copy.provenance.attemptId})`}
        </p>
      )}
    </div>
  );
}

/** Editable host-provided parameters for the exact pinned Astrid element revision. */
export function AstridElementParams({
  clip,
  readOnly,
  registry,
  onChange,
}: Pick<ClipPanelProps, 'clip' | 'readOnly' | 'registry' | 'onChange'>) {
  useSyncExternalStore(subscribeAdmittedElements, getAdmittedElementSelection, getAdmittedElementSelection);
  const runtime = useVideoEditorRuntime();
  const descriptors = runtime.astridElementHost?.descriptors ?? [];
  const outputCopies = useContext(AstridOutputCopyContext);

  // Staged edits: typing updates only this draft. Nothing reaches the
  // parameter commit path until Accept, and Cancel discards the draft, so
  // inspecting or abandoning an edit never invokes a producer or a commit.
  const [draft, setDraft] = useState<Record<string, unknown>>(() => ({ ...(clip?.params ?? {}) }));
  // Set when Accept was refused against an outdated basis, so the rebased
  // draft is not replaced silently; cleared by the next edit, Accept or Cancel.
  const [refused, setRefused] = useState(false);
  // Bumped whenever the draft is reset from the clip, so the editor's own
  // field state (number and JSON inputs) remounts showing the reset values.
  const [draftEpoch, setDraftEpoch] = useState(0);
  const basisRef = useRef<EditBasis>({
    clipId: clip?.id ?? null,
    paramsKey: stableParamsKey(clip?.params ?? {}),
    identityKey: pinnedIdentityKey(clip?.elementRef),
  });
  const clipRef = useRef(clip);
  clipRef.current = clip;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const clipId = clip?.id;
  const clipParamsKey = stableParamsKey(clip?.params ?? {});
  const clipIdentityKey = pinnedIdentityKey(clip?.elementRef);
  // The panel follows the clip whenever its identity or saved params move, so
  // an external change (undo, another editor) is shown instead of a stale
  // draft that would refuse the next Accept. A draft the user is still staging
  // is never replaced underneath them: it stays, and Accept refuses against
  // the moved basis.
  useEffect(() => {
    const current = clipRef.current;
    const basis = basisRef.current;
    // The draft is unmodified when the user has typed nothing since the basis
    // was taken. Do not compare the clip id here: the panel mounts before a
    // clip is selected, so the basis starts empty and must heal onto the first
    // clip the built-in panel shows (otherwise Accept refuses its own draft).
    const draftIsUnmodified = stableParamsKey(draftRef.current) === basis.paramsKey;
    if (!draftIsUnmodified) return;
    basisRef.current = {
      clipId: current?.id ?? null,
      paramsKey: stableParamsKey(current?.params ?? {}),
      identityKey: pinnedIdentityKey(current?.elementRef),
    };
    setDraft({ ...(current?.params ?? {}) });
    setRefused(false);
    setDraftEpoch((epoch) => epoch + 1);
  }, [clipId, clipParamsKey, clipIdentityKey]);

  if (!clip) return null;

  const hasOutputCopy = outputCopies !== null && Object.prototype.hasOwnProperty.call(outputCopies, clip.id);
  const outputCopy = hasOutputCopy ? outputCopies[clip.id] : undefined;

  const reference = clip.elementRef;
  const inspection = resolveElementInspectionState(reference ?? null, descriptors);
  // A managed file (or any clip without an elementRef) has no producer, so
  // it exposes no fictitious controls.
  if (inspection === 'source-only') return null;

  if (inspection === 'stale' || inspection === 'unavailable') {
    const pinned = reference!;
    const containerClassName = 'mt-3 space-y-2 rounded-xl border border-border bg-card/70 p-3';
    if (inspection === 'stale') {
      const available = descriptors.find((candidate) => (
        candidate.id === pinned.id
        && candidate.kind === pinned.kind
        && candidate.packId === pinned.packId
      ));
      return (
        <section className={containerClassName} data-testid="astrid-element-stale-params">
          <div>
            <h3 className="text-sm font-medium text-foreground">{`${pinned.id} parameters`}</h3>
            <p className="text-xs text-muted-foreground" data-testid="astrid-element-inspection-state">
              Stale source revision: this clip pins a revision the host no longer offers, so its
              parameters cannot be edited or presented as current.
            </p>
            <p className="text-xs text-muted-foreground" data-testid="astrid-element-source-revision">
              {`Source revision ${pinned.revision}`}
            </p>
            {available && (
              <p className="text-xs text-muted-foreground">
                {`Available revision ${available.revision}`}
              </p>
            )}
            {outputCopy && <OutputCopyFacts copy={outputCopy} />}
          </div>
        </section>
      );
    }
    return (
      <section className={containerClassName} data-testid="astrid-element-unavailable-params">
        <div>
          <h3 className="text-sm font-medium text-foreground">{`${pinned.id} parameters`}</h3>
          <p className="text-xs text-muted-foreground" data-testid="astrid-element-inspection-state">
            {`Unavailable producer: no host descriptor for ${pinned.packId ?? pinned.id} (${pinned.id}) is installed, so the saved source can be inspected but not edited or re-rendered here.`}
          </p>
          <p className="text-xs text-muted-foreground" data-testid="astrid-element-source-revision">
            {`Source revision ${pinned.revision}`}
          </p>
          {outputCopy && <OutputCopyFacts copy={outputCopy} />}
        </div>
      </section>
    );
  }

  const descriptor = resolveAstridElementParamDescriptor(
    clip,
    descriptors,
    readOnly,
    runtime.timelineEditability,
  );
  if (!descriptor) return null;

  const resetDraftToCurrent = () => {
    const currentParams = { ...(clip.params ?? {}) };
    basisRef.current = {
      clipId: clip.id,
      paramsKey: stableParamsKey(currentParams),
      identityKey: pinnedIdentityKey(clip.elementRef),
    };
    setDraft(currentParams);
    setDraftEpoch((epoch) => epoch + 1);
  };

  const acceptDraft = () => {
    if (readOnly) return;
    const currentDescriptor = resolveAstridElementParamDescriptor(
      clip,
      runtime.astridElementHost?.descriptors ?? [],
      readOnly,
      runtime.timelineEditability,
    );
    const basis = basisRef.current;
    // Refuse an outdated basis: the pinned identity, the clip, or the params
    // the draft was staged against have moved on since it was opened.
    if (!currentDescriptor
      || basis.clipId !== clip.id
      || pinnedIdentityKey(currentDescriptor) !== basis.identityKey
      || stableParamsKey(clip.params ?? {}) !== basis.paramsKey) {
      resetDraftToCurrent();
      setRefused(true);
      return;
    }
    setRefused(false);
    const nextParams = { ...(clip.params ?? {}), ...draft };
    basisRef.current = {
      clipId: clip.id,
      paramsKey: stableParamsKey(nextParams),
      identityKey: pinnedIdentityKey(currentDescriptor),
    };
    setDraft({ ...nextParams });
    onChange({ params: nextParams });
  };

  const cancelDraft = () => {
    resetDraftToCurrent();
    setRefused(false);
  };

  const schemaTitle = (descriptor.schema as { title?: unknown }).title;
  const label = typeof schemaTitle === 'string' && schemaTitle.length > 0
    ? schemaTitle
    : descriptor.id;
  const filtered = supportedSchema(descriptor.schema);

  return (
    <section
      className="mt-3 space-y-2 rounded-xl border border-border bg-card/70 p-3"
      data-testid="astrid-element-params"
    >
      <div>
        <h3 className="text-sm font-medium text-foreground">{label} parameters</h3>
        <p className="text-xs text-muted-foreground">Staged edits save with this pinned element revision on Accept.</p>
        <p className="text-xs text-muted-foreground" data-testid="astrid-element-source-revision">
          {`Source revision ${descriptor.revision}`}
        </p>
        {outputCopy && <OutputCopyFacts copy={outputCopy} />}
      </div>
      {filtered.supportedCount > 0 ? (
        <>
          <CodePathParamEditor
            key={draftEpoch}
            schemaJson={filtered.schema}
            values={draft}
            allowedAssetKeys={Object.keys(registry)}
            onChange={(nextParams) => {
              setRefused(false);
              setDraft(nextParams);
            }}
          />
          {refused ? (
            <p role="status" data-testid="astrid-element-refused" className="text-xs text-muted-foreground">
              The graphic changed; your edit was not applied.
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="astrid-element-accept"
              onClick={acceptDraft}
              className="rounded-md border border-border bg-primary px-2 py-1 text-xs font-medium text-primary-foreground"
            >
              Accept
            </button>
            <button
              type="button"
              data-testid="astrid-element-cancel"
              onClick={cancelDraft}
              className="rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground"
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          This element revision has no editable controls the inspector supports.
        </p>
      )}
    </section>
  );
}

export type { AstridElementParamDescriptor } from './astrid-element-param-descriptor.ts';
