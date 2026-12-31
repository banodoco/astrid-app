import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';

export type PomsSource = {
  checkout: string;
};

/**
 * What `@poms` resolves to when nothing is configured. A glob import through an alias that is not defined is a Vite
 * transform error with nothing to act on; an absent directory globs to no matches, so the wrapper can say in its own
 * words why it ran nothing.
 */
export const POMS_ABSENT_DIRECTORY = fileURLToPath(new URL('../testing/poms-checkout-absent', import.meta.url));

/**
 * Resolve the `banodoco/poms_packs` checkout that carries a pack's own tests.
 *
 * Packs are installed, not bundled: this repository ships no copy of any of them, so there is nothing to fall
 * back to. An unset `ASTRID_POMS_CHECKOUT` resolves to null, and every caller must say so out loud
 * (`config/testing/skipConditions.mjs` carries the declared skip) rather than run against nothing.
 */
export function resolvePomsSource(
  configuredPath = process.env.ASTRID_POMS_CHECKOUT,
  environmentName = 'ASTRID_POMS_CHECKOUT',
): PomsSource | null {
  const value = configuredPath?.trim();
  if (!value) {
    return null;
  }
  if (!path.isAbsolute(value)) {
    throw new Error(`${environmentName} must be an absolute path`);
  }
  const checkout = fs.realpathSync(value);
  if (!fs.statSync(checkout).isDirectory()) {
    throw new Error(`${environmentName} is not a directory: ${checkout}`);
  }
  return { checkout };
}

/** Where the `@poms` alias points: the selected checkout, or a directory that holds no pack. */
export function resolvePomsAlias(configuredPath = process.env.ASTRID_POMS_CHECKOUT): string {
  return resolvePomsSource(configuredPath)?.checkout ?? POMS_ABSENT_DIRECTORY;
}
