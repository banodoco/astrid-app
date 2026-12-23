// Fixture for the S35-2dL browser-storage rule. This file must be flagged:
// both functions persist a user choice through the browser storage objects
// directly instead of the Runtime app-state seam.

export function persistLastActiveShotSettings(projectId: string, value: string): void {
  localStorage.setItem(`last-active-shot-settings-${projectId}`, value);
}

export function readLastActiveShotSettings(projectId: string): string | null {
  return sessionStorage.getItem(`last-active-shot-settings-${projectId}`);
}
