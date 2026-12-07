import { isTimelineStatus, type TimelineStatus } from '@/tools/video-editor/types/index.ts';

export type TimelineStatusRecord = Readonly<{
  id: TimelineStatus;
  label: string;
  colour: string;
  renders: boolean;
  description: string;
}>;

// Match the Agent's status_vocabulary built-in records.
const builtins: readonly TimelineStatusRecord[] = [
  { id: 'output', label: 'Output', colour: '#22c55e', renders: true, description: 'Material included in the export.' },
  { id: 'reference', label: 'Reference', colour: '#64748b', renders: false, description: 'Source kept for reference.' },
  { id: 'previs', label: 'Previs', colour: '#a78bfa', renders: false, description: 'A preview of the planned shot.' },
  { id: 'guide', label: 'Guide', colour: '#38bdf8', renders: false, description: 'Material that guides the shot.' },
  { id: 'draft', label: 'Draft', colour: '#f59e0b', renders: false, description: 'A working take awaiting approval.' },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Build a project-local registry from the canonical timeline document's meta.
 * Project declarations live only at meta.astrid.statuses. Like the Agent,
 * reject malformed records and duplicate IDs rather than overriding built-ins.
 */
export function buildTimelineStatusRegistry(meta?: unknown): ReadonlyMap<TimelineStatus, TimelineStatusRecord> {
  const registry = new Map<TimelineStatus, TimelineStatusRecord>(
    builtins.map(entry => [entry.id, Object.freeze({ ...entry })] as const),
  );
  if (meta === undefined) return registry;
  if (!isRecord(meta)) throw new Error('meta must be an object');
  const namespace = 'astrid' in meta ? meta.astrid : {};
  if (!isRecord(namespace)) throw new Error('meta.astrid must be an object');
  if (!('statuses' in namespace)) return registry;
  const rows = namespace.statuses;
  if (!Array.isArray(rows)) throw new Error('meta.astrid.statuses must be a list of records');

  rows.forEach((value: unknown, index: number) => {
    const path = `meta.astrid.statuses[${index}]`;
    if (!isRecord(value)) throw new Error(`${path} must be a record`);
    const { id, label, colour, renders, description } = value;
    if (!isTimelineStatus(id) || !id.startsWith('x-')) {
      throw new Error(`${path}.id must match ^x-[a-z0-9][a-z0-9-]*$`);
    }
    if (registry.has(id)) throw new Error(`${path}: duplicate vocabulary id ${id}`);
    if (typeof label !== 'string' || !label.trim()) throw new Error(`${path}.label must be a non-empty string`);
    if (typeof colour !== 'string' || !colour.trim()) throw new Error(`${path}.colour must be a non-empty string`);
    if (typeof renders !== 'boolean') throw new Error(`${path}.renders must be true or false`);
    if (typeof description !== 'string') throw new Error(`${path}.description must be a string`);
    registry.set(id, Object.freeze({ id, label, colour, renders, description }));
  });
  return registry;
}
