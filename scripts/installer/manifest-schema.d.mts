import type { ZodType } from 'zod';

/** The install manifest as the App reads it: every field is optional and passthrough keeps unknown ones. */
export interface InstallManifest {
  readonly schema_version?: number;
  readonly release?: number;
  readonly version?: string;
  readonly versions?: Readonly<Record<string, string>>;
  readonly agent?: { readonly sha: string; readonly [key: string]: unknown };
  readonly runtime?: { readonly sha: string; readonly schema_digest: string; readonly [key: string]: unknown };
  readonly app?: { readonly sha: string; readonly [key: string]: unknown } | string;
  readonly source?: { readonly repo: string; readonly sha: string; readonly [key: string]: unknown };
  readonly required?: unknown;
  readonly [key: string]: unknown;
}

export declare const installManifestSchema: ZodType<InstallManifest>;
export declare function parseInstallManifest(value: unknown): InstallManifest;
