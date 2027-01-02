/**
 * The pack schema check a panel calls, with self-contained cases.
 *
 * The shared examples live in the Astrid source (`examples/packs/field_notes/vectors.json`) and are
 * run against the selected checkout in `documentSchema.checkout.test.ts`. This file states the same
 * contract on its own fixture, so the check has a proof that needs no checkout.
 */

import { describe, expect, it } from 'vitest';
import { createExtensionImportMapPlugin } from '../../config/vite/extensionImportMap';
import {
  createDocumentSchemaChecker,
  DOCUMENT_SCHEMA_SUBSET,
  UnsupportedDocumentSchemaError,
} from '@/sdk/documentSchema';

/** One pack's declared format: what it belongs to, a title, and a list of items with fixed ids. */
const NOTE_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'object',
  additionalProperties: false,
  required: ['schema', 'subject', 'archived_at', 'title', 'items'],
  properties: {
    schema: { const: 'field_notes.note/v1' },
    subject: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'id'],
      properties: {
        kind: { enum: ['project', 'record', 'media', 'clip', 'shot'] },
        id: { type: 'string', minLength: 1, maxLength: 200 },
      },
    },
    archived_at: { type: ['string', 'null'] },
    title: { type: 'string', minLength: 1, maxLength: 200 },
    items: {
      type: 'array',
      maxItems: 500,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'text', 'done'],
        properties: {
          id: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' },
          text: { type: 'string', minLength: 1 },
          done: { type: 'boolean' },
        },
      },
    },
  },
};

function note(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: 'field_notes.note/v1',
    subject: { kind: 'project', id: 'project-1' },
    archived_at: null,
    title: 'Mains wiring',
    items: [{ id: 'i1', text: 'Check the breaker', done: false }],
    ...overrides,
  };
}

describe('pack schema check', () => {
  it('accepts a document that matches the format', () => {
    const checker = createDocumentSchemaChecker(NOTE_SCHEMA);
    expect(checker.check(note())).toEqual([]);
    expect(checker.accepts(note())).toBe(true);
  });

  it('names the field that has the wrong type', () => {
    const checker = createDocumentSchemaChecker(NOTE_SCHEMA);
    const issues = checker.check(note({ title: 7 }));
    expect(issues.map((issue) => issue.path)).toContain('title');
    expect(checker.accepts(note({ title: 7 }))).toBe(false);
  });

  it('names a missing property after the object it belongs to', () => {
    const checker = createDocumentSchemaChecker(NOTE_SCHEMA);
    const issues = checker.check(note({ items: [{ text: 'Check the breaker', done: false }] }));
    expect(issues.map((issue) => issue.path)).toContain('items[0].id');
  });

  it('names an unexpected property after the object it belongs to', () => {
    const checker = createDocumentSchemaChecker(NOTE_SCHEMA);
    const issues = checker.check(note({ colour: 'red' }));
    expect(issues.map((issue) => issue.path)).toContain('colour');
  });

  it('names a nested value that is not one of the allowed ones', () => {
    const checker = createDocumentSchemaChecker(NOTE_SCHEMA);
    const issues = checker.check(note({ subject: { kind: 'person', id: 'person-1' } }));
    expect(issues.map((issue) => issue.path)).toContain('subject.kind');
  });

  it('reports every wrong field of one document, not just the first', () => {
    const checker = createDocumentSchemaChecker(NOTE_SCHEMA);
    const paths = checker.check(note({ title: 7, colour: 'red' })).map((issue) => issue.path);
    expect(paths).toContain('title');
    expect(paths).toContain('colour');
  });

  it('compiles once and checks many, with each result standing on its own', () => {
    const checker = createDocumentSchemaChecker(NOTE_SCHEMA);
    expect(checker.accepts(note())).toBe(true);
    expect(checker.check(note({ title: 7 }))).toHaveLength(1);
    expect(checker.check(note())).toEqual([]);
    expect(checker.accepts(note({ title: 7 }))).toBe(false);
  });

  it('refuses a schema that uses a keyword outside the subset, naming its path', () => {
    const attempt = () => createDocumentSchemaChecker({ type: 'array', uniqueItems: true, items: { type: 'string' } });
    expect(attempt).toThrow(UnsupportedDocumentSchemaError);
    try {
      attempt();
    } catch (error) {
      expect((error as UnsupportedDocumentSchemaError).paths).toContain('uniqueItems');
    }
  });

  it('refuses a nested keyword outside the subset, naming the whole path', () => {
    let refusal: UnsupportedDocumentSchemaError | undefined;
    try {
      createDocumentSchemaChecker({
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
        properties: { subject: { $ref: 'https://example.com/subject.schema.json' } },
      });
    } catch (error) {
      refusal = error as UnsupportedDocumentSchemaError;
    }
    expect(refusal).toBeInstanceOf(UnsupportedDocumentSchemaError);
    expect(refusal!.paths).toContain('properties.subject.$ref');
  });

  it('refuses another dialect rather than checking against the wrong one', () => {
    let refusal: UnsupportedDocumentSchemaError | undefined;
    try {
      createDocumentSchemaChecker({ $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' });
    } catch (error) {
      refusal = error as UnsupportedDocumentSchemaError;
    }
    expect(refusal!.paths).toContain('$schema');
  });

  it('refuses the shapes the subset rules out, naming each one', () => {
    const refusals: Array<[unknown, string]> = [
      [{ type: 'object', properties: { done: true } }, 'properties.done'],
      [{ type: 'array', items: [{ type: 'string' }] }, 'items'],
      [{ type: 'object', additionalProperties: { type: 'string' } }, 'additionalProperties'],
      [{ type: [] }, 'type'],
      [true, '<root>'],
    ];
    for (const [schema, path] of refusals) {
      expect(() => createDocumentSchemaChecker(schema), JSON.stringify(schema)).toThrow(UnsupportedDocumentSchemaError);
      try {
        createDocumentSchemaChecker(schema);
      } catch (error) {
        expect((error as UnsupportedDocumentSchemaError).paths, JSON.stringify(schema)).toContain(path);
      }
    }
  });

  it('refuses a schema JSON Schema itself rejects, rather than skipping the format', () => {
    expect(() => createDocumentSchemaChecker({ type: 'string', minLength: 'x' })).toThrow(UnsupportedDocumentSchemaError);
  });

  it('states the same subset the example pack publishes', () => {
    expect(DOCUMENT_SCHEMA_SUBSET.dialect).toBe('http://json-schema.org/draft-07/schema#');
    expect(DOCUMENT_SCHEMA_SUBSET.keywords).not.toContain('$ref');
    expect(DOCUMENT_SCHEMA_SUBSET.typeNames).toContain('boolean');
  });
});

describe('pack bundles reach the schema check', () => {
  it('re-exports the whole SDK barrel through the existing shared module, so no new shared module is needed', () => {
    const load = createExtensionImportMapPlugin().load as (id: string) => string | null | undefined;
    expect(load('\0astrid-extension-shared:@astrid/editor-sdk')).toMatch(/^export \* from "@astrid\/editor-sdk";/);
  });
});
