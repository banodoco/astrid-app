/**
 * panelComponentContract — the versioned component definition/instance contract
 * (Plan 24 `LW-2` §1.2; RS1.1 finding).
 *
 * A **definition** is the App- or pack-authored unit: one `componentId` at one
 * `version`, owned by a named owner, declaring the capabilities it offers, the
 * bindings (mount roles) it supports, its adaptation constraints and its
 * extension points. An **instance** is one live panel bound to exactly one
 * definition version through one of that definition's bindings. Instance
 * identity is the panel id and is never derived from placement: a move, a
 * resize or a Full Screen keeps the same instance, its definition and its local
 * state.
 *
 * The contract is App-local (owner Move C): it carries no engine dependency and
 * no revisioned document envelope. `panelSlotRegistry` composes this catalog,
 * so layouts and the agent read the same definition objects the App declared.
 */

/**
 * The contract version this App implements. A definition that declares another
 * contract version is refused rather than silently reinterpreted, so a pack
 * written against a newer contract cannot load as if it were this one.
 */
export const PANEL_COMPONENT_CONTRACT_VERSION = 1;

/**
 * Declared adaptation bounds for one definition. RS1.1 records the numbers;
 * RS1.2 (`LW-2` adaptive size protocol) consumes them when it classifies a
 * container as below-minimum / compact / expanded.
 */
export interface PanelAdaptationConstraints {
  readonly minWidth: number;
  readonly minHeight: number;
  readonly idealWidth: number;
  readonly idealHeight: number;
  /**
   * Optional upper bound (R1.4): the largest allocation the definition lays
   * out for. Omitted means "no declared maximum"; a present bound must not be
   * below `idealWidth`/`idealHeight`, or the definition contradicts itself.
   */
  readonly maxWidth?: number;
  readonly maxHeight?: number;
}

/**
 * A versioned, ownable component definition.
 *
 * `bindings` are mount roles the definition accepts (for example `preview` or
 * `timeline`); an instance bound through a role the definition does not declare
 * is refused. `extensionPoints` are the named seams the definition exposes to
 * other components; they are declared, not implemented, here.
 */
export interface PanelComponentDefinition {
  readonly componentId: string;
  readonly version: number;
  readonly contractVersion: number;
  /** Who answers for this definition (`plan-24`, a pack id, an extension id). */
  readonly owner: string;
  readonly capabilities: readonly string[];
  readonly bindings: readonly string[];
  readonly constraints: PanelAdaptationConstraints;
  readonly extensionPoints: readonly string[];
}

/** One live panel's binding to a definition version. `panelId` is its identity. */
export interface PanelInstanceSpec {
  readonly panelId: string;
  readonly componentId: string;
  readonly version: number;
  /** The declared binding this instance is mounted through. */
  readonly binding: string;
}

/** A bound instance, with its definition resolved for discovery. */
export interface PanelInstance extends PanelInstanceSpec {
  readonly definition: PanelComponentDefinition;
}

export type PanelContractErrorReason =
  /** The definition declares a contract version this App does not implement. */
  | 'unsupported-contract-version'
  /** The definition is missing required identity, capabilities or bindings. */
  | 'invalid-definition'
  /** No declared definition matches the requested `componentId` + `version`. */
  | 'unknown-definition'
  /** The requested binding is not one the definition declares. */
  | 'unsupported-binding'
  /** The panel id is already bound to a different definition version or binding. */
  | 'instance-id-conflict';

export class PanelContractError extends Error {
  readonly reason: PanelContractErrorReason;

  constructor(reason: PanelContractErrorReason, message: string) {
    super(message);
    this.name = 'PanelContractError';
    this.reason = reason;
  }
}

export interface PanelComponentCatalog {
  defineComponent(definition: PanelComponentDefinition): PanelComponentDefinition;
  /** Bind `spec.panelId`, or return the existing instance when it is identical. */
  registerInstance(spec: PanelInstanceSpec): PanelInstance;
  /**
   * RS1.20 — release a bound instance so its panel id can be bound again.
   *
   * `removed` destroys the instance and releases its state, so the catalog must
   * forget it too: without this the id stays bound in the catalog after the
   * registry deleted its entry, and re-registering a different compatible
   * definition or version under that id throws `instance-id-conflict` forever.
   * A no-op for an id that is not bound.
   */
  releaseInstance(panelId: string): void;
  instanceOf(panelId: string): PanelInstance | null;
  definitions(): readonly PanelComponentDefinition[];
  /** Discovery: a definition by identity, or `null` when it is unknown. */
  definitionOf(componentId: string, version: number): PanelComponentDefinition | null;
  hasDefinition(componentId: string, version: number): boolean;
}

function definitionKey(componentId: string, version: number): string {
  return `${componentId}@${version}`;
}

