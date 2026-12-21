// S35-2dL existing-debt allowlist for the browser-storage rule
// (eslint-rules/browserStorageRule.js).
//
// The rule forbids new direct `localStorage`/`sessionStorage` reads and writes of
// persisted user choices: those must go through the Runtime app-state seam so the value
// survives a new browser or device profile and a Runtime backup/restore.
//
// `browserStorageSanctionedFiles` is permanent: the wrapper module itself is the one place
// allowed to touch browser storage for mechanical, non-choice data.
//
// `browserStorageDebtFiles` is the recorded legacy set that still reads or writes browser
// storage directly. Keep it shrinking; new code must not be added to it. When a file on
// this list is migrated to the app-state seam or the sanctioned wrapper, delete its row.
export const browserStorageSanctionedFiles = [
  "src/shared/lib/storage/localStorageSafe.ts",
];

export const browserStorageDebtFiles = [
  "src/app/entryClassification.ts",
  "src/app/main.tsx",
  "src/app/onboarding/StarterProjectHandoff.tsx",
  "src/app/onboarding/welcomeProgress.ts",
  "src/domains/media-lightbox/hooks/addToVideoEditorConstants.ts",
  "src/features/tasks/components/TasksPane/hooks/useTasksPaneViewState.ts",
  "src/integrations/runtime/dataProvider.ts",
  "src/sdk/extensionSettingsService.ts",
  "src/shared/components/RuntimeConnection/copy.ts",
  "src/shared/hooks/core/useAppTheme.ts",
  "src/shared/hooks/projects/useProjectContextDebug.ts",
  "src/shared/lib/debug/mobileProjectDebug.ts",
  "src/tools/join-clips/lib/clipCache.ts",
  "src/tools/travel-between-images/hooks/settings/inheritedDefaults.ts",
  "src/tools/video-editor/lib/perf-diagnostics.ts",
  "src/tools/video-editor/lib/project-transcript-host.ts",
  "src/tools/video-editor/runtime/browserLocalPersistenceStore.ts",
];

export const browserStorageExemptFiles = [
  ...browserStorageSanctionedFiles,
  ...browserStorageDebtFiles,
];
