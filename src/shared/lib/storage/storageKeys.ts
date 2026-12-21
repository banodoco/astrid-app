/**
 * The browser-storage keys production still reads.
 *
 * S35-2dL: the migrated last-used settings keys are gone — `last-active-shot-settings-*`,
 * `last-active-ui-settings-*`, `global-last-active-shot-settings`, `last-edited-lora-*`,
 * `last-active-join-segments-*` and `global-last-active-join-segments`. Those choices live
 * in the Runtime app-state seam now, so a new key in this object is a regression, not a
 * rename: `eslint-rules/browserStorageRule.js` fails the lint on a new direct
 * `localStorage`/`sessionStorage` read or write outside the recorded debt list.
 */

import { EDITOR_TOUR_VERSION } from '../editorTourVersion';

export const STORAGE_KEYS = {
  EDITOR_TOUR_SEEN: `astrid-editor-tour-v${EDITOR_TOUR_VERSION}`,
  APPLY_PROJECT_DEFAULTS: (shotId: string) => `apply-project-defaults-${shotId}`,
  APPLY_JOIN_SEGMENTS_DEFAULTS: (shotId: string) => `apply-join-segments-defaults-${shotId}`,
};
