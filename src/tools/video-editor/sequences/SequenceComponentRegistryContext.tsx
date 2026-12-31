import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from 'react';
import type { SequenceComponentResource } from '@/tools/video-editor/lib/sequence-component-catalog.ts';
import type { DynamicSequenceComponentEntry } from '@/tools/video-editor/sequences/registry.ts';

// Persisted DB-stored sequence source is retained as migration data and never
// compiled into the editor: admitted pack components mount through
// AstridElementHost, and provider-scoped clip-type subscriptions live in
// `clip-types/ClipTypeRegistry`. This provider therefore publishes the explicit
// empty projection rather than owning a second source-compile registry.

interface SequenceComponentRegistryContextValue {
  /** Snapshot version. Always 0 — no dynamic sequence source is registered. */
  version: number;
  /** Catalog entries currently registered. Always empty; see above. */
  entries: DynamicSequenceComponentEntry[];
}

const EMPTY_SNAPSHOT: SequenceComponentRegistryContextValue = { entries: [], version: 0 };

const SequenceComponentRegistryContext = createContext<SequenceComponentRegistryContextValue | null>(null);

export interface SequenceComponentRegistryProviderProps {
  /** DB-stored sequence components from useSequenceResources. */
  components?: readonly SequenceComponentResource[];
  children: ReactNode;
}

export function SequenceComponentRegistryProvider({
  components,
  children,
}: SequenceComponentRegistryProviderProps) {
  // Admitted pack components use AstridElementHost instead of this legacy source registry.
  void components;

  const value = useMemo<SequenceComponentRegistryContextValue>(() => EMPTY_SNAPSHOT, []);

  return (
    <SequenceComponentRegistryContext.Provider value={value}>
      {children}
    </SequenceComponentRegistryContext.Provider>
  );
}

/**
 * Read the current dynamic-registry snapshot. Returns an empty entries array
 * when the provider is not mounted (so non-editor renderers like
 * standalone <TimelineRenderer> usages outside the editor still work — they
 * just won't see DB-stored sequences).
 */
export function useSequenceComponentRegistrySnapshot(): {
  entries: DynamicSequenceComponentEntry[];
  version: number;
} {
  return useContext(SequenceComponentRegistryContext) ?? EMPTY_SNAPSHOT;
}
