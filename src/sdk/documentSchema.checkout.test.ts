/**
 * The App and the agent agree on every shared example of one pack format.
 *
 * Reads `examples/packs/field_notes/` from the selected Astrid checkout (`ASTRID_CHECKOUT`) — the same
 * `vectors.json` the agent's `tests/core/pack/test_document_examples.py` runs through `jsonschema` — and runs
 * every case through this App's checker. The subset this App applies is also compared with the one the pack
 * publishes, so the two sides cannot drift apart unnoticed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAstridSource } from '../../config/vite/astridSource';
import {
  createDocumentSchemaChecker,
  DOCUMENT_SCHEMA_SUBSET,
  UnsupportedDocumentSchemaError,
} from '@/sdk/documentSchema';

const PACK_DIRECTORY = path.join('examples', 'packs', 'field_notes');

interface VectorCase {
  name: string;
  expect: string;
  path?: string;
  document?: unknown;
  schema?: unknown;
  schema_path?: string;
}

function checkoutRoot(): string {
  const configured = process.env.ASTRID_CHECKOUT?.trim();
  if (!configured) {
    throw new Error('These shared examples live in the Astrid source; run with ASTRID_CHECKOUT set to the pinned astrid-agent checkout.');
  }
  const source = resolveAstridSource(configured, 'ASTRID_CHECKOUT');
  if (!source) {
    throw new Error(`ASTRID_CHECKOUT is not a usable Astrid checkout: ${configured}`);
  }
  return source.checkout;
}

function readJson(checkout: string, ...segments: string[]): unknown {
  const file = path.join(checkout, ...segments);
  if (!fs.existsSync(file)) {
    throw new Error(`The pinned Astrid checkout does not carry the shared examples: ${file}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const CHECKOUT = checkoutRoot();
const VECTORS = readJson(CHECKOUT, PACK_DIRECTORY, 'vectors.json') as {
  schema_path: string;
  subset_path: string;
  data: VectorCase[];
  schemas: VectorCase[];
};
const PACK_SUBSET = readJson(CHECKOUT, PACK_DIRECTORY, VECTORS.subset_path) as {
  dialect: string;
  keywords: string[];
  type_names: string[];
};
const PACK_SCHEMA = readJson(CHECKOUT, PACK_DIRECTORY, VECTORS.schema_path);
const PORTABLE_CASES = readJson(CHECKOUT, PACK_DIRECTORY, 'schemas', 'portable-vectors.json') as VectorCase[];

/** One checker for the whole run: the pack compiles its format once and checks every example with it. */
const PACK_CHECKER = createDocumentSchemaChecker(PACK_SCHEMA);

describe('the shared examples cover both outcomes', () => {
  it('carries passing and failing data and supported and refused schemas', () => {
    expect(VECTORS.data.some((vector) => vector.expect === 'valid')).toBe(true);
    expect(VECTORS.data.some((vector) => vector.expect === 'invalid')).toBe(true);
    expect(VECTORS.schemas.some((vector) => vector.expect === 'supported')).toBe(true);
    expect(VECTORS.schemas.some((vector) => vector.expect === 'refused')).toBe(true);
    const refused = VECTORS.schemas.filter((vector) => vector.expect === 'refused');
    expect(refused.some((vector) => JSON.stringify(vector.schema ?? {}).includes('$ref'))).toBe(true);
    expect(DOCUMENT_SCHEMA_SUBSET.keywords).not.toContain('$ref');
  });
});

describe('the App applies the subset the pack publishes', () => {
  it('names the same dialect, keywords and type names', () => {
    expect(DOCUMENT_SCHEMA_SUBSET.dialect).toBe(PACK_SUBSET.dialect);
    expect([...DOCUMENT_SCHEMA_SUBSET.keywords].sort()).toEqual([...PACK_SUBSET.keywords].sort());
    expect([...DOCUMENT_SCHEMA_SUBSET.typeNames].sort()).toEqual([...PACK_SUBSET.type_names].sort());
  });
});

describe('portable schema writes', () => {
  for (const vector of PORTABLE_CASES) {
    it(vector.name, () => {
      if (vector.expect === 'refused') {
        let refusal: unknown;
        try {
          createDocumentSchemaChecker(vector.schema);
        } catch (error) {
          refusal = error;
        }
        if (!(refusal instanceof UnsupportedDocumentSchemaError)) {
          throw new Error(`Expected a schema refusal, got ${String(refusal)}`);
        }
        expect(refusal.paths).toContain(vector.path);
        const schema = vector.schema;
        if (schema && typeof schema === 'object' && 'pattern' in schema) {
          expect(refusal.message).toContain(schema.pattern);
          expect(refusal.message).toContain('[0-9]');
        }
        return;
      }

      const checker = createDocumentSchemaChecker(vector.schema);
      const submitted = JSON.stringify(vector.document);
      const data = JSON.parse(submitted);
      expect(checker.accepts(data)).toBe(vector.expect === 'valid');
      const issues = checker.check(data);
      if (vector.expect === 'valid') {
        expect(issues).toEqual([]);
        expect(JSON.stringify(data)).toBe(submitted);
      } else {
        expect(issues.map((issue) => issue.path)).toContain(vector.path);
      }
    });
  }
});

describe('bundled Recorder documents', () => {
  it('accepts every sample with the bundled script schema', () => {
    const pack = path.join('astrid', 'packs', 'recorder');
    const checker = createDocumentSchemaChecker(readJson(CHECKOUT, pack, 'schemas', 'script.v1.json'));
    const samples = fs.readdirSync(path.join(CHECKOUT, pack, 'samples')).filter((name) => name.endsWith('.json'));
    expect(samples).not.toHaveLength(0);
    for (const sample of samples) {
      expect(checker.check(readJson(CHECKOUT, pack, 'samples', sample)), sample).toEqual([]);
    }
  });
});

describe('data vectors', () => {
  for (const vector of VECTORS.data) {
    it(vector.name, () => {
      const issues = PACK_CHECKER.check(vector.document);
      if (vector.expect === 'valid') {
        expect(issues).toEqual([]);
        return;
      }
      expect(vector.expect).toBe('invalid');
      expect(issues.map((issue) => issue.path), vector.name).toContain(vector.path);
    });
  }
});

describe('schema vectors', () => {
  for (const vector of VECTORS.schemas) {
    it(vector.name, () => {
      const schema = vector.schema_path ? readJson(CHECKOUT, PACK_DIRECTORY, vector.schema_path) : vector.schema;
      if (vector.expect === 'supported') {
        expect(() => createDocumentSchemaChecker(schema)).not.toThrow();
        return;
      }
      expect(vector.expect).toBe('refused');
      let refusal: UnsupportedDocumentSchemaError | undefined;
      try {
        createDocumentSchemaChecker(schema);
      } catch (error) {
        refusal = error as UnsupportedDocumentSchemaError;
      }
      expect(refusal, vector.name).toBeInstanceOf(UnsupportedDocumentSchemaError);
      expect(refusal!.paths, vector.name).toContain(vector.path);
    });
  }
});