function freezeDefinition(definition: PanelComponentDefinition): PanelComponentDefinition {
  return Object.freeze({
    ...definition,
    capabilities: Object.freeze([...definition.capabilities]),
    bindings: Object.freeze([...definition.bindings]),
    extensionPoints: Object.freeze([...definition.extensionPoints]),
    constraints: Object.freeze({ ...definition.constraints }),
  });
}

/**
 * R1.4 — the adaptation bounds are part of the contract, so they are validated
 * like every other field: finite and positive, `ideal` at or above `minimum`,
 * and any declared `maximum` at or above `ideal`. A definition that lies about
 * its own box is refused here rather than mis-classifying a real container.
 */
function hasValidAdaptationConstraints(constraints: PanelAdaptationConstraints | undefined): boolean {
  if (!constraints) return false;
  const { minWidth, minHeight, idealWidth, idealHeight, maxWidth, maxHeight } = constraints;
  const required = [minWidth, minHeight, idealWidth, idealHeight];
  if (!required.every((value) => Number.isFinite(value) && value > 0)) return false;
  if (![maxWidth, maxHeight].every((value) => value === undefined || (Number.isFinite(value) && value > 0))) return false;
  if (idealWidth < minWidth || idealHeight < minHeight) return false;
  if (maxWidth !== undefined && maxWidth < idealWidth) return false;
  if (maxHeight !== undefined && maxHeight < idealHeight) return false;
  return true;
}

/** Validate a definition, or throw the contract error that names why it is refused. */
export function validatePanelComponentDefinition(definition: PanelComponentDefinition): void {
  if (definition.contractVersion !== PANEL_COMPONENT_CONTRACT_VERSION) {
    throw new PanelContractError(
      'unsupported-contract-version',
      `component ${definition.componentId}@${definition.version} declares contract version `
        + `${definition.contractVersion}; this App implements ${PANEL_COMPONENT_CONTRACT_VERSION}`,
    );
  }
  const valid = typeof definition.componentId === 'string' && definition.componentId.length > 0
    && Number.isInteger(definition.version) && definition.version >= 1
    && typeof definition.owner === 'string' && definition.owner.length > 0
    && Array.isArray(definition.bindings) && definition.bindings.length > 0
    && definition.bindings.every((binding) => typeof binding === 'string' && binding.length > 0)
    && Array.isArray(definition.capabilities)
    && Array.isArray(definition.extensionPoints)
    && hasValidAdaptationConstraints(definition.constraints);
  if (!valid) {
    throw new PanelContractError(
      'invalid-definition',
      `component ${definition.componentId ?? '<none>'} is missing a required definition field `
        + 'or declares invalid adaptation constraints',
    );
  }
}

export function createPanelComponentCatalog(): PanelComponentCatalog {
  const definitions = new Map<string, PanelComponentDefinition>();
  const instances = new Map<string, PanelInstance>();

  return {
    defineComponent(definition) {
      validatePanelComponentDefinition(definition);
      const key = definitionKey(definition.componentId, definition.version);
      const stored = freezeDefinition(definition);
      definitions.set(key, stored);
      return stored;
    },

    registerInstance(spec) {
      const definition = definitions.get(definitionKey(spec.componentId, spec.version));
      if (!definition) {
        throw new PanelContractError(
          'unknown-definition',
          `no definition ${spec.componentId}@${spec.version} is declared; `
            + 'the component is not installed at the version this instance asks for',
        );
      }
      if (!definition.bindings.includes(spec.binding)) {
        throw new PanelContractError(
          'unsupported-binding',
          `component ${spec.componentId}@${spec.version} does not support binding `
            + `'${spec.binding}' (supports ${definition.bindings.join(', ')})`,
        );
      }
      const existing = instances.get(spec.panelId);
      if (existing) {
        // The same panel id always means the same instance. A different
        // definition or binding under one id is a conflict, not a swap: the
        // panel's local state belongs to the instance that holds the id.
        if (existing.componentId !== spec.componentId
          || existing.version !== spec.version
          || existing.binding !== spec.binding) {
          throw new PanelContractError(
            'instance-id-conflict',
            `panel '${spec.panelId}' is already bound to ${existing.componentId}@`
              + `${existing.version} through '${existing.binding}'`,
          );
        }
        return existing;
      }
      const instance: PanelInstance = Object.freeze({ ...spec, definition });
      instances.set(spec.panelId, instance);
      return instance;
    },
    // RS1.20 — `removed` destroys the instance, so the catalog forgets it: the
    // id is free to be bound again to a fresh instance, including a different
    // compatible definition or version. Without this the panel id stays bound
    // in the catalog after the registry dropped its entry.
    releaseInstance: (panelId) => {
      instances.delete(panelId);
    },

    instanceOf: (panelId) => instances.get(panelId) ?? null,

    definitions: () => [...definitions.values()],

    definitionOf: (componentId, version) => definitions.get(definitionKey(componentId, version)) ?? null,

    hasDefinition: (componentId, version) => definitions.has(definitionKey(componentId, version)),
  };
}
