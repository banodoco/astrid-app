// S35-2dL: browser-storage lint rule.
//
// Persisted user choices (last-active generation settings, edited LoRA, join-segment
// settings, apply-defaults flags) must live behind the Runtime app-state seam so they
// survive a new browser or device profile and a Runtime backup/restore. A direct
// `localStorage`/`sessionStorage` read or write of such a choice silently binds it to one
// browser profile, which is the drift this rule stops.
//
// Mechanical, non-choice browser data (the safe wrappers in
// `src/shared/lib/storage/localStorageSafe.ts`) is unaffected: the selector matches the
// browser storage objects, and the wrappers are allowlisted where the rule is wired in.
export const browserStorageSelector =
  "MemberExpression[object.type='Identifier'][object.name=/^(localStorage|sessionStorage)$/]";

export const browserStorageMessage =
  "Do not read or write user choices through browser storage directly. Persist them through the Runtime app-state seam so the value survives a new browser or device profile and a Runtime backup/restore. Only mechanical, non-choice data may use the wrappers in src/shared/lib/storage/localStorageSafe.ts.";

export const browserStorageRestrictedSyntax = {
  selector: browserStorageSelector,
  message: browserStorageMessage,
};
