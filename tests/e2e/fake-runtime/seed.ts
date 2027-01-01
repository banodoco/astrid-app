/**
 * The fake Runtime's seed: small, fixed, and free of clocks and randomness.
 *
 * Content comes from the UI-facing seed `src/test/fakeRuntimeSeed.mjs` (read only): the demo timeline
 * and the two audio-reactive timelines. Assets are content-addressed. Every registry entry's bytes are
 * read from `public/`, hashed, and the entry is rewritten to `media_id = content_sha256 = sha256:<hex>`,
 * so the editor resolves it through `/v1/objects/sha256:...` and the Runtime provider's identity check
 * (ETag equals the registry digest) is exercised for real. The display-only `src` and `generationId`
 * fields are dropped: a `src` of `/example-image1.jpg` would be a Vite public path and silently bypass
 * the object route this seed exists to test.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';

import { type BridgeShotComposition, type BridgeTimelineFixtures, AUDIO_REACTIVE_FIXTURE_TIMELINE_ID, AUDIO_REACTIVE_OFFSET_FIXTURE_TIMELINE_ID, FIXTURE_PROJECT, FIXTURE_TIMELINE_ID, createAudioReactiveColourFixtures, createEmptyTimelineFixtures, createOffsetAudioReactiveColourFixtures, createTimelineFixtures } from '../../../src/test/fakeRuntimeSeed.mjs';
import type { FakeObjectStore } from '../../../src/test/fakeObjectStore.ts';
import type { RuntimeFixtureOptions } from '../../../src/test/fakeWorkspaceRuntime.ts';
import { tf5FixtureFor } from './tf5-fixtures.mjs';

/** The canonical id of the one seeded project; its slug is `FIXTURE_PROJECT.slug`. */
export const DEMO_PROJECT_ID = 'demo-project-id';
export const DEMO_PROJECT_SLUG: string = FIXTURE_PROJECT.slug;

const PUBLIC_DIR = new URL('../../../public/', import.meta.url);
const SHA256_ID = /^sha256:[0-9a-f]{64}$/;

type RegistryEntry = BridgeTimelineFixtures['registry']['assets'][string];

export type SeededTimeline = {
  summary: Record<string, unknown> & { timeline_id: string };
  /** The parent composition the timeline starts from (registry rewritten to sha256 identities). */
  parentComposition: { config: Record<string, unknown>; registry: Record<string, unknown>; clips: unknown[]; occurrences: unknown[] };
  /**
   * The canonical shot composition of the audio-reactive timelines (the demo timeline has none). It is
   * not part of the parent: the parent's clips are the non-shot clips the canonical projection keeps
   * beside the occurrence's clips, so listing the occurrence on the parent too would render every clip twice.
   */
  shotComposition?: BridgeShotComposition;
  /**
   * Older revisions the instance starts with, oldest first, below the head, so a fixture can be served
   * at a named history depth. The demo-shaped seeds pass `[]` (the head alone), as they always have.
   */
  priorRevisions: NonNullable<RuntimeFixtureOptions['priorRevisions']>;
  /** How many accepted commits the seeded chain holds below the live head. */
  priorCommits: number;
};

type SeedAsset = { bytes: Uint8Array; mediaType: string; filename: string };

const assetCache = new Map<string, SeedAsset & { digest: string }>();

