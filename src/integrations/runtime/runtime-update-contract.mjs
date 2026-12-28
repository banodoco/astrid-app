/**
 * Runtime schema acceptance is limited to the generated current contract.
 * The browser and local launcher share an empty set of additional digests.
 */
export const LEGACY_RUNTIME_SCHEMA_DIGESTS = Object.freeze([]);

/** A1's resolver action for a schema mismatch on a source checkout. */
export const SOURCE_SCHEMA_MISMATCH_ACTION = 'update your checkouts';
