/**
 * Live-scene representation on a clip: a legacy inline envelope, or a
 * reference plus declared authored parameters or hashes.
 *
 * Readers accept both. A ref-only scene never carries the authored bytes: the
 * scene source is the project object named by `source`, and `parameters` /
 * `hashes` only declare what was authored against it. Legacy inline scenes
 * (`packageBody` / `html` on the clip) stay readable and editable unchanged.
 */

/** Largest serialized `app.liveScene` a ref-only clip may carry (newly authored content). */
export const LIVE_SCENE_REF_CLIP_BYTE_CAP = 4096;

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const OBJECT_ID = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 160;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export type LiveSceneRef = {
  readonly objectId: string;
  readonly revision: string;
  readonly parameters?: Readonly<Record<string, unknown>>;
  readonly hashes?: Readonly<Record<string, string>>;
};

export type ClassifiedLiveScene =
  | { readonly kind: 'inline' }
  | { readonly kind: 'ref-only'; readonly ref: LiveSceneRef }
  | { readonly kind: 'refused'; readonly reason: string };

/** Inline means the clip itself carries the authored package or entry bytes. */
export function isInlineLiveScene(liveScene: Record<string, unknown>): boolean {
  return typeof liveScene.packageBody === 'string' || typeof liveScene.html === 'string';
}

/**
 * Classify `app.liveScene`. A scene is ref-only when it has no inline bytes and
 * names its object. A malformed reference is refused with a reason; it is
 * never read as an empty scene.
 */
export function classifyLiveScene(liveScene: unknown): ClassifiedLiveScene {
  if (!isRecord(liveScene)) return { kind: 'refused', reason: 'Live scene must be an object' };
  if (isInlineLiveScene(liveScene)) return { kind: 'inline' };
  const source = liveScene.source;
  if (!isRecord(source) || !OBJECT_ID(source.objectId) || typeof source.revision !== 'string' || !DIGEST.test(source.revision)) {
    return { kind: 'refused', reason: 'Ref-only live scene needs source.objectId and a sha256 source.revision' };
  }
  if (liveScene.revision !== undefined && liveScene.revision !== source.revision) {
    return { kind: 'refused', reason: 'Ref-only live scene revision does not match its source revision' };
  }
  const { parameters, hashes } = liveScene;
  if (parameters !== undefined && !isRecord(parameters)) {
    return { kind: 'refused', reason: 'Ref-only live scene parameters must be an object' };
  }
  if (hashes !== undefined && (!isRecord(hashes) || Object.values(hashes).some((hash) => typeof hash !== 'string' || !DIGEST.test(hash)))) {
    return { kind: 'refused', reason: 'Ref-only live scene hashes must be sha256 digests' };
  }
  const bytes = new TextEncoder().encode(JSON.stringify(liveScene)).byteLength;
  if (bytes > LIVE_SCENE_REF_CLIP_BYTE_CAP) {
    return { kind: 'refused', reason: `Ref-only live scene is ${bytes} bytes; a clip carries at most ${LIVE_SCENE_REF_CLIP_BYTE_CAP}` };
  }
  return {
    kind: 'ref-only',
    ref: {
      objectId: source.objectId,
      revision: source.revision,
      ...(parameters ? { parameters: parameters as Record<string, unknown> } : {}),
      ...(hashes ? { hashes: hashes as Record<string, string> } : {}),
    },
  };
}

/**
 * Admission of newly authored `app.liveScene` content in a patch. Legacy inline
 * scenes are exempt, so they stay editable, movable and deletable; anything
 * that does not carry its bytes must be a well-formed small reference.
 * Returns the refusal reason, or undefined when the content is admitted.
 */
export function refuseNewLiveSceneContent(liveScene: unknown): string | undefined {
  if (!isRecord(liveScene)) return 'Live scene must be an object';
  if (isInlineLiveScene(liveScene)) return undefined;
  if (liveScene.source === undefined) {
    const bytes = new TextEncoder().encode(JSON.stringify(liveScene)).byteLength;
    return bytes > LIVE_SCENE_REF_CLIP_BYTE_CAP
      ? `Live scene is ${bytes} bytes; a clip carries at most ${LIVE_SCENE_REF_CLIP_BYTE_CAP} unless it is a legacy inline scene`
      : undefined;
  }
  const classified = classifyLiveScene(liveScene);
  return classified.kind === 'refused' ? classified.reason : undefined;
}
