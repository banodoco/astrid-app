/**
 * The one schema check a pack's data format shares between the agent and a panel.
 *
 * A pack declares its format once — one JSON Schema plus a format version in
 * `pack.yaml` — the agent checks writes with it on the Python side, and a panel calls
 * this to check the same data in the browser. Both sides read the same examples
 * (`examples/packs/field_notes/vectors.json` in the Astrid source) and must agree on
 * every case.
 *
 * Two rules make that agreement hold:
 *
 *  - Only the published draft-07 subset is supported. Anything outside it — `$ref`,
 *    `if`/`then`, `uniqueItems`, a boolean sub-schema, a list-valued `items`, another
 *    dialect — refuses the schema with the path that left the subset. A schema that is
 *    not understood is never silently accepted, so an author is never left with a
 *    format nobody is checking.
 *  - A failing value is named by the dotted, bracketed field path the examples use
 *    (`items[0].id`); a missing or unexpected property is named after the object it
 *    belongs to.
 *
 * The subset above is mirrored from the Astrid source copy at
 * `examples/packs/field_notes/schemas/draft7-subset.json`. The checkout-lane test
 * compares the two, so a drift fails a test rather than a pack.
 *
 * @publicContract
 */

import Ajv from 'ajv';
import type { ErrorObject, ValidateFunction } from 'ajv';

/** The supported draft-07 subset, as declared by the example pack's `schemas/draft7-subset.json`. */
export interface DocumentSchemaSubset {
  /** The one dialect a pack schema may declare. */
  readonly dialect: string;
  /** The only keywords a pack schema may use; anything else is refused. */
  readonly keywords: readonly string[];
  /** The only type names `type` may carry. */
  readonly typeNames: readonly string[];
}

export const DOCUMENT_SCHEMA_SUBSET: DocumentSchemaSubset = Object.freeze({
  dialect: 'http://json-schema.org/draft-07/schema#',
  keywords: Object.freeze([
    '$schema',
    'title',
    'description',
    'type',
    'enum',
    'const',
    'properties',
    'required',
    'additionalProperties',
    'items',
    'minItems',
    'maxItems',
    'minLength',
    'maxLength',
    'pattern',
  ]),
  typeNames: Object.freeze(['array', 'boolean', 'integer', 'null', 'number', 'object', 'string']),
});

/** One reason a document does not match its format. */
export interface DocumentSchemaIssue {
  /** The field path that failed, in the shared convention (`items[0].id`). */
  readonly path: string;
  /** What the schema expected there. */
  readonly message: string;
}

/** A compiled pack schema. Compile once with {@link createDocumentSchemaChecker} and check many documents. */
export interface DocumentSchemaChecker {
  /** Every reason `data` does not match the schema in order; empty means it matches. */
  check(data: unknown): DocumentSchemaIssue[];
  /** Whether `data` matches, without building the issue list. */
  accepts(data: unknown): boolean;
}

/** Raised when a schema is not one this check can apply, so nothing is checked silently. */
export class UnsupportedDocumentSchemaError extends Error {
  /** The schema paths that left the subset, in the same convention as a document field path. */
  readonly paths: readonly string[];

  constructor(paths: readonly string[], detail?: string) {
    super(`Unsupported document schema at ${paths.join(', ')}${detail ? `: ${detail}` : ''}`);
    this.name = 'UnsupportedDocumentSchemaError';
    this.paths = paths;
  }
}

function isSchemaObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Every atom must consume one ASCII character in both UTF-16 and code-point engines.
// Without multiline mode JavaScript's $ already requires the exact end of input.
const PORTABLE_PATTERN = /^\^?(?:(?:[A-Za-z0-9 _:/-]|\[[A-Za-z0-9 _.:/-]+\])(?:[?*+]|\{[0-9]{1,4}(?:,[0-9]{0,4})?\})?)*\$?$/;

function portablePattern(value: unknown): boolean {
  if (typeof value !== 'string' || !PORTABLE_PATTERN.test(value)) return false;
  try {
    // Reject reversed ranges and repeat bounds before Ajv loses the field path.
    new RegExp(value);
    return true;
  } catch {
    return false;
  }
}

/** Check the whole JSON tree, including data under unconstrained properties and enum/const. */
function safeNumbers(value: unknown, path = '', issues?: DocumentSchemaIssue[]): boolean {
  if (typeof value === 'number') {
    if (Math.abs(value) <= Number.MAX_SAFE_INTEGER) return true;
    issues?.push({ path, message: `expected a finite number between ${-Number.MAX_SAFE_INTEGER} and ${Number.MAX_SAFE_INTEGER}` });
    return false;
  }
  const array = Array.isArray(value);
  if (!array && !isSchemaObject(value)) return true;

  let safe = true;
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const child = array ? value[Number(key)] : value[key];
    const location = !issues ? '' : array ? `${path}[${key}]` : path ? `${path}.${key}` : key;
    if (!safeNumbers(child, location, issues)) {
      if (!issues) return false;
      safe = false;
    }
  }
  return safe;
}

