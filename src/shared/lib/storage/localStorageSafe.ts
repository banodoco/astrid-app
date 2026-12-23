import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';

/**
 * The one sanctioned place that touches browser storage directly
 * (`browserStorageSanctionedFiles` in eslint.browser-storage-debt.js).
 *
 * Durable, mechanical values use localStorage; the session-scoped inheritance
 * handoff uses sessionStorage. Persisted user choices belong in the Runtime
 * app-state seam instead — eslint-rules/browserStorageRule.js fails the lint on
 * a new direct read or write of one of those outside the recorded debt list.
 */
interface StorageOptions<TFallback> {
  context: string;
  fallback: TFallback;
}

export function readLocalStorageItem(
  key: string,
  options: StorageOptions<string | null>,
): string | null {
  const { context, fallback } = options;
  try {
    return localStorage.getItem(key);
  } catch (error) {
    normalizeAndPresentError(error, { context, showToast: false, logData: { key } });
    return fallback;
  }
}

export function writeLocalStorageItem(
  key: string,
  value: string,
  options: StorageOptions<void>,
): void {
  const { context } = options;
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    normalizeAndPresentError(error, {
      context,
      showToast: false,
      logData: { key, valueLength: value.length },
    });
  }
}

export function removeLocalStorageItem(key: string, options: StorageOptions<void>): void {
  const { context } = options;
  try {
    localStorage.removeItem(key);
  } catch (error) {
    normalizeAndPresentError(error, { context, showToast: false, logData: { key } });
  }
}

/** Session-scoped mechanical handoff (see inheritedDefaults.ts), never a durable user choice. */
export function readSessionStorageItem(
  key: string,
  options: StorageOptions<string | null>,
): string | null {
  const { context, fallback } = options;
  try {
    return sessionStorage.getItem(key);
  } catch (error) {
    normalizeAndPresentError(error, { context, showToast: false, logData: { key } });
    return fallback;
  }
}

/** Session-scoped mechanical handoff (see inheritedDefaults.ts), never a durable user choice. */
export function removeSessionStorageItem(key: string, options: StorageOptions<void>): void {
  const { context } = options;
  try {
    sessionStorage.removeItem(key);
  } catch (error) {
    normalizeAndPresentError(error, { context, showToast: false, logData: { key } });
  }
}
