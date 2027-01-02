/**
 * The managed objects behind embedded `haus.astrid.liveScene` clips.
 *
 * A live-scene clip carries its immutable package JSON (`packageBody`) and its HTML entry (`html`) inline, but the
 * Runtime renders only from two managed project objects holding those exact bytes (`_freeze_prepared_scene_objects`).
 * An archive therefore carries them inline in `timeline.json` (older archives, and new ones too) and may also list
 * them in `manifest.media`. This module derives both objects from the inline envelope under the same contract the
 * Runtime enforces, so a scene accepted here is one the Runtime admits once both objects are managed in the project.
 *
 * Only the clips a render can reach are read: the authored parent clips and the internal-timeline clips of the shots
 * the parent places. Opaque extension data, stale `base_*` baselines and unplaced shots are never searched.
 */

import { parseJsonKeepingIntegers, type KindedJson } from './strict-json-kinds.ts';

export const LIVE_SCENE_CLIP_TYPE = 'haus.astrid.liveScene';
export const LIVE_SCENE_PACKAGE_MEDIA_TYPE = 'application/json';
export const LIVE_SCENE_PACKAGE_FILENAME = 'scene.package.json';
export const LIVE_SCENE_ENTRY_MEDIA_TYPE = 'text/html';
/** Runtime refuses to read any scene object above this size. */
export const LIVE_SCENE_MAX_OBJECT_BYTES = 64 * 1024 * 1024;
/** The key under which a restructured timeline bundle nests its authoring structure. */
const STRUCTURE_KEY = 'structure_base';

