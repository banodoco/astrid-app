/**
 * Types for `hosted-build-origin.mjs`. The script side runs it under Node directly; the page side
 * (`src/integrations/runtime/connection.ts`) imports it, and no tsconfig includes `scripts/`, so this
 * declaration is what keeps that import typed. Keep it in step with the module.
 */

export declare const DIRECT_DOOR_PORT_MIN: number;
export declare const DIRECT_DOOR_PORT_MAX: number;

export declare function isAllowedDirectDoorPort(port: number): boolean;
export declare function resolveHostedDirectDoorQueryEnabled(env?: Readonly<Record<string, unknown>>): string;
export declare function parseDirectDoorQueryPort(search: string): { present: boolean; port: number | null };
export declare function resolveHostedRuntimeOrigin(env?: Readonly<Record<string, unknown>>): string;
