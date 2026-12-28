/**
 * The single list of accepted Runtime schema digests besides the generated current contract.
 * Every consumer (the browser client, the source resolver and the local launcher) imports it from here.
 */
export const LEGACY_RUNTIME_SCHEMA_DIGESTS = Object.freeze([
  // The current public installer pins this pre-Release-16 Runtime contract.
  'sha256:2c6a76e17b4441398ab91e3e9d6283a719fd5b08807447db9dbf2ecc5e1339a2',
  // Public App baseline (release identity absent, interpreted as release 0) remains compatible during migration.
  'sha256:9061d4982c786e04d99e45470b8ea4f3d9c9ff9855c4a2f83d751a93408c205b',
  // Runtime e6e5273d predates unresolved-effect warning support and remains compatible.
  'sha256:9081570c9d68212906426cfb0290c319849ea3dacaea1a0375d9e7e96d8c5ae9',
  // Runtime fa9cd546 is still pinned by the installer and predates this generated client refresh.
  'sha256:3605a9c517d92031d7702307e256223905784e0800bcd09c87005ce21ee53a47',
  // Before app-state: the Runtime without /v1/app-state stays compatible (the editor tour falls back to its local flag).
  'sha256:53bc985a9ab3dba290c3d2a99c7837460f43c9bb0f0ef486d273eec3e2e44ed0',
  // Before the additive starting state: existing service health remains compatible.
  'sha256:d4b3e46ab6481694810561c7aac99e45356a24a04b08545e53a7257663f007c4',
  // Before service health was added: existing Runtime responses remain compatible.
  'sha256:ec06fbc6567fe28065d22626b040cad81bb2e5318623586ae9187c713794f6b9',
  // Runtime int/r1 3b12fface: R1 contract plus additive M operations and fields.
  'sha256:a36913ece941dce500344487aec682ce692411a4922c0382afc380b6caa959e0',
  // Release 16 Runtime 1c90c743 / d4274c6b: the contract before Release 17's additive health loaded_manifest.
  'sha256:b5c178e460975878651bbacd35813e0338dab26599d8c2c964b2a27ca30c3e61',
  // Release 17 Runtime 35a1cda7: accepted during the R17 -> R18 update/rollback handshake.
  'sha256:b34b4e1b7efeab23c7c85508a5b5249a0da496863babe7dd982bacd96b4abd22',
  // Release 19 Runtime e0213fc2 (clip-render request/lookup) stays accepted across the R19 pin move.
  'sha256:86801699731fb0f308b0bf575cfa09a94cec400205c77ef67beb9210cd4bbade',
]);

/** A1's resolver action for a schema mismatch on a source checkout. */
export const SOURCE_SCHEMA_MISMATCH_ACTION = 'update your checkouts';
