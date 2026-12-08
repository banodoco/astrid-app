// @vitest-environment jsdom
import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import {
  EffectRegistryProvider,
  useEffectRegistryContext,
} from '@/tools/video-editor/effects/registry/EffectRegistryContext.tsx';
import type { EffectRegistrySnapshot } from '@/tools/video-editor/effects/registry/types.ts';
import { createVideoEditorEffectCatalog } from '@/tools/video-editor/lib/effect-catalog.ts';
import { useEffectRegistry } from '@/tools/video-editor/hooks/useEffectRegistry.ts';

/**
 * Mirrors the production wiring in VideoEditorProvider: the effect catalog
 * merges the live registry snapshot into its `effects` list, and that merged
 * list is handed straight back to `useEffectRegistry`. Registering invalidates
 * the snapshot, which rebuilds the catalog, which re-runs registration — the
 * cycle that used to render until React aborted with "Maximum update depth
 * exceeded", leaving the editor (and its timeline) permanently blank.
 */
function RegistryCatalogCycle({
  onRender,
}: {
  onRender: (snapshot: EffectRegistrySnapshot) => void;
}) {
  const { snapshot } = useEffectRegistryContext();
  const catalog = createVideoEditorEffectCatalog({ registryRecords: snapshot.records });
  useEffectRegistry(undefined, catalog.effects);
  onRender(snapshot);
  return null;
}

vi.mock('@/tools/video-editor/data/typed/timelineBundle', async importOriginal => {
  const { createHash } = await import('node:crypto');
  return {
    ...await importOriginal<typeof import('@/tools/video-editor/data/typed/timelineBundle')>(),
    sha256Hex: async (value: string) => createHash('sha256').update(value).digest('hex'),
  };
});

describe('useEffectRegistry', () => {
  it('project documents: registers current drafts and ignores a late prior-project read', async () => {
    const identity = { actorId: 'alice', realmId: 'realm-1' };
    const kind = 'editor.effect-drafts';
    const aId = kind + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, 'a']));
    const bId = kind + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, 'b']));
    let finish!: (value: unknown) => void;
    const get = vi.fn().mockImplementation((id: string) => id === aId
      ? new Promise(resolve => { finish = resolve; })
      : Promise.resolve({ document_id: bId, project_id: 'b', kind, version: 1, content: { 'private-b': 'code-b' } }));
    const provider = {
      getRecoverableIdentity: vi.fn().mockResolvedValue(identity),
      documents: { get, onChange: () => () => {} },
    } as unknown as DataProvider;
    let latest: EffectRegistrySnapshot | null = null;
    function Host({ projectId }: { projectId: string }) {
      useEffectRegistry(undefined, undefined, { projectId, provider });
      latest = useEffectRegistryContext().snapshot;
      return null;
    }
    const { rerender } = render(<EffectRegistryProvider><Host projectId="a" /></EffectRegistryProvider>);
    await waitFor(() => expect(get).toHaveBeenCalledWith(aId));
    rerender(<EffectRegistryProvider><Host projectId="b" /></EffectRegistryProvider>);
    await waitFor(() => expect(latest?.records.some(record => record.effectId === 'private-b')).toBe(true));
    await act(async () => finish({ document_id: aId, project_id: 'a', kind, version: 1, content: { 'private-a': 'code-a' } }));
    expect(latest?.records.some(record => record.effectId === 'private-a')).toBe(false);
    expect(latest?.records.find(record => record.effectId === 'private-b')).toMatchObject({
      provenance: 'local-storage-draft', status: 'inactive', code: 'code-b',
    });
  });

  it('settles when the catalog it registers from is derived from the registry', () => {
    let renders = 0;
    render(
      <EffectRegistryProvider>
        <RegistryCatalogCycle onRender={() => { renders += 1; }} />
      </EffectRegistryProvider>,
    );

    expect(renders).toBeGreaterThan(0);
    expect(renders).toBeLessThan(10);
  });

  it('keeps built-in provenance instead of re-registering catalog copies of its own records', () => {
    let latest: EffectRegistrySnapshot | null = null;
    render(
      <EffectRegistryProvider>
        <RegistryCatalogCycle onRender={(snapshot) => { latest = snapshot; }} />
      </EffectRegistryProvider>,
    );

    const records = latest?.records ?? [];
    expect(records.length).toBeGreaterThan(0);
    // Round-tripping a registry record through the catalog loses its component
    // and code, so a re-registered built-in would come back as a `db-resource`
    // compiled from an empty string.
    expect(records.every((record) => record.provenance === 'built-in')).toBe(true);
  });
});