const SHA256_DIGEST = /^sha256:[0-9a-f]{64}$/;
// Python's `\w` (what Runtime applies to the entry name) is any Unicode letter or number, or the underscore.
const ENTRY_NAME = /^[\p{L}\p{N}_./-]+\.html$/u;
// What Python's `str.strip()` removes; an entry that is only this is blank to Runtime.
const BLANK = /^[\t-\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** One verified managed object: exact bytes under their SHA-256 identity (bare lowercase hex). */
export type LiveSceneObject = { digest: string; bytes: Uint8Array; mediaType: string; filename: string; role: 'package' | 'entry' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function invalid(path: string, message: string): Error {
  return new Error(`Invalid embedded live scene at ${path}: ${message}.`);
}

/** A JSON number as Python's `math.isfinite(v) and v > 0` sees it (not a bool; integer or float). */
function positiveNumber(value: KindedJson | undefined): boolean {
  if (typeof value === 'bigint') return value > 0n;
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Validate one inline scene envelope the way Runtime does, on the raw package text; return its package and HTML objects. */
export async function liveSceneObjects(scene: unknown, path = 'app.liveScene'): Promise<[LiveSceneObject, LiveSceneObject]> {
  if (!isRecord(scene)) throw invalid(path, 'missing prepared scene package');
  const { revision, source, packageBody, html } = scene;
  if (typeof revision !== 'string' || !SHA256_DIGEST.test(revision) || !isRecord(source) || typeof source.objectId !== 'string' || !source.objectId
    || typeof source.revision !== 'string' || !SHA256_DIGEST.test(source.revision) || typeof packageBody !== 'string'
    || typeof html !== 'string' || BLANK.test(html)) {
    throw invalid(path, 'missing or invalid scene package envelope');
  }
  if (revision !== source.revision) throw invalid(path, 'scene package/source revision mismatch');
  if (source.objectId !== revision) throw invalid(path, 'source.objectId must be the package revision');
  if (LONE_SURROGATE.test(packageBody) || LONE_SURROGATE.test(html)) throw invalid(path, 'scene package contains invalid UTF-8 text');
  const encoder = new TextEncoder();
  const packageBytes = encoder.encode(packageBody);
  const htmlBytes = encoder.encode(html);
  for (const [label, bytes] of [['packageBody', packageBytes], ['html', htmlBytes]] as const) {
    if (bytes.byteLength > LIVE_SCENE_MAX_OBJECT_BYTES) throw invalid(path, `${label} exceeds the ${LIVE_SCENE_MAX_OBJECT_BYTES}-byte managed object limit`);
  }
  const packageDigest = await sha256Hex(packageBytes);
  if (revision !== `sha256:${packageDigest}`) throw invalid(path, 'packageBody does not match its revision digest');

  let body: KindedJson;
  try { body = parseJsonKeepingIntegers(packageBody); } catch { throw invalid(path, 'packageBody is not valid JSON'); }
  if (!isRecord(body)) throw invalid(path, 'packageBody must be an object');
  const { manifest, entry, assets } = body as Record<string, KindedJson | undefined>;
  // `1.0`, `1e0` and `true` are not the integer 1 to Runtime, whatever JSON.parse would make of them.
  if (!isRecord(manifest) || (manifest as Record<string, KindedJson>).formatVersion !== 1n) throw invalid(path, 'unsupported scene format');
  const manifestRecord = manifest as Record<string, KindedJson>;
  const entryName = manifestRecord.entry;
  if (typeof entryName !== 'string' || !ENTRY_NAME.test(entryName) || entryName.split('/').includes('..')) throw invalid(path, 'invalid HTML entry');
  if (!positiveNumber(manifestRecord.duration)) throw invalid(path, 'invalid duration');
  if (!positiveNumber(manifestRecord.authoredFps)) throw invalid(path, 'invalid authoredFps');
  if (!Array.isArray(assets) || assets.length !== 0) throw invalid(path, 'assets must be an empty array');
  if (!isRecord(entry)) throw invalid(path, 'invalid entry metadata');
  const meta = entry as Record<string, KindedJson>;
  if (typeof meta.object_id !== 'string' || !meta.object_id || typeof meta.digest !== 'string' || !SHA256_DIGEST.test(meta.digest)
    || typeof meta.media_type !== 'string' || !meta.media_type || typeof meta.size !== 'bigint' || meta.size < 0n
    || (meta.filename !== undefined && meta.filename !== null && (typeof meta.filename !== 'string' || !meta.filename))) {
    throw invalid(path, 'invalid entry metadata');
  }
  const htmlDigest = await sha256Hex(htmlBytes);
  if (meta.digest !== `sha256:${htmlDigest}`) throw invalid(path, 'entry digest does not match the HTML');
  if (meta.size !== BigInt(htmlBytes.byteLength)) throw invalid(path, 'entry size does not match the HTML');
  if (meta.object_id !== meta.digest) throw invalid(path, 'entry.object_id must equal entry.digest');
  if (meta.media_type !== LIVE_SCENE_ENTRY_MEDIA_TYPE) throw invalid(path, `entry.media_type must be ${LIVE_SCENE_ENTRY_MEDIA_TYPE}`);
  if (meta.size < 1n) throw invalid(path, 'entry.size must be positive');
  return [
    { digest: packageDigest, bytes: packageBytes, mediaType: LIVE_SCENE_PACKAGE_MEDIA_TYPE, filename: LIVE_SCENE_PACKAGE_FILENAME, role: 'package' },
    { digest: htmlDigest, bytes: htmlBytes, mediaType: LIVE_SCENE_ENTRY_MEDIA_TYPE, filename: typeof meta.filename === 'string' ? meta.filename : entryName, role: 'entry' },
  ];
}

/** The parent's canonical clip list, as Runtime's `parent_clips`/`agreed_clips` reads it: `clips` and `config.clips` must agree. */
function parentClips(composition: unknown, path: string): unknown[] {
  if (!isRecord(composition)) return [];
  const clips = Array.isArray(composition.clips) ? composition.clips : [];
  const configured = isRecord(composition.config) && Array.isArray(composition.config.clips) ? composition.config.clips : [];
  if (clips.length && configured.length && JSON.stringify(clips) !== JSON.stringify(configured)) throw new Error(`${path}: clips and config.clips disagree.`);
  return clips.length ? clips : configured;
}

/**
 * A placed child's clip list, as Runtime's occurrence expansion reads it (`body.get("clips", body.get("local_clips", []))`):
 * `clips` when that key is present, else `local_clips`. A child's `config.clips` is never read, so it neither adds a
 * scene nor must agree with anything.
 */
function childClips(body: unknown): unknown[] {
  if (!isRecord(body)) return [];
  const clips = 'clips' in body ? body.clips : body.local_clips;
  return Array.isArray(clips) ? clips : [];
}

/** The clip type as Runtime's `add` reads it for every clip: `clipType` when that key is present, else `clip_type`. */
function clipTypeOf(clip: Record<string, unknown>): unknown {
  return 'clipType' in clip ? clip.clipType : clip.clip_type;
}

async function collect(sources: Array<[string, unknown[]]>): Promise<Map<string, LiveSceneObject>> {
  const found = new Map<string, LiveSceneObject>();
  for (const [path, clips] of sources) {
    for (const [index, clip] of clips.entries()) {
      if (!isRecord(clip) || clipTypeOf(clip) !== LIVE_SCENE_CLIP_TYPE) continue;
      const scenePath = `${path}[${index}].app.liveScene`;
      const scene = isRecord(clip.app) ? clip.app.liveScene : undefined;
      for (const item of await liveSceneObjects(scene, scenePath)) {
        const previous = found.get(item.digest);
        if (!previous) { found.set(item.digest, item); continue; }
        const differing = (['role', 'mediaType', 'filename'] as const).filter((name) => previous[name] !== item[name]);
        if (differing.length) throw invalid(scenePath, `object sha256:${item.digest} is claimed with contradictory ${differing.join('/')}`);
      }
    }
  }
  return found;
}

/**
 * Every managed object the reachable live-scene clips of an archive timeline need, keyed by bare digest: the authored
 * parent clips and the internal-timeline clips of the shots the parent places. A live-scene clip whose inline envelope
 * is missing, malformed or tampered is never skipped: it throws, and so does one digest claimed in two roles. Clips
 * repeating one scene share its objects.
 */
export async function collectLiveSceneObjects(timeline: unknown): Promise<Map<string, LiveSceneObject>> {
  const root = isRecord(timeline) ? (isRecord(timeline[STRUCTURE_KEY]) ? timeline[STRUCTURE_KEY] : timeline) : undefined;
  if (!root) return new Map();
  const shots = isRecord(root.shots) ? root.shots : {};
  const placements = Array.isArray(root.placements) ? root.placements : [];
  const sources: Array<[string, unknown[]]> = [['parent.clips', parentClips(root.parent, 'parent')]];
  for (const shotId of new Set(placements.filter(isRecord).map((row) => String(row.shot_id)))) {
    const shot = shots[shotId];
    const internal = isRecord(shot) ? shot.internal_timeline : undefined;
    if (isRecord(internal)) sources.push([`shots[${shotId}].internal_timeline.clips`, childClips(internal)]);
  }
  return collect(sources);
}

/** The same set, read back from a compiled publication (its parent composition and child internal-timeline revisions). */
export async function collectPublicationSceneObjects(publication: unknown): Promise<Map<string, LiveSceneObject>> {
  if (!isRecord(publication)) return new Map();
  const sources: Array<[string, unknown[]]> = [['publication.parent_composition.clips', parentClips(publication.parent_composition, 'publication.parent_composition')]];
  for (const revision of Array.isArray(publication.internal_timeline_revisions) ? publication.internal_timeline_revisions : []) {
    if (!isRecord(revision)) continue;
    const label = `publication.internal_timeline_revisions[${String(revision.revision_id)}].payload`;
    sources.push([`${label}.clips`, childClips(revision.payload)]);
  }
  return collect(sources);
}

/** True when both sets hold the same objects (identity, role, type and name); bytes follow from the digest. */
export function sameLiveSceneObjects(a: ReadonlyMap<string, LiveSceneObject>, b: ReadonlyMap<string, LiveSceneObject>): boolean {
  if (a.size !== b.size) return false;
  for (const [digest, left] of a) {
    const right = b.get(digest);
    if (!right || left.role !== right.role || left.mediaType !== right.mediaType || left.filename !== right.filename) return false;
  }
  return true;
}
