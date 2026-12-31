import type { AstridExtension } from '@astrid/editor-sdk';

/**
 * What the Runtime admitted, not the object the loader happened to build.
 *
 * The lifecycle reconciles a running extension by this identity, so re-reading an unchanged inventory keeps the
 * revision that is already running, and changed executable bytes under an identical manifest replace it exactly once.
 */
export interface AdmittedExtensionIdentity {
  /** The admitted manifest's extension id. */
  readonly extensionId: string;
  /** The sha256 of the compiled bundle the Runtime serves (`artifact.digest`). */
  readonly artifactDigest: string;
  /** The sha256 of the canonical artifact manifest the Runtime admitted (`artifactManifestDigest`). */
  readonly manifestDigest: string;
  /** The Runtime pack-inventory revision the admission was verified against. */
  readonly authorityGeneration: number;
}

/**
 * Identities are held off the extension object: `AstridExtension` is the public SDK shape, and its manifest is frozen.
 * A `WeakMap` keeps the identity beside the object it describes and lets it be collected with it.
 */
const admittedIdentities = new WeakMap<AstridExtension, AdmittedExtensionIdentity>();

/** Record the identity the loader admitted `extension` under. Returns the same extension for call chaining. */
export function admitExtensionIdentity(
  extension: AstridExtension,
  identity: AdmittedExtensionIdentity,
): AstridExtension {
  admittedIdentities.set(extension, Object.freeze({ ...identity }));
  return extension;
}

/**
 * Whether two extensions are the same admitted revision.
 *
 * Two admitted extensions compare by their identity. Host-supplied workspace source carries no admission, so it keeps
 * the manifest object as its identity — the host owns those bytes and a fresh manifest object is a fresh revision.
 */
export function sameAdmittedExtensionIdentity(left: AstridExtension, right: AstridExtension): boolean {
  if (left === right) return true;
  const admitted = admittedIdentities.get(left);
  const incoming = admittedIdentities.get(right);
  if (!admitted || !incoming) return left.manifest === right.manifest;
  return admitted.extensionId === incoming.extensionId
    && admitted.artifactDigest === incoming.artifactDigest
    && admitted.manifestDigest === incoming.manifestDigest
    && admitted.authorityGeneration === incoming.authorityGeneration;
}
