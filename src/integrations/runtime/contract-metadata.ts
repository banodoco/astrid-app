/**
 * Compatibility metadata for the one generated Runtime client.
 * Runtime remains the wire/schema authority.
 */

import { CONTRACT_VERSION, PROTOCOL, SCHEMA_DIGEST, COMPONENT_MANIFEST_SHA256, OPERATIONS } from './generated-contract-metadata.ts';
import { LEGACY_RUNTIME_SCHEMA_DIGESTS } from './runtime-update-contract.mjs';

export const RUNTIME_PROTOCOL = PROTOCOL;
/** The current generated Runtime contract; compatible older contracts are listed below. */
export const RUNTIME_SCHEMA_DIGEST = SCHEMA_DIGEST;
export const RUNTIME_ACCEPTED_SCHEMA_DIGESTS = [
  RUNTIME_SCHEMA_DIGEST,
  ...LEGACY_RUNTIME_SCHEMA_DIGESTS,
] as const;
export const RUNTIME_COMPONENT_MANIFEST_SHA256 = COMPONENT_MANIFEST_SHA256;
export const RUNTIME_TARGETED_EXECUTION_CAPABILITY = 'execution_binding.targeted.v1' as const;

const FULL_V2_SCHEMA_DIGESTS: ReadonlySet<string> = new Set([
  // The original D39 Runtime contract.
  'sha256:2c6a76e17b4441398ab91e3e9d6283a719fd5b08807447db9dbf2ecc5e1339a2',
  // Release 16 Runtime 1c90c743 adds task status fields and an operation.
  // Its generated timeline commit types and component manifest are unchanged.
  'sha256:b5c178e460975878651bbacd35813e0338dab26599d8c2c964b2a27ca30c3e61',
  // Release 17 Runtime 35a1cda7 adds an optional loaded_manifest to health.
  // Its generated timeline commit types and component manifest are unchanged.
  'sha256:b34b4e1b7efeab23c7c85508a5b5249a0da496863babe7dd982bacd96b4abd22',
  // Release 19 Runtime e0213fc2 adds the clip-render request/lookup operations.
  // Its generated timeline commit types and component manifest are unchanged.
  'sha256:86801699731fb0f308b0bf575cfa09a94cec400205c77ef67beb9210cd4bbade',
  // Release 19 Runtime 1d8f1ed40 adds an optional retention_seconds to the managed-output worker schema.
  // Its generated timeline commit types and component manifest are unchanged.
  'sha256:d21fd2df12ae5dfee1c53095c22f882e51594ed2dc8720aac6b2df55d8c5f520',
]);

/** Enable the full-v2 Timeline ABI only for verified Runtime contracts. */
export function supportsFullV2Commit(): boolean {
  return PROTOCOL === 'workspace.v1' && (CONTRACT_VERSION as string) === '0.2.15'
    && COMPONENT_MANIFEST_SHA256 === 'sha256:7b74a8df08c86bbd8168d11272f13abd3e76becc2bcb4cbed799f11dc2f85f34'
    && FULL_V2_SCHEMA_DIGESTS.has(SCHEMA_DIGEST)
    && (OPERATIONS as readonly string[]).includes('commitTimeline')
    && (OPERATIONS as readonly string[]).includes('listTimelineCommits');
}
