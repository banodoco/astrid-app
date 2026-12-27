/**
 * panelComponentContract — RS1.1 focused proof (Plan 24 `LW-2` §1.2).
 *
 * Two instances of one versioned definition keep distinct ids and local state;
 * capabilities, bindings and adaptation constraints are discoverable from the
 * instance; an incompatible version and an undeclared binding are refused; and
 * an instance's identity survives a re-bind that does not change it.
 */

import { describe, expect, it } from 'vitest';
import {
  PANEL_COMPONENT_CONTRACT_VERSION,
  PanelContractError,
  createPanelComponentCatalog,
  validatePanelComponentDefinition,
  type PanelComponentDefinition,
} from './panelComponentContract';

const PREVIEW: PanelComponentDefinition = {
  componentId: 'astrid.preview-player',
  version: 1,
  contractVersion: PANEL_COMPONENT_CONTRACT_VERSION,
  owner: 'plan-24',
  capabilities: ['playback', 'scrub', 'fullscreen', 'focus'],
  bindings: ['preview'],
  constraints: { minWidth: 160, minHeight: 90, idealWidth: 480, idealHeight: 270 },
  extensionPoints: ['panel.overlay'],
};

const TIMELINE: PanelComponentDefinition = {
  componentId: 'astrid.timeline',
  version: 1,
  contractVersion: PANEL_COMPONENT_CONTRACT_VERSION,
  owner: 'plan-24',
  capabilities: ['scrub', 'select', 'zoom'],
  bindings: ['timeline'],
  constraints: { minWidth: 320, minHeight: 120, idealWidth: 960, idealHeight: 240 },
  extensionPoints: ['timeline.lane'],
};

/** One definition, two instances, each with its own local state. */
function twoPreviewInstances() {
  const catalog = createPanelComponentCatalog();
  catalog.defineComponent(PREVIEW);
  const main = catalog.registerInstance({
    panelId: 'preview:main',
    componentId: PREVIEW.componentId,
    version: PREVIEW.version,
    binding: 'preview',
  });
  const side = catalog.registerInstance({
    panelId: 'preview:side',
    componentId: PREVIEW.componentId,
    version: PREVIEW.version,
    binding: 'preview',
  });
  const state = new Map([[main.panelId, { currentTime: 12 }], [side.panelId, { currentTime: 41 }]]);
  return { catalog, main, side, state };
}

