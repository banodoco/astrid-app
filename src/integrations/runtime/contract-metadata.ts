/**
 * Compatibility metadata for the one generated Runtime client.
 * Runtime remains the wire/schema authority.
 */

import { CONTRACT_VERSION, PROTOCOL, SCHEMA_DIGEST, COMPONENT_MANIFEST_SHA256, OPERATIONS } from './generated-contract-metadata.ts';
import { LEGACY_RUNTIME_SCHEMA_DIGESTS } from './runtime-update-contract.mjs';

export const RUNTIME_PROTOCOL = PROTOCOL;
/** Only the current generated Runtime contract is accepted. */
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
  // S35-2a0 adds keyed selection clear; Timeline ABI and component manifest are unchanged.
  'sha256:b93a4a4b74a66e5b84d131db4bb019731ada23ff73a1079426e34a1731c8c379',
  // S35-4a0 grant ledger and S35-2c-R2 project-document expected authority; Timeline ABI and component manifest are unchanged.
  'sha256:630310251bd254a1539d0ce9845e3945c346eb212fd3b2f30192f12a935e0f8e',
  // S35-2dR binds the four generation-history reads to the receiving authority; Timeline ABI and component manifest are unchanged.
  'sha256:f77f0d9164c2bad1ea8edf679b8f40fd9c9398a3c2682cb7a4ce690bfc308008',
  // S35-2dS binds app-state GET and PUT to the receiving authority; Timeline ABI and component manifest are unchanged.
  'sha256:e7d1fb698c5ce9bfc3f3e70f831db56474eacad5c928f96650dcf5b7e7f295ac',
  // R18 Stage-2: the merged Runtime (S35 authority plus the Release 18 main-line
  // clip-render and Plan 38 work); Timeline ABI and component manifest are unchanged.
  'sha256:efe30411108eee342fd332885ee12e29420d0fa15a3b5aecd77cc3638184d62f',
  // S35-2b3 binds the Runtime-canonical enumeration and lifecycle-event reads to the
  // frozen document authority; Timeline ABI and component manifest are unchanged.
  'sha256:3b29649468d8f7efb220b45bf43798e0cfe39caa1f6eacd458a20fda3981a5f2',
]);

/** Enable the full-v2 Timeline ABI only for verified Runtime contracts. */
export function supportsFullV2Commit(): boolean {
  return PROTOCOL === 'workspace.v1' && (CONTRACT_VERSION as string) === '0.2.15'
    && COMPONENT_MANIFEST_SHA256 === 'sha256:7b74a8df08c86bbd8168d11272f13abd3e76becc2bcb4cbed799f11dc2f85f34'
    && FULL_V2_SCHEMA_DIGESTS.has(SCHEMA_DIGEST)
    && (OPERATIONS as readonly string[]).includes('commitTimeline')
    && (OPERATIONS as readonly string[]).includes('listTimelineCommits');
}
