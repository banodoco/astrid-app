/**
 * The managed objects behind embedded `haus.astrid.liveScene` clips.
 *
 * A live-scene clip carries its immutable package JSON (`packageBody`) and its HTML entry (`html`) inline, but the
 * Runtime renders only from two managed project objects holding those exact bytes (`_freeze_prepared_scene_objects`).
 * An archive therefore carries them inline in `timeline.json` (older archives, and new ones too) and may also list
 * them in `manifest.media`. This module derives both objects from the inline envelope under the same contract the
 * Runtime enforces, so a scene accepted here is one the Runtime admits once both objects are managed in the project.
 */

export const LIVE_SCENE_CLIP_TYPE = 'haus.astrid.liveScene';
export const LIVE_SCENE_PACKAGE_MEDIA_TYPE = 'application/json';
export const LIVE_SCENE_PACKAGE_FILENAME = 'scene.package.json';
export const LIVE_SCENE_ENTRY_MEDIA_TYPE = 'text/html';

const SHA256_DIGEST = /^sha256:[0-9a-f]{64}$/;
const ENTRY_NAME = /^[\w./-]+\.html$/;

/** One verified managed object: exact bytes under their SHA-256 identity (bare lowercase hex). */
export type LiveSceneObject = { digest: string; bytes: Uint8Array; mediaType: string; filename: string };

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

function positiveNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Validate one inline scene envelope; return its package and HTML objects. */
export async function liveSceneObjects(scene: unknown, path = 'app.liveScene'): Promise<[LiveSceneObject, LiveSceneObject]> {
  if (!isRecord(scene)) throw invalid(path, 'missing prepared scene package');
  const { revision, source, packageBody, html } = scene;
  if (typeof revision !== 'string' || !SHA256_DIGEST.test(revision) || !isRecord(source) || typeof packageBody !== 'string'
    || typeof html !== 'string' || !html.trim()) {
    throw invalid(path, 'missing or invalid scene package envelope');
  }
  if (source.objectId !== revision || source.revision !== revision) throw invalid(path, 'source.objectId and source.revision must be the package revision');
  const encoder = new TextEncoder();
  const packageBytes = encoder.encode(packageBody);
  const htmlBytes = encoder.encode(html);
  const packageDigest = await sha256Hex(packageBytes);
  if (revision !== `sha256:${packageDigest}`) throw invalid(path, 'packageBody does not match its revision digest');

  let body: unknown;
  try { body = JSON.parse(packageBody); } catch { throw invalid(path, 'packageBody is not valid JSON'); }
  if (!isRecord(body)) throw invalid(path, 'packageBody must be an object');
  const { manifest, entry } = body;
  if (!isRecord(manifest) || manifest.formatVersion !== 1) throw invalid(path, 'unsupported scene format');
  const entryName = manifest.entry;
  if (typeof entryName !== 'string' || !ENTRY_NAME.test(entryName) || entryName.split('/').includes('..')) throw invalid(path, 'invalid HTML entry');
  if (!positiveNumber(manifest.duration) || !positiveNumber(manifest.authoredFps)) throw invalid(path, 'invalid duration or authoredFps');
  if (!Array.isArray(body.assets) || body.assets.length !== 0) throw invalid(path, 'assets must be an empty array');
  if (!isRecord(entry) || typeof entry.object_id !== 'string' || !entry.object_id || typeof entry.digest !== 'string' || !SHA256_DIGEST.test(entry.digest)
    || typeof entry.media_type !== 'string' || !entry.media_type || typeof entry.size !== 'number' || !Number.isSafeInteger(entry.size) || entry.size < 0
    || (entry.filename !== undefined && entry.filename !== null && (typeof entry.filename !== 'string' || !entry.filename))) {
    throw invalid(path, 'invalid entry metadata');
  }
  const htmlDigest = await sha256Hex(htmlBytes);
  if (entry.digest !== `sha256:${htmlDigest}`) throw invalid(path, 'entry digest does not match the HTML');
  if (entry.object_id !== entry.digest) throw invalid(path, 'entry.object_id must equal entry.digest');
  if (entry.media_type !== LIVE_SCENE_ENTRY_MEDIA_TYPE) throw invalid(path, `entry.media_type must be ${LIVE_SCENE_ENTRY_MEDIA_TYPE}`);
  if (entry.size !== htmlBytes.byteLength || entry.size < 1) throw invalid(path, 'entry size does not match the HTML');
  return [
    { digest: packageDigest, bytes: packageBytes, mediaType: LIVE_SCENE_PACKAGE_MEDIA_TYPE, filename: LIVE_SCENE_PACKAGE_FILENAME },
    { digest: htmlDigest, bytes: htmlBytes, mediaType: LIVE_SCENE_ENTRY_MEDIA_TYPE, filename: typeof entry.filename === 'string' ? entry.filename : entryName },
  ];
}

/**
 * Every managed object the live-scene clips anywhere in `timeline` need, keyed by bare digest. A live-scene clip whose
 * inline envelope is missing, malformed or tampered is never skipped: it throws. Clips repeating one scene share objects.
 */
export async function collectLiveSceneObjects(timeline: unknown): Promise<Map<string, LiveSceneObject>> {
  const found = new Map<string, LiveSceneObject>();
  const scenes: Array<{ scene: unknown; path: string }> = [];
  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) { value.forEach((child, index) => walk(child, `${path}[${index}]`)); return; }
    if (!isRecord(value)) return;
    if (value.clipType === LIVE_SCENE_CLIP_TYPE) {
      scenes.push({ scene: isRecord(value.app) ? value.app.liveScene : undefined, path: `${path}.app.liveScene` });
    }
    for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
  };
  walk(timeline, '$');
  for (const { scene, path } of scenes) {
    for (const object of await liveSceneObjects(scene, path)) if (!found.has(object.digest)) found.set(object.digest, object);
  }
  return found;
}
