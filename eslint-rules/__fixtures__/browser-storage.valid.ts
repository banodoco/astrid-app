// Fixture for the S35-2dL browser-storage rule. This file must stay clean:
// it reaches browser storage only through the sanctioned wrapper module.

import {
  readLocalStorageItem,
  writeLocalStorageItem,
} from "@/shared/lib/storage/localStorageSafe";

export function persistLastActiveShotSettings(projectId: string, value: string): void {
  writeLocalStorageItem(`last-active-shot-settings-${projectId}`, value, {
    context: "persistLastActiveShotSettings",
  });
}

export function readLastActiveShotSettings(projectId: string): string | null {
  return readLocalStorageItem(`last-active-shot-settings-${projectId}`, {
    context: "readLastActiveShotSettings",
    fallback: null,
  });
}
