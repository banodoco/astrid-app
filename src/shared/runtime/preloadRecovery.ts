// Vite sends its global preloadError *before* rejecting an import. Cancelling
// the event turns that rejection into undefined, so the local fallback never
// gets a chance to handle it. Keep an ownership count across concurrent loads.
let localLoads = 0;

export async function withLocalPreloadRecovery<T>(load: () => Promise<T>): Promise<T> {
  localLoads++;
  try {
    return await load();
  } finally {
    localLoads--;
  }
}

export function hasLocalPreloadRecovery(): boolean {
  return localLoads > 0;
}
