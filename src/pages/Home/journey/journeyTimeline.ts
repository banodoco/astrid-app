import type { AssetRegistry, TimelineConfig } from '@/tools/video-editor/types/index.ts';
import { GENERATE, EDIT, EXTEND } from './JourneyContext';
import { LIGHT_STUDY_METADATA } from '../content/light-study-v1/metadata.ts';
import { createPublicAstridDataProvider, type PublicAstridExampleBundle } from '../publicAstridExample.tsx';
import {
  ARRANGED_SECONDS,
  JOURNEY_DOWNBEATS,
  MIDDLE_RETIME,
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
      duration: 5,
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
  const edit = section === EDIT ? step : 0;
  const { volume, fade } = mixAt(edit);
  const tracks = (config.tracks ??= []);
  tracks.push({ id: 'A1', kind: 'audio', label: 'Music' });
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
  if (section === EXTEND || section === 5) return config;

  tracks.push({ id: 'V2', kind: 'visual', label: 'Lake at dawn', role: 'source', volume: 0 });
  // Three-second selects keep the landings in the visible part of
  // Source, clear of the conversation. The five-second masters remain intact.
  const selectSeconds = 3;
  const landed = section === GENERATE ? Math.max(0, step - 2) : 5;
  Object.keys(lakes)
    .slice(0, landed)
    .forEach((id, i) => {
      config.clips.push({
        id,
        asset: id,
        track: 'V2',
        label: id,
        at: i * selectSeconds,
        from: 0,
        to: selectSeconds,
        volume: 0,
      });
    });

  const [first, middle, last] = config.clips;
  const trimmedOpening = ARRANGED_SECONDS - 12 - 8;
  if (edit >= 1) first.to = trimmedOpening;
  if (edit >= 2) {
    middle.at = trimmedOpening;
    last.at = middle.at + 12;
  }
  if (edit >= 3) {
    const [opening, cut, end] = JOURNEY_DOWNBEATS;
    first.to = opening;
    middle.at = opening;
    middle.to = cut - opening;
    last.at = cut;
    last.to = end - cut;
  }
  if (edit >= 5) {
    // Nine source seconds stretch to fifteen. The incoming fade supplies its own pre-roll.
    middle.speed = MIDDLE_RETIME.speed;
    middle.to = MIDDLE_RETIME.sourceSeconds;
    last.at = middle.at + middle.to / middle.speed;
    last.from = edit >= 6 ? 2 : 3;
    last.transition = { type: 'crossfade', duration: fade };
  }
  return config;
}

function snapshotKey(section: number, step: number) {
  if (section === 1) return 'home';
  if (section === EXTEND || section === 5) return 'music';
  // The wide, portrait and animation previews share an empty source track.
  if (section === GENERATE) return 'sources-' + Math.max(0, step - 2);
  if (step === 0) return 'sources-5';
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