/**
 * The paths where a schema leaves the published subset; empty means the subset supports it.
 *
 * Mirrors the example pack's own subset check case for case, so the App refuses exactly what
 * the agent refuses.
 */
function subsetProblems(schema: unknown, location = ''): string[] {
  if (!isSchemaObject(schema)) return [location || '<root>'];
  const problems: string[] = [];
  for (const [keyword, value] of Object.entries(schema)) {
    const here = location ? `${location}.${keyword}` : keyword;
    if (!DOCUMENT_SCHEMA_SUBSET.keywords.includes(keyword)) {
      problems.push(here);
    } else if (keyword === '$schema') {
      if (value !== DOCUMENT_SCHEMA_SUBSET.dialect) problems.push(here);
    } else if (keyword === 'pattern') {
      if (!portablePattern(value)) {
        throw new UnsupportedDocumentSchemaError(
          [here],
          `unsupported pattern ${String(value)}; use ASCII literals and explicit classes such as ^[0-9]+$ or ^[A-Za-z0-9_-]+$`,
        );
      }
    } else if (keyword === 'type') {
      const names = Array.isArray(value) ? value : [value];
      if (names.length === 0 || names.some((name) => typeof name !== 'string' || !DOCUMENT_SCHEMA_SUBSET.typeNames.includes(name))) {
        problems.push(here);
      }
    } else if (keyword === 'properties') {
      if (!isSchemaObject(value)) {
        problems.push(here);
        continue;
      }
      for (const [name, child] of Object.entries(value)) problems.push(...subsetProblems(child, `${here}.${name}`));
    } else if (keyword === 'items') {
      problems.push(...subsetProblems(value, here));
    } else if (keyword === 'additionalProperties') {
      if (typeof value !== 'boolean') problems.push(here);
    } else if (keyword === 'required') {
      if (!Array.isArray(value) || value.length === 0 || value.some((name) => typeof name !== 'string')) {
        problems.push(here);
      }
    }
  }
  return problems;
}

/** Ajv's `dataPath` plus the property a `required` or `additionalProperties` error names, in the shared convention. */
function fieldPath(error: ErrorObject): string {
  const base = error.dataPath.startsWith('.') ? error.dataPath.slice(1) : error.dataPath;
  const params = error.params as { missingProperty?: unknown; additionalProperty?: unknown };
  const named = error.keyword === 'required'
    ? params.missingProperty
    : error.keyword === 'additionalProperties'
      ? params.additionalProperty
      : undefined;
  if (typeof named !== 'string' || named.length === 0) return base;
  return base ? `${base}.${named}` : named;
}

/**
 * Compile a pack's schema into a checker, or refuse it with the paths that left the subset.
 *
 * The compiled check is reusable and reentrant for synchronous callers, as a panel needs:
 * one compile per panel open, one check per save.
 */
export function createDocumentSchemaChecker(schema: unknown): DocumentSchemaChecker {
  const numbers: DocumentSchemaIssue[] = [];
  if (!safeNumbers(schema, '', numbers)) {
    throw new UnsupportedDocumentSchemaError(numbers.map((issue) => issue.path), numbers[0].message);
  }
  const problems = subsetProblems(schema);
  if (problems.length > 0) throw new UnsupportedDocumentSchemaError(problems);

  let validate: ValidateFunction;
  try {
    // `allErrors` so one save reports every wrong field the author has to fix, as the agent does.
    validate = new Ajv({ allErrors: true }).compile(schema as Record<string, unknown>);
  } catch (error) {
    // The subset admitted its shape but JSON Schema itself rejects it: refused, never skipped.
    throw new UnsupportedDocumentSchemaError(['<root>'], error instanceof Error ? error.message : String(error));
  }

  return {
    accepts(data: unknown): boolean {
      return safeNumbers(data) && validate(data) === true;
    },
    check(data: unknown): DocumentSchemaIssue[] {
      const issues: DocumentSchemaIssue[] = [];
      safeNumbers(data, '', issues);
      if (validate(data) !== true) {
        for (const error of validate.errors ?? []) {
          issues.push({ path: fieldPath(error), message: error.message ?? 'is not valid' });
        }
      }
      return issues;
    },
  };
}
