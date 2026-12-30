/**
 * The App and the agent apply the same installed-extension manifest rules.
 *
 * Reads `astrid/core/pack/editor_manifest_rules.json` and `tests/core/pack/editor_manifest_vectors.json` from the
 * selected Astrid checkout (`ASTRID_CHECKOUT`) — the files `packs validate`, `packs add` and the pinned builder
 * apply, and whose cases the agent's `tests/core/pack/test_editor_manifest.py` runs. Every list in the rules file is
 * compared with this App's own, and every case runs through `validateManifest` in installed mode, so a pack that
 * `packs validate` accepts is one this host admits, and one it refuses is refused with a reason the author is told.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAstridSource } from '../../config/vite/astridSource';
import {
  ASSET_DETAIL_SECTION_PLACEMENTS,
  EXTENSION_PACKAGE_LIMITS,
  INSPECTOR_SECTION_PLACEMENTS,
  KNOWN_CONTRIBUTION_KINDS,
  KNOWN_SLOT_NAMES,
  PANEL_PLACEMENTS,
  validateManifest,
  type ExtensionManifest,
} from '@/sdk/manifest';
import { KNOWN_DATA_DOMAINS, KNOWN_DATA_SHAPES } from '@/sdk/video/families/dataKind';

interface Rules {
  api_version: number;
  id_max_length: number;
  max_contributions: number;
  max_manifest_bytes: number;
  max_icon_bytes: number;
  contribution_kinds: string[];
  slot_names: string[];
  placements: Record<'panel' | 'inspectorSection' | 'assetDetailSection', string[]>;
  data_shapes: string[];
  data_domains: string[];
}

interface Case {
  name: string;
  ok: boolean;
  patch?: Record<string, unknown>;
  say?: string;
  code?: string;
}

function checkoutRoot(): string {
  const configured = process.env.ASTRID_CHECKOUT?.trim();
  if (!configured) {
    throw new Error('These shared rules live in the Astrid source; run with ASTRID_CHECKOUT set to the pinned astrid-agent checkout.');
  }
  const source = resolveAstridSource(configured, 'ASTRID_CHECKOUT');
  if (!source) {
    throw new Error(`ASTRID_CHECKOUT is not a usable Astrid checkout: ${configured}`);
  }
  return source.checkout;
}

function readJson<T>(...segments: string[]): T {
  const file = path.join(checkoutRoot(), ...segments);
  if (!fs.existsSync(file)) {
    throw new Error(`The pinned Astrid checkout does not carry the shared manifest rules: ${file}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

const RULES = readJson<Rules>('astrid', 'core', 'pack', 'editor_manifest_rules.json');
const VECTORS = readJson<{ base: Record<string, unknown>; cases: Case[] }>(
  'tests', 'core', 'pack', 'editor_manifest_vectors.json',
);

describe('the agent publishes the lists this App applies', () => {
  it('names the same contribution kinds, slots, placements and data vocabulary', () => {
    expect(RULES.contribution_kinds).toEqual([...KNOWN_CONTRIBUTION_KINDS]);
    expect(RULES.slot_names).toEqual([...KNOWN_SLOT_NAMES]);
    expect(RULES.placements.panel).toEqual([...PANEL_PLACEMENTS]);
    expect(RULES.placements.inspectorSection).toEqual([...INSPECTOR_SECTION_PLACEMENTS]);
    expect(RULES.placements.assetDetailSection).toEqual([...ASSET_DETAIL_SECTION_PLACEMENTS]);
    expect(RULES.data_shapes).toEqual([...KNOWN_DATA_SHAPES]);
    expect(RULES.data_domains).toEqual([...KNOWN_DATA_DOMAINS]);
  });

  it('names the same limits', () => {
    expect(RULES.max_contributions).toBe(EXTENSION_PACKAGE_LIMITS.MAX_CONTRIBUTIONS);
    expect(RULES.max_manifest_bytes).toBe(EXTENSION_PACKAGE_LIMITS.MAX_MANIFEST_BYTES);
    expect(RULES.max_icon_bytes).toBe(EXTENSION_PACKAGE_LIMITS.MAX_ICON_BYTES);
    expect(RULES.api_version).toBe(1);
  });
});

describe('the shared cases cover both outcomes', () => {
  it('carries accepted and refused manifests', () => {
    expect(VECTORS.cases.some((vector) => vector.ok)).toBe(true);
    expect(VECTORS.cases.some((vector) => !vector.ok)).toBe(true);
  });
});

describe('installed-mode validateManifest gives the verdict the agent expects', () => {
  for (const vector of VECTORS.cases) {
    it(vector.name, () => {
      const manifest = { ...VECTORS.base, ...vector.patch } as unknown as ExtensionManifest;
      const result = validateManifest(manifest, 'installed');
      if (vector.ok) {
        expect(result.errors.map((error) => error.code)).toEqual([]);
        return;
      }
      expect(result.valid, vector.name).toBe(false);
      expect(result.errors.map((error) => error.code), vector.name).toContain(vector.code);
    });
  }
});
