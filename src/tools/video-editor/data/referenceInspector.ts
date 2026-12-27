/** Bound to one project and timeline by the host. The server owns operation, version and pins. */
export type ReferenceComponent = 'image' | 'video' | 'audio' | 'soundtrack';
export type ReferenceTarget = {
  shot_occurrence: string;
  input_id: string;
  component: ReferenceComponent;
  expected_revision: string;
};
export type ReferencePreview = ReferenceTarget & { as_reference?: boolean };
export type ReferenceEdit = ReferenceTarget & { request_id: string } & (
  | { reset: true }
  | { reset?: false; value: number; provider: string; selection_revision: string;
      as_reference?: boolean; replace_provider?: boolean }
);
interface ReferenceMediaLookup {
  resolveMediaKinds?(digests: readonly string[], signal: AbortSignal): Promise<ReadonlyMap<string, string>>;
}
export interface ReferenceTransport extends ReferenceMediaLookup {
  preview(input: ReferencePreview): Promise<unknown>;
  edit(input: ReferenceEdit): Promise<unknown>;
}
export type Provider = { provider: string; digest: string };
export type ReferenceRow = Pick<ReferenceTarget, 'input_id' | 'component'> & { value: number };
export type SavedReferences = { binding: Provider; values: ReferenceRow[] };
export type Offer = {
  choices: Provider[];
  selection: string;
  saved: SavedReferences | null;
  remedy: string;
};
export type Refusal = { kind: 'moved' | 'refused'; message: string };
export type EditOutcome = Refusal | { kind: 'unknown' | 'read-failed' | 'unchanged' }
  | { kind: 'accepted'; publicationId: string; revisionId: string };
export interface ReferenceInspector extends ReferenceMediaLookup {
  preview(input: ReferencePreview): Promise<{ kind: 'preview'; offer: Offer } | Refusal>;
  edit(input: ReferenceEdit): Promise<EditOutcome>;
}
type Row = Record<string, unknown>;
export function object(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
export function strength(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}
export function component(value: unknown): value is ReferenceComponent {
  return value === 'image' || value === 'video' || value === 'audio' || value === 'soundtrack';
}
function matchesOperation(value: Row) {
  return value.operation === 'reference.strength' && value.version === 1;
}

export function readSaved(value: unknown): SavedReferences | null {
  if (!object(value) || !object(value.binding) || !matchesOperation(value.binding)
    || !identifier(value.binding.provider) || !identifier(value.binding.digest)
    || !Array.isArray(value.values) || !value.values.length) return null;
  const values: ReferenceRow[] = [];
  for (const row of value.values) {
    if (!object(row) || !identifier(row.input_id) || !component(row.component)
      || !strength(row.value) || values.some((other) =>
        other.input_id === row.input_id && other.component === row.component)) return null;
    values.push({ input_id: row.input_id, component: row.component, value: row.value });
  }
  return { binding: { provider: value.binding.provider, digest: value.binding.digest }, values };
}

function supports(components: unknown, target: ReferenceComponent) {
  return Array.isArray(components) && (components.length === 0 || components.includes(target));
}

export function readOffer(response: unknown, input: ReferencePreview): Offer | null {
  if (!object(response) || response.ok !== true || !object(response.data)) return null;
  const { query, saved, status, choices, selection_revision, schema, applicability, remedies } = response.data;
  if (!object(query) || !matchesOperation(query) || query.expected_revision !== input.expected_revision
    || query.shot_occurrence !== input.shot_occurrence || query.input_id !== input.input_id
    || query.component !== input.component || !Array.isArray(choices)) return null;
  const state = readSaved(saved);
  // Never authorize changing a provider when we cannot enumerate everything it affects.
  if (saved !== null && !state) return null;
  if (status !== 'choose' && status !== 'ok') {
    const fixes = Array.isArray(remedies) ? remedies.filter(object).map((r) => r.fix).filter(identifier) : [];
    return { choices: [], selection: '', saved: state,
      remedy: fixes.join(' ') || 'Restore the reference provider to edit this input.' };
  }
  if (response.data.contract_version !== 1 || !matchesOperation(response.data)
    || response.data.installed !== true || !object(applicability) || applicability.applicable !== true
    || !supports(applicability.components, input.component) || !identifier(selection_revision)
    || !object(schema) || schema.type !== 'number' || schema.minimum !== 0 || schema.maximum !== 1
    || schema.default !== 1 || Object.keys(schema).length !== 4) return null;
  const eligible: Provider[] = [];
  for (const option of choices) {
    if (!object(option) || option.status !== 'active' || !identifier(option.provider)
      || !identifier(option.digest) || !supports(option.components, input.component)) continue;
    if (eligible.some((prior) => prior.provider === option.provider)) return null;
    eligible.push({ provider: option.provider, digest: option.digest });
  }
  return { choices: eligible, selection: selection_revision, saved: state,
    remedy: eligible.length ? '' : 'No installed provider supports this component.' };
}