describe('panelComponentContract', () => {
  it('binds two instances of one versioned definition with distinct ids and local state', () => {
    const { catalog, main, side, state } = twoPreviewInstances();
    expect(main.definition).toBe(side.definition);
    expect(main.definition.componentId).toBe('astrid.preview-player');
    expect(main.definition.version).toBe(1);
    expect(main.panelId).not.toBe(side.panelId);
    expect(state.get(main.panelId)).not.toEqual(state.get(side.panelId));
    // Discovery: each instance resolves its own definition and binding.
    expect(catalog.instanceOf('preview:main')).toBe(main);
    expect(catalog.instanceOf('preview:side')).toBe(side);
    expect(main.binding).toBe('preview');
    expect(catalog.definitions()).toEqual([main.definition]);
  });

  it('makes capabilities, bindings and constraints discoverable from the definition', () => {
    const { catalog, main } = twoPreviewInstances();
    catalog.defineComponent(TIMELINE);
    const definition = main.definition;
    expect(definition.capabilities).toContain('fullscreen');
    expect(definition.bindings).toEqual(['preview']);
    expect(definition.constraints).toEqual({
      minWidth: 160,
      minHeight: 90,
      idealWidth: 480,
      idealHeight: 270,
    });
    expect(definition.extensionPoints).toEqual(['panel.overlay']);
    expect(definition.owner).toBe('plan-24');
    expect(catalog.definitionOf('astrid.timeline', 1)?.capabilities).toContain('zoom');
    expect(catalog.hasDefinition('astrid.timeline', 2)).toBe(false);
    // The definition is frozen: a consumer cannot mutate the App's contract.
    expect(Object.isFrozen(definition)).toBe(true);
    expect(Object.isFrozen(definition.bindings)).toBe(true);
    expect(Object.isFrozen(definition.constraints)).toBe(true);
  });

  it('rejects an incompatible version and an undeclared binding', () => {
    const catalog = createPanelComponentCatalog();
    catalog.defineComponent(PREVIEW);

    expect(() => catalog.registerInstance({
      panelId: 'preview:main',
      componentId: PREVIEW.componentId,
      version: 2,
      binding: 'preview',
    })).toThrowError(PanelContractError);
    try {
      catalog.registerInstance({
        panelId: 'preview:main',
        componentId: PREVIEW.componentId,
        version: 2,
        binding: 'preview',
      });
    } catch (error) {
      expect((error as PanelContractError).reason).toBe('unknown-definition');
    }

    expect(() => catalog.registerInstance({
      panelId: 'preview:main',
      componentId: PREVIEW.componentId,
      version: 1,
      binding: 'timeline',
    })).toThrowError(/does not support binding/);

    expect(() => catalog.defineComponent({ ...PREVIEW, contractVersion: 2 }))
      .toThrowError(/implements 1/);
    expect(() => validatePanelComponentDefinition({ ...PREVIEW, bindings: [] }))
      .toThrowError(/missing a required definition field/);
    expect(catalog.instanceOf('preview:main')).toBeNull();
  });

  it('keeps instance identity and local state across a non-changing re-bind', () => {
    const { catalog, main, state } = twoPreviewInstances();
    const rebound = catalog.registerInstance({
      panelId: 'preview:main',
      componentId: PREVIEW.componentId,
      version: PREVIEW.version,
      binding: 'preview',
    });
    expect(rebound).toBe(main);
    expect(catalog.instanceOf('preview:main')).toBe(main);
    expect(state.get('preview:main')).toEqual({ currentTime: 12 });

    // The id is the instance: a different definition under the same id is refused.
    catalog.defineComponent(TIMELINE);
    expect(() => catalog.registerInstance({
      panelId: 'preview:main',
      componentId: TIMELINE.componentId,
      version: 1,
      binding: 'timeline',
    })).toThrowError(/already bound to astrid.preview-player@1/);
    expect(catalog.instanceOf('preview:main')).toBe(main);
  });

  it('refuses a definition whose adaptation constraints are invalid (R1.4)', () => {
    const withConstraints = (constraints: PanelComponentDefinition['constraints']) =>
      validatePanelComponentDefinition({ ...PREVIEW, constraints });
    // Non-finite and non-positive bounds are not real allocations.
    expect(() => withConstraints({ minWidth: Number.NaN, minHeight: 90, idealWidth: 480, idealHeight: 270 }))
      .toThrowError(/invalid adaptation constraints/);
    expect(() => withConstraints({ minWidth: 160, minHeight: Number.POSITIVE_INFINITY, idealWidth: 480, idealHeight: 270 }))
      .toThrowError(/invalid adaptation constraints/);
    expect(() => withConstraints({ minWidth: 0, minHeight: 90, idealWidth: 480, idealHeight: 270 }))
      .toThrowError(/invalid adaptation constraints/);
    expect(() => withConstraints({ minWidth: 160, minHeight: -1, idealWidth: 480, idealHeight: 270 }))
      .toThrowError(/invalid adaptation constraints/);
    // A contradictory definition (ideal below minimum) is refused, not mis-classified.
    expect(() => withConstraints({ minWidth: 480, minHeight: 90, idealWidth: 160, idealHeight: 270 }))
      .toThrowError(/invalid adaptation constraints/);
    // A declared maximum below ideal contradicts the definition.
    expect(() => withConstraints({ minWidth: 160, minHeight: 90, idealWidth: 480, idealHeight: 270, maxWidth: 320, maxHeight: 1080 }))
      .toThrowError(/invalid adaptation constraints/);
    // A consistent declared maximum is accepted.
    expect(() => withConstraints({ minWidth: 160, minHeight: 90, idealWidth: 480, idealHeight: 270, maxWidth: 1920, maxHeight: 1080 }))
      .not.toThrow();
  });
});

describe('RS1.20 — catalog release', () => {
  it('releases a bound id so it can be bound again to a fresh instance', () => {
    const { catalog, main } = twoPreviewInstances();
    expect(catalog.instanceOf('preview:main')).toBe(main);

    catalog.releaseInstance('preview:main');
    expect(catalog.instanceOf('preview:main')).toBeNull();

    const rebound = catalog.registerInstance({
      panelId: 'preview:main',
      componentId: PREVIEW.componentId,
      version: PREVIEW.version,
      binding: 'preview',
    });
    expect(rebound).not.toBe(main);
    expect(catalog.instanceOf('preview:main')).toBe(rebound);
  });

  it('lets a released id bind a different compatible definition instead of conflicting', () => {
    const { catalog } = twoPreviewInstances();
    catalog.defineComponent(TIMELINE);

    // Without the release this is an `instance-id-conflict`, not a swap.
    catalog.releaseInstance('preview:main');
    const timelineBound = catalog.registerInstance({
      panelId: 'preview:main',
      componentId: TIMELINE.componentId,
      version: TIMELINE.version,
      binding: 'timeline',
    });
    expect(timelineBound.componentId).toBe('astrid.timeline');
    expect(timelineBound.definition).toBe(catalog.definitionOf('astrid.timeline', 1));
  });

  it('is a no-op for an id that is not bound', () => {
    const { catalog, main } = twoPreviewInstances();
    expect(() => catalog.releaseInstance('preview:unknown')).not.toThrow();
    expect(catalog.instanceOf('preview:main')).toBe(main);
  });
});
