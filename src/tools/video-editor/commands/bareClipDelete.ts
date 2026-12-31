import type { CanonicalDocument, CommitRequest } from '@/integrations/runtime/timeline-commit-types.ts';

type Row = Record<string, unknown>;

// Declared references the Agent's clip.delete v1 refuses to reason about (astrid/sdk/timeline/_delete_commands.py).
const RELATIONS = ['on', 'until', 'until_film_end', 'cut', 'formulas', 'sequence', 'sequence_index', 'sequence_fit',
  'sequence_shape_from', 'segment', 'words', 'beats', 'slot', 'replaces', 'standin', 'standin_for', 'intended', 'group', 'duck'];
const DOCUMENT_RELATIONS = ['sequences', 'formulas', 'slots'];
const TRANSITION_KEYS = new Set(['id', 'type', 'duration', 'durationFrames', 'params']);

const object = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const empty = (value: unknown) => value === undefined || value === null || value === ''
  || (Array.isArray(value) && value.length === 0) || (object(value) && Object.keys(value).length === 0);

function identified(rows: unknown, key: string): Row[] | undefined {
  if (!Array.isArray(rows)) return undefined;
  const ids = new Set<string>();
  for (const row of rows) {
    const id = object(row) ? row[key] : undefined;
    if (typeof id !== 'string' || !id || /\/|::/.test(id) || ids.has(id)) return undefined;
    ids.add(id);
  }
  return rows as Row[];
}

/** No declared relation at `owner`, `owner.app` or `owner.app.astrid`; an extension that is not an object is unprovable. */
function unrelated(owner: Row, keys: string[], ownKeys: string[] = []): boolean {
  const { app } = owner;
  if (app !== undefined && app !== null && !object(app)) return false;
  const astrid = app?.astrid;
  if (astrid !== undefined && astrid !== null && !object(astrid)) return false;
  return ownKeys.every((key) => empty(owner[key])) && [app, astrid].every((scope) => !scope || keys.every((key) => empty(scope[key])));
}

/** A child's transition binds neighbours in that child only, when it has the known shape. */
function childTransition(value: unknown): boolean {
  if (empty(value) || typeof value === 'string') return true;
  if (!object(value) || Object.keys(value).some((key) => !TRANSITION_KEYS.has(key))) return false;
  const id = value.id ?? value.type;
  return typeof id === 'string' && id !== '' && (value.params === undefined || object(value.params))
    && [value.durationFrames, value.duration].every((item) => item === undefined || item === null || (typeof item === 'number' && item > 0));
}

const PARENT_CLIP = 'parent/clip:';

/** The parent clips these commands delete by name alone, as `bareClipDeletes` writes them. */
export function bareDeletedClips(commands: CommitRequest['commands'] | undefined): string[] {
  return (commands ?? []).flatMap(({ op, select }) => op === 'clip.delete' && select?.startsWith(PARENT_CLIP)
    ? [select.slice(PARENT_CLIP.length)] : []);
}

/** One stored parent clip, from whichever list this document authors. */
export function parentClipRow(document: CanonicalDocument, id: string): Row | undefined {
  const { config, clips } = document.parent_revision.payload;
  const rows = object(config) && Array.isArray(config.clips) ? config.clips : clips;
  return Array.isArray(rows) ? rows.find((row): row is Row => object(row) && row.id === id) : undefined;
}

/**
 * The semantic removal of these parent clips, or undefined when clip.delete is not proven safe here and the caller
 * must keep the guarded document patch. The commands name the clips and nothing else: the Agent reads the removed
 * rows and every guard at the request's pinned base, so a clip's own size never reaches the request.
 */
export function bareClipDeletes(document: CanonicalDocument, ids: string[]): CommitRequest['commands'] | undefined {
  const parent = document.parent_revision.payload;
  const config = parent.config;
  if (!object(config)) return undefined;
  const clips = identified(config.clips, 'id');
  const occurrences = identified(parent.occurrences ?? [], 'occurrence_id');
  if (!clips || !occurrences || !unrelated(config, DOCUMENT_RELATIONS, ['pinnedShotGroups', ...DOCUMENT_RELATIONS])
    || clips.some((clip) => !empty(clip.transition) || !unrelated(clip, RELATIONS))) return undefined;
  for (const occurrence of occurrences) {
    const shot = document.shot_revisions.find((item) => item.revision_id === occurrence.shot_revision_id
      && item.shot_id === occurrence.shot_id);
    const child = document.internal_timeline_revisions.find((item) => item.revision_id === shot?.internal_timeline_revision_id)?.payload;
    const childClips = child && identified(child.clips, 'id');
    if (!childClips || !unrelated(child, DOCUMENT_RELATIONS, ['pinnedShotGroups', ...DOCUMENT_RELATIONS])
      || childClips.some((clip) => !childTransition(clip.transition) || !unrelated(clip, RELATIONS))) return undefined;
  }
  const byId = new Map(clips.map((clip) => [clip.id, clip]));
  const [first, ...rest] = ids.map((id) => {
    const row = byId.get(id);
    return row && row.clipType !== 'shot' && row.clip_type !== 'shot'
      && (row.clips === undefined || row.clips === null) && (row.children === undefined || row.children === null)
      ? { schema_version: 1 as const, op: 'clip.delete', version: '1' as const, select: `${PARENT_CLIP}${id}`, args: {} } : undefined;
  });
  const commands = [first, ...rest];
  return first && commands.every((command) => command !== undefined) ? commands as CommitRequest['commands'] : undefined;
}
