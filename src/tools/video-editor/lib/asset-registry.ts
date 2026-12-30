import type {
  AssetRegistry,
  AssetRegistryEntry,
  ResolvedAssetRegistryEntry,
} from '@/tools/video-editor/types/index.ts';

type AssetEntryWithSource = Pick<AssetRegistryEntry, 'file' | 'media_id'> & {
  src?: string;
};

const normalizeReference = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

/** Return the explicit managed-media identity, when one is present. */
export const getAssetMediaId = (entry: AssetEntryWithSource | null | undefined): string | undefined => (
  normalizeReference(entry?.media_id)
);

/** Return the legacy/source file locator, without interpreting it as identity. */
export const getAssetFileLocator = (entry: AssetEntryWithSource | null | undefined): string | undefined => (
  normalizeReference(entry?.file)
);

/**
 * Return the token used to resolve an asset. Managed identity is canonical;
 * the file locator is only a compatibility fallback when no identity exists.
 */
export const getAssetResolutionToken = (entry: AssetEntryWithSource | null | undefined): string | undefined => (
  getAssetMediaId(entry) ?? getAssetFileLocator(entry)
);

/** Return an already-resolved source, falling back to the canonical token. */
export const getAssetResolvedSource = (entry: AssetEntryWithSource | null | undefined): string | undefined => (
  normalizeReference(entry?.src) ?? getAssetResolutionToken(entry)
);

/**
 * Return a source that can be used by the browser before the async managed
 * identity resolver has run. Prepared assets carry their display/content URL
 * in `file`, while `media_id` is intentionally an opaque persistence token
 * such as `sha256:...` and is not itself a browser URL.
 */
export const getAssetImmediateSource = (entry: AssetEntryWithSource | null | undefined): string | undefined => (
  normalizeReference(entry?.src) ?? getAssetFileLocator(entry) ?? getAssetMediaId(entry)
);

/** Reuse preview URLs only for the same canonical asset identity. A managed
 * replacement without a prepared URL must go through the async resolver. */
export const getAssetSourceForLocalEdit = (
  entry: AssetEntryWithSource,
  previous?: AssetEntryWithSource,
): string | undefined => {
  const identity = getAssetResolutionToken(entry);
  const previousSource = normalizeReference(previous?.src);
  if (identity && identity === getAssetResolutionToken(previous)
    && previousSource && previousSource !== getAssetMediaId(previous)) {
    return previousSource;
  }
  const explicitSource = normalizeReference(entry.src);
  if (explicitSource && explicitSource !== getAssetMediaId(entry)) return explicitSource;
  const file = getAssetFileLocator(entry);
  if (!getAssetMediaId(entry)) return file;
  // A newly prepared asset may supply a browser URL. A replaced managed
  // entry's old compatibility file must never override its new identity.
  return !previous && file !== getAssetMediaId(entry) ? file : undefined;
};

/**
 * The pending mark for one clip's asset reference, as a patch to spread onto a
 * resolved clip (`{...clip, ...resolveClipAssetPending(...)}`).
 *
 * A registered asset with a resolution token but no resolved `src` is a load
 * state, not a broken reference: the URL resolver — or the editor's hydration
 * pass — still owes the renderer a playback URL, and the preview holds a quiet
 * surface while it arrives. Everything else stays loud: no asset id, no
 * registry entry, or an entry with nothing to resolve. `assetPending:
 * undefined` always clears an earlier mark, so a clip that has just resolved
 * can never keep a stale one.
 */
export const resolveClipAssetPending = (
  asset: string | undefined,
  resolvedRegistry: Record<string, ResolvedAssetRegistryEntry>,
  registeredAssets: Record<string, AssetRegistryEntry> | undefined,
): { assetPending?: true } => {
  const registered = asset ? registeredAssets?.[asset] : undefined;
  return !resolvedRegistry[asset ?? ''] && registered && getAssetResolutionToken(registered)
    ? { assetPending: true }
    : { assetPending: undefined };
};

/** Return a stable user-facing reference without ever rendering an undefined value. */
export const getAssetDisplayReference = (
  entry: AssetEntryWithSource | null | undefined,
  fallback = 'Unnamed asset',
): string => (
  getAssetFileLocator(entry)
  ?? getAssetMediaId(entry)
  ?? normalizeReference(entry?.src)
  ?? normalizeReference(fallback)
  ?? 'Unnamed asset'
);

/** Build a total map of only entries with an explicit usable reference. */
export const buildAssetReferenceMap = (registry: AssetRegistry): Record<string, string> => (
  Object.fromEntries(
    Object.entries(registry.assets ?? {}).flatMap(([assetKey, entry]) => {
      const reference = getAssetResolutionToken(entry);
      return reference ? [[assetKey, reference] as const] : [];
    }),
  )
);

/** Reject ambiguous managed identities before they can reach a bridge route. */
export const validateAssetRegistryMediaIds = (registry: AssetRegistry): void => {
  const owners = new Map<string, { assetKey: string; entry: AssetEntryWithSource }>();
  for (const assetKey of Object.keys(registry.assets ?? {}).sort()) {
    const entry = registry.assets[assetKey];
    const mediaId = getAssetMediaId(entry);
    if (!mediaId) continue;
    const prior = owners.get(mediaId);
    // A canonical timeline may intentionally retain multiple asset keys for
    // one immutable managed object (for example two clips reusing one video).
    // Only exact record aliases are safe to coalesce; differing metadata or
    // locators still indicate a conflicting identity and fail closed.
    if (prior && JSON.stringify(sortRecord(prior.entry)) !== JSON.stringify(sortRecord(entry))) {
      throw new Error(
        `Asset registry media_id '${mediaId}' is ambiguous between '${prior.assetKey}' and '${assetKey}'`,
      );
    }
    if (!prior) owners.set(mediaId, { assetKey, entry });
  }
};

function sortRecord(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortRecord);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, sortRecord(child)]),
    );
  }
  return value;
}
