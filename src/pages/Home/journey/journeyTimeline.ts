import type { AssetRegistry, TimelineConfig } from '@/tools/video-editor/types/index.ts';
import { GENERATE, EDIT, EXTEND } from './JourneyContext';
import { LIGHT_STUDY_METADATA } from '../content/light-study-v1/metadata.ts';
import { createPublicAstridDataProvider, type PublicAstridExampleBundle } from '../publicAstridExample.tsx';
import {
  SHOT_SECONDS,
  OPENING_SECONDS,
  HOLD_SECONDS,
  JOURNEY_DOWNBEATS,
  ENDING_RETIME,
  MUSIC_SHA256,
  MUSIC_URL,
  SCORE_SECONDS,
  mixAt,
} from './journeyTiming.ts';

const lakes = {
  'lake-01': 'bcf7c28baf1f1b2f6a0e9f075e17c98bcc6bf69dc8e8ad306fe8389725051b1f',
  'lake-02': 'b7b75ff7a3ed59d80b86e889b88d7d6db4605c0fb64baf51775226dca2d78921',
  'lake-03': 'a333ed6fda35f2cc0567977e3196cf105b0f7f935c5a50796cde563fd6f5166c',
  'lake-04': '16798282fb5d9842dd0e0f623b62c26a97c0985c25a9abda7299f8d03baa76b2',
  'lake-05': 'a358ff9cddaf2695fc035ac97dd0c79f3f4cc65b63a008574b7739db7ca70cd9',
};

function extendRegistry(base: AssetRegistry): AssetRegistry {
  const assets = { ...base.assets };
  assets.music = {
    file: MUSIC_URL,
    type: 'audio/mpeg',
    duration: SCORE_SECONDS,
    origin: 'immutable-public',
    content_sha256: MUSIC_SHA256,
  };
  for (const [id, hash] of Object.entries(lakes)) {
    assets[id] = {
      file: `/astrid/journey/${id}.mp4`,
      thumbnailUrl: `/astrid/journey/${id}.webp`,
      type: 'video/mp4',
      duration: SHOT_SECONDS,
      resolution: '360x640',
      fps: 24,
      content_sha256: hash,
      origin: 'immutable-public',
    };
  }
  return { assets };
}

export function journeySnapshot(base: TimelineConfig, section: number, step: number): TimelineConfig {
  const config = structuredClone(base);
  if (section === 1) return config;
  // Light study stays on V1 as the opening shots give way to the lake footage.
  const edit = section === EXTEND || section === 5 ? 6 : section === EDIT ? step : 0;
  const { volume, fade } = mixAt(edit);
  config.output = { ...config.output, file: 'lake-at-dawn.mp4', resolution: '1080x1920' };
  config.tracks = [
    { id: 'V1', kind: 'visual', label: base.tracks?.find((track) => track.id === 'V1')?.label ?? LIGHT_STUDY_METADATA.timelineName },
    { id: 'A1', kind: 'audio', label: 'Music' },
  ];
  config.clips = Object.keys(lakes).map((id, i) => ({
    id,
    asset: id,
    track: 'V1',
    label: id,
    at: i * SHOT_SECONDS,
    from: 0,
    to: SHOT_SECONDS,
    volume: 0,
  }));
  const [first, second, third, fourth, last] = config.clips;
  if (edit >= 1) first.to = OPENING_SECONDS;
  if (edit >= 2) {
    for (const clip of [second, third, fourth, last]) clip.at -= SHOT_SECONDS - OPENING_SECONDS;
  }
  if (edit >= 3) {
    // Keep the visitor's cut. Astrid places the next three cuts on
    // real peaks in the music, preserving each clip's original in point.
    const [a, b, c] = JOURNEY_DOWNBEATS;
    second.to = a - second.at;
    third.at = a;
    third.to = b - a;
    fourth.at = b;
    fourth.to = c - b;
    last.at = c;
  }
  if (edit >= 5) {
    // Keep enough of the incoming shot for the dissolve before its
    // in point. Revealing half a second at half speed adds one second.
    const { sourceSeconds, speed } = ENDING_RETIME;
    fourth.speed = last.speed = speed;
    fourth.to = sourceSeconds;
    last.at = fourth.at + sourceSeconds / speed;
    const end = SCORE_SECONDS - (edit === 6 ? 0 : HOLD_SECONDS);
    last.from = SHOT_SECONDS - (end - last.at) * speed;
    last.transition = { type: 'crossfade', duration: fade };
  }
  config.clips.push({
    id: 'music',
    asset: 'music',
    label: 'Music',
    track: 'A1',
    volume,
    at: 0,
    from: 0,
    to: SCORE_SECONDS,
  });
  return config;
}

function snapshotKey(section: number, step: number) {
  if (section === 1) return 'home';
  // The empty landing guides in Generate and the first Edit frame use
  // one layout. Changing their appearance never remounts the real cells.
  if (section === GENERATE) return 'edit-0';
  if (section === EXTEND || section === 5) return 'edit-6';
  return 'edit-' + step;
}

/** One read-only provider per mount. No editor mutation, history or save path is involved. */
export function createJourneySession(base: PublicAstridExampleBundle) {
  // The cut list and extra media belong to this particular story. Preserve a
  // replacement example's own registry and provider until it has its own cues.
  if (base.metadata.id !== LIGHT_STUDY_METADATA.id) {
    return { example: base, publish: () => undefined };
  }
  const { timeline, timelineId } = base;
  const assetRegistry = extendRegistry(base.assetRegistry);
  const provider = createPublicAstridDataProvider({ timeline, timelineId, assetRegistry });
  let config = timeline;
  let configVersion = 1;
  let current = snapshotKey(1, 0);
  const example: PublicAstridExampleBundle = {
    ...base,
    assetRegistry,
    silentVideoWaveformAssetHashes: { ...base.silentVideoWaveformAssetHashes, ...lakes },
    precomputedAudioWaveformAssetHashes: { music: MUSIC_SHA256 },
    dataProvider: {
      ...provider,
      async loadTimeline(id) {
        if (id !== timelineId) return provider.loadTimeline(id);
        return { config: structuredClone(config), configVersion };
      },
    },
  };
  return {
    example,
    publish(section: number, step: number) {
      // A section boundary can show exactly the previous section's endpoint.
      // Poll sync deliberately ignores unchanged signatures, so reuse that version.
      const key = snapshotKey(section, step);
      if (key === current) return;
      current = key;
      config = journeySnapshot(timeline, section, step);
      return ++configVersion;
    },
  };
}
