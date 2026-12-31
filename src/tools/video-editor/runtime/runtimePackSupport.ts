import { useSyncExternalStore } from 'react';
import type { AstridExtension } from '@astrid/editor-sdk';

/** The one calm line a pack surface shows while the connected Runtime has no packs yet. */
export const PACKS_NEED_NEWER_ASTRID = 'Packs need a newer Astrid. Update to use them.';

// Set by useRuntimePackExtensions: true once the Runtime answers its inventory route with 404 (it predates packs).
let unsupported = false;
const listeners = new Set<() => void>();

export function setRuntimePacksUnsupported(value: boolean): void {
  if (unsupported === value) return;
  unsupported = value;
  for (const listener of listeners) listener();
}

export function usePacksUnsupported(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => unsupported,
    () => false,
  );
}

// Set by useRuntimePackExtensions from each inventory answer: the enabled packs the Runtime has installed.
// `null` means the inventory is not known (not fetched yet, or a Runtime that predates packs).
let installedPackIds: ReadonlySet<string> | null = null;
const installedListeners = new Set<() => void>();

/** Publishes the installed pack IDs. Unchanged content keeps the same snapshot, so subscribers do not re-render. */
export function setInstalledPackIds(ids: Iterable<string> | null): void {
  const next = ids === null ? null : new Set(ids);
  if (next === null || installedPackIds === null
    ? next === installedPackIds
    : next.size === installedPackIds.size && [...next].every((id) => installedPackIds!.has(id))) return;
  installedPackIds = next;
  for (const listener of installedListeners) listener();
}

export function useInstalledPackIds(): ReadonlySet<string> | null {
  return useSyncExternalStore(
    (listener) => {
      installedListeners.add(listener);
      return () => { installedListeners.delete(listener); };
    },
    () => installedPackIds,
    () => null,
  );
}

/** The addon pack a bundled extension needs, when the Runtime's inventory is known and does not list it. */
export function missingBundledPack(
  extension: AstridExtension,
  addonPacks: ReadonlyMap<string, string>,
  installed: ReadonlySet<string> | null,
): string | undefined {
  const packId = addonPacks.get(extension.manifest.id as string);
  return packId !== undefined && installed !== null && !installed.has(packId) ? packId : undefined;
}

/**
 * Keeps a bundled addon-pack extension only while its pack is installed. Dropping it from the list is the
 * deselection: the lifecycle host disposes its handler, panel and commands, and re-adding it restores them once.
 */
export function admitByInstalledPacks(
  extensions: readonly AstridExtension[],
  addonPacks: ReadonlyMap<string, string>,
  installed: ReadonlySet<string> | null,
): AstridExtension[] {
  return extensions.filter((extension) => missingBundledPack(extension, addonPacks, installed) === undefined);
}

const PACK_LABELS: Readonly<Record<string, string>> = { threejs_worlds: 'Three.js Worlds' };

/** The line a bundled row shows while its pack is not installed. */
export function missingPackHint(packId: string): string {
  return `Inactive — ${PACK_LABELS[packId] ?? packId} is not installed. Restore it in Settings.`;
}