function readAsset(file: string, mediaType: string): SeedAsset & { digest: string } {
  const cached = assetCache.get(file);
  if (cached) return cached;
  const bytes = new Uint8Array(fs.readFileSync(new URL(file, PUBLIC_DIR)));
  const asset = { bytes, mediaType, filename: file, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` };
  assetCache.set(file, asset);
  return asset;
}

/**
 * One seed fixture as the Runtime instance the fake serves.
 *
 * `historyDepth` is the number of revisions the instance starts with, including the head. The
 * demo-shaped seeds leave it at 1 — the head alone — which is what every existing spec already gets.
 * The TF-5 fixtures ask for Plan 77 / SC-63's depths (3, 30, 300), so the App's own history reads
 * (`GET …/commits`, `GET …/composition-revisions`) answer at a real depth rather than one page.
 */
function seedTimeline(fixture: BridgeTimelineFixtures & { shotComposition?: BridgeShotComposition }, historyDepth = 1): SeededTimeline {
  for (const clip of fixture.config.clips) {
    if ('media_id' in clip && !SHA256_ID.test(String(clip.media_id))) {
      throw new Error(`seed clip ${String(clip.id)} carries a non-sha256 media_id; the seed rewrites registry entries only`);
    }
  }
  const assets = Object.fromEntries(Object.entries(fixture.registry.assets).map(([key, entry]) => {
    const { src: _src, generationId: _generationId, ...kept } = entry;
    const asset = readAsset(entry.file, entry.type);
    return [key, { ...kept, media_id: asset.digest, content_sha256: asset.digest }];
  }));
  // The canonical audio is the committed WAV, byte for byte: its digest is the one the registry serves it under.
  for (const revision of fixture.shotComposition?.shot_revisions ?? []) {
    const served = (assets['source_audio'] as { media_id: string } | undefined)?.media_id;
    const declared = [...revision.assets.map((asset) => asset.digest), revision.audio.digest];
    if (declared.some((digest) => digest !== served)) {
      throw new Error(`seed ${fixture.timelineSummary.timeline_id}: the canonical audio digest ${declared.join(', ')} is not the digest of the WAV served from public/ (${String(served)})`);
    }
  }
  const parentComposition = {
    config: fixture.config,
    registry: { ...fixture.registry, assets },
    clips: structuredClone(fixture.config.clips),
    occurrences: [],
  };
  // Every prior revision shares the one built image: the fixture only reads payloads, and cloning a
  // 616-clip image 299 times would cost the seed more than the depth it is there to serve.
  const below = Math.max(0, historyDepth - 1);
  const priorRevisions = Array.from({ length: below }, (_unused, index) => ({
    revisionId: `tf5-r${index + 1}`,
    createdAt: new Date(Date.UTC(2026, 11, 31, 0, 0, index)).toISOString().replace('.000Z', 'Z'),
    parentComposition,
  }));
  return {
    summary: fixture.timelineSummary,
    ...(fixture.shotComposition ? { shotComposition: fixture.shotComposition } : {}),
    parentComposition,
    priorRevisions,
    priorCommits: below,
  };
}

/** Which content a world starts from: the demo clips, a new timeline's empty rows, or a TF-5 fixture. */
export const TF5_SEED_NAMES = [
  'tf5-scene-inline', 'tf5-scene-ref',
  'tf5-300-d3', 'tf5-300-d30', 'tf5-300-d300',
  'tf5-616-d3', 'tf5-616-d30', 'tf5-616-d300',
] as const;
export type SeedName = 'demo' | 'empty' | (typeof TF5_SEED_NAMES)[number];

/** Whether a name is a seed this server accepts. The one home for that answer. */
export function isSeedName(value: string): value is SeedName {
  return value === 'demo' || value === 'empty' || (TF5_SEED_NAMES as readonly string[]).includes(value);
}

/** Fresh, unshared seed timelines (default first). Call once per world build so no state leaks across a reset. */
export function createSeedTimelines(seed: SeedName = 'demo'): SeededTimeline[] {
  if (seed !== 'demo' && seed !== 'empty') {
    // A TF-5 fixture is served in the demo timeline's own identity, at its own history depth, so the
    // editor URL and every other route the App reads stay exactly where they are.
    const fixture = tf5FixtureFor(seed);
    if (!fixture) throw new Error(`no TF-5 fixture for seed ${seed}`);
    return [seedTimeline(fixture, fixture.tf5.historyDepth)];
  }
  return [
    seed === 'empty' ? createEmptyTimelineFixtures() : createTimelineFixtures(),
    createAudioReactiveColourFixtures(),
    createOffsetAudioReactiveColourFixtures(),
  ].map((fixture) => seedTimeline(fixture));
}

/** A fresh object store holding exactly the seeded assets, nothing a previous world ingested. */
export function createSeedObjectStore(): FakeObjectStore {
  const store: FakeObjectStore = new Map();
  for (const timeline of createSeedTimelines()) {
    for (const entry of Object.values((timeline.parentComposition.registry as { assets: Record<string, RegistryEntry> }).assets)) {
      const asset = readAsset(entry.file, entry.type);
      store.set(asset.digest, {
        projectId: DEMO_PROJECT_ID,
        bytes: asset.bytes,
        digest: asset.digest,
        mediaType: asset.mediaType,
        filename: asset.filename,
      });
    }
  }
  return store;
}

export const DEFAULT_TIMELINE_ID: string = FIXTURE_TIMELINE_ID;
export { AUDIO_REACTIVE_FIXTURE_TIMELINE_ID, AUDIO_REACTIVE_OFFSET_FIXTURE_TIMELINE_ID };
