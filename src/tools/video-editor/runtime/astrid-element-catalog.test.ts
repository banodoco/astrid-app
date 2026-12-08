import { describe, expect, it, vi } from 'vitest';
import { ASTRID_ANIMATION_CATALOG, ASTRID_EFFECT_CATALOG, ASTRID_TRANSITION_CATALOG } from './astrid-element-catalog';
import { buildAstridAgentElementContext } from './element-contract';

vi.mock('@astrid/packs/rendering/elements/catalog.ts', () => ({
  ASTRID_RENDERING_ELEMENTS: ([
    { kind: 'effect', browserExport: 'blocked', workerExport: 'supported' },
    { kind: 'animation', browserExport: 'unknown', workerExport: 'blocked' },
    { kind: 'transition', browserExport: 'supported', workerExport: 'unknown' },
  ] as const).map(({ kind, browserExport, workerExport }) => ({
    id: `rendered-${kind}`, kind, label: `Rendered ${kind}`, description: '', shortDescription: '', keywords: [],
    packId: 'rendering', revision: 'rendered-revision', componentPath: `elements/${kind}/component.tsx`,
    parameters: [], defaults: {}, schema: {}, source: 'pack', runtime: { adapter: 'python' },
    renderability: { preview: 'rendered', browserExport, workerExport },
  } satisfies (typeof import('@astrid/packs/rendering/elements/catalog.ts').ASTRID_RENDERING_ELEMENTS)[number])),
}));

describe('rendered preview catalog propagation', () => {
  it.each([
    ['effect', ASTRID_EFFECT_CATALOG, 'blocked', 'supported'],
    ['animation', ASTRID_ANIMATION_CATALOG, 'unknown', 'blocked'],
    ['transition', ASTRID_TRANSITION_CATALOG, 'supported', 'unknown'],
  ] as const)('preserves the %s preview and its separate export capabilities', (kind, catalog, browserExport, workerExport) => {
    expect(catalog).toHaveLength(1);
    expect(catalog[0].renderability.capabilities).toEqual([
      { route: 'preview', status: 'rendered', determinism: 'deterministic' },
      { route: 'browser-export', status: browserExport, determinism: 'deterministic' },
      { route: 'worker-export', status: workerExport, determinism: 'deterministic' },
    ]);
    const context = buildAstridAgentElementContext({
      astridEffects: ASTRID_EFFECT_CATALOG,
      astridAnimations: ASTRID_ANIMATION_CATALOG,
      astridTransitions: ASTRID_TRANSITION_CATALOG,
    });
    expect(context.catalog.find(entry => entry.id === `rendered-${kind}`)?.capabilities).toEqual({
      browserPreview: 'rendered', astridExport: browserExport, workerExport,
    });
  });
});
