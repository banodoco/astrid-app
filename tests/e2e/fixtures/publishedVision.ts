import { expect, test as base } from '@playwright/test';
import { parsePublicVisionContent, PUBLIC_VISION_URL, type PublicVisionContent } from '../../../src/pages/Home/publicVisionContent';

export { PUBLIC_VISION_URL as FEED };

// One fresh, verified publication per worker. No disk cache or fallback.
// Keep each test's copy private and its own page routes in charge of timing.
export const test = base.extend<{ feed: PublicVisionContent }, { publication: PublicVisionContent }>({
  publication: [async ({ playwright }, provide) => {
    const client = await playwright.request.newContext();
    let content: PublicVisionContent;
    try {
      const response = await client.get(PUBLIC_VISION_URL);
      expect(response.ok(), `Published Vision GET returned HTTP ${response.status()}`).toBe(true);
      const raw = await response.json().catch(() => {
        throw new Error('Published Vision response contains invalid JSON');
      });
      content = parsePublicVisionContent(raw);
    } finally {
      await client.dispose();
    }
    await provide(content);
  }, { scope: 'worker' }],
  feed: async ({ publication }, provide) => {
    await provide(structuredClone(publication));
  },
});
