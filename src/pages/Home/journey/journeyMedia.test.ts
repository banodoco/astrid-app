import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIGHT_STUDY_PUBLIC_EXAMPLE as base } from '../content/light-study-v1/public-example';
import { createJourneySession } from './journeyTimeline';
import { levelAt, MUSIC_SHA256, MUSIC_URL, waveformPath } from './journeyTiming';

describe('homepage media', () => {
  it('pins the exact media behind the waveform and the five silent sources', () => {
    const { example } = createJourneySession(base);
    const music = example.assetRegistry.assets.music;
    expect(music).toMatchObject({ file: MUSIC_URL, duration: 28, type: 'audio/mpeg' });
    expect(example.precomputedAudioWaveformAssetHashes).toEqual({ music: MUSIC_SHA256 });
    expect(example.silentVideoWaveformAssetHashes).not.toHaveProperty('music');
    for (const id of ['music', 'lake-01', 'lake-02', 'lake-03', 'lake-04', 'lake-05']) {
      const { file, content_sha256: digest } = example.assetRegistry.assets[id];
      const bytes = readFileSync(resolve('public', '.' + file));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(digest);
      if (id !== 'music') expect(example.silentVideoWaveformAssetHashes[id]).toBe(digest);
    }
  });

  it('projects strong accents at each illustrated beat', () => {
    for (const seconds of [7, 19, 27]) {
      expect(levelAt(seconds * 10, 280)).toBeGreaterThan(0.65);
      expect(levelAt(seconds * 10, 280)).toBeGreaterThan(levelAt(seconds * 10 - 1, 280));
    }
  });

  it('keeps the original alignment and heights when drawing the bars as a single path', () => {
    const diagram = waveformPath({ count: 110, x: -125, y: 28, spacing: 2.3, amplitude: 9 });
    const tool = waveformPath({ count: 112, x: 1, y: 36, spacing: 2.5, amplitude: 27 });
    const strip = waveformPath({ count: 280, x: 1, y: 30, spacing: 3, amplitude: 26, snap: true });
    const bars = (d: string) => d.split('M').slice(1);
    expect(bars(diagram)).toEqual(
      Array.from({ length: 110 }, (_, i) => {
        const h = 1 + levelAt(i, 110) * 9;
        return `${i * 2.3 - 125} ${28 - h}v${2 * h}`;
      }),
    );
    expect(bars(tool)).toEqual(
      Array.from({ length: 112 }, (_, i) => {
        const h = 1 + levelAt(i, 112) * 27;
        return `${i * 2.5 + 1} ${36 - h}v${2 * h}`;
      }),
    );
    expect(bars(strip)).toEqual(
      Array.from({ length: 280 }, (_, i) => {
        const h = 1 + Math.round(26 * levelAt(i, 280));
        return `${i * 3 + 1} ${30 - h}v${2 * h}`;
      }),
    );
  });
});
