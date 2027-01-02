// CI publishes this static file from reviewed Astrid Dev main commits.
// The browser uses HTTP caching and never needs an Astrid App content release.
export const PUBLIC_VISION_URL =
  'https://raw.githubusercontent.com/banodoco/astrid-dev/vision-published/vision.json';

// A direct visit needs the same feed as the mounted page. Start reading it
// alongside the page modules, without importing React or parsing on the
// critical path. Keep a completed response until the page can validate it.
let first: Promise<string> | undefined;

async function download() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(PUBLIC_VISION_URL, {
      signal: controller.signal, credentials: 'same-origin', mode: 'cors', cache: 'default',
    });
    if (!response.ok) throw new Error('Vision feed unavailable');
    return await response.text();
  } finally {
    window.clearTimeout(timeout);
  }
}

export function startVisionResponse() {
  if (first || document.getElementById('astrid-vision-snapshot') || typeof fetch !== 'function') return;
  first = download();
  // The page owns reporting errors and retrying. It can mount after a
  // rejection, so don't leave that promise unhandled in the meantime.
  void first.catch(() => {});
}

export function takeVisionResponse() {
  const response = first;
  first = undefined;
  return response ?? download();
}
