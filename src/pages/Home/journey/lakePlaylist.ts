// WebKit can download the whole movie again on every loop or change of
// video element. Keep only the clips requested during this chapter visit.
export function lakePlaylist() {
  const controller = new AbortController();
  const pending = new Map<number, Promise<string>>();
  const urls: string[] = [];

  async function load(clip: number) {
    const { signal } = controller;
    const response = await fetch('/astrid/journey/lake-0' + (clip + 1) + '.mp4', { signal });
    if (!response.ok) throw new Error('Lake preview unavailable');
    const blob = await response.blob();
    if (signal.aborted) throw signal.reason;
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return url;
  }

  return {
    get(clip: number) {
      const source = pending.get(clip) ?? load(clip);
      pending.set(clip, source);
      return source;
    },
    dispose() {
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    },
  };
}
