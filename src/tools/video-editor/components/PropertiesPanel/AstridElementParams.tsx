import { useSyncExternalStore } from 'react';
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
 * Mirror of the property branches CodePathParamEditor renders natively
 * (number/integer, boolean, string, array of strings). Every other shape
 * falls back to a raw JSON editor there, so this inspector hides it
 * instead of exposing an unsupported control.
 */
function isSupportedParamProperty(property: unknown): boolean {
  if (!property || typeof property !== 'object' || Array.isArray(property)) return false;
  const shape = property as JsonSchemaPropertyShape;
  const type = Array.isArray(shape.type)
    ? shape.type.find((entry) => entry !== 'null')
    : shape.type;
  if (type === 'number' || type === 'integer' || type === 'boolean' || type === 'string') return true;
  return type === 'array' && shape.items?.type === 'string';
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
  if (!clip) return null;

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

  const params = { ...(clip.params ?? {}) };
  const saveParams = (nextParams: Record<string, unknown>) => {
    if (readOnly) return;
    const currentDescriptor = resolveAstridElementParamDescriptor(
      clip,
      runtime.astridElementHost?.descriptors ?? [],
      readOnly,
      runtime.timelineEditability,
    );
    if (!currentDescriptor
      || currentDescriptor.id !== descriptor.id
      || currentDescriptor.kind !== descriptor.kind
      || currentDescriptor.packId !== descriptor.packId
      || currentDescriptor.revision !== descriptor.revision) return;
    onChange({ params: { ...params, ...nextParams } });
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
        <p className="text-xs text-muted-foreground">Values save with this pinned element revision.</p>
        <p className="text-xs text-muted-foreground" data-testid="astrid-element-source-revision">
          {`Source revision ${descriptor.revision}`}
        </p>
      </div>
      {filtered.supportedCount > 0 ? (
        <CodePathParamEditor
          schemaJson={filtered.schema}
          values={params}
          allowedAssetKeys={Object.keys(registry)}
          onChange={saveParams}
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          This element revision has no editable controls the inspector supports.
        </p>
      )}
    </section>
  );
}

export type { AstridElementParamDescriptor } from './astrid-element-param-descriptor.ts';
