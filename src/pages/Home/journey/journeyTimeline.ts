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
  'lake-01': '527b02c17e6b684ffdaf365a0a1753038974c507ea8085b1ba8ac1b8dcb903c7',
  'lake-02': '08ba10b81fe1c7be3cf0f68244b01e4bc14c53e8b96fa4911c465355be62d425',
  'lake-03': '27742a8f301fb7cc68f20b7c624bc6f4740a85486da7633a1ad0122f1029fbd1',
  'lake-04': '072bd4172f0c0d993e6c9e1ac825968f2d399bbcc66e7796d0b4c9dfce80b118',
  'lake-05': 'e5038c34ba950da131544fa3e71556a9030f1bb372cd1566dd207dfa441fdb17',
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
  // The hero alone owns Light study. The tray, editable picture lane
  // and layer stack use the same five masters, with stable action IDs.
  const edit = section === EXTEND || section === 5 ? 6 : section === EDIT ? step : 0;
  const { volume, fade } = mixAt(edit);
  config.output = { ...config.output, file: 'lake-at-dawn.mp4', resolution: '1080x1920' };
  config.tracks = [
    { id: 'V1', kind: 'visual', label: 'Lake at dawn' },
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
