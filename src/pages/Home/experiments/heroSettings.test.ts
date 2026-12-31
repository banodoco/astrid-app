import { describe, expect, it } from 'vitest';
import { decode, encode, original, presetFor, presets, type Settings } from './heroSettings';

describe('hero experiments', () => {
  it('starts on the unchanged page and recognizes each named mix by value', () => {
    expect(decode('')).toEqual(original);
    expect(encode(original)).toBe('');
    for (const [name, mix] of Object.entries(presets)) {
      expect(presetFor(decode(encode(mix)))).toBe(name);
    }
    expect(presets.Subdued).toMatchObject({
      chrome: 80, text: 45, timeline: 'Single', chat: 'Current', messages: 'Normal',
      messageOpacity: 62, bubble: 'Muted', output: 'Large', descriptions: 'On hover',
    });
    expect(presets.Illustrative).toMatchObject({ type: 'Abstract lines', chat: 'Minimal', descriptions: 'Hidden' });
  });

  it('shares all layers together including zero opacity and disabled switches', () => {
    const mix: Settings = {
      ...presets.Illustrative, text: 0, chrome: 72, inspector: false, timeline: 'Both',
      messages: 'Hidden', messageOpacity: 32, bubble: 'Neutral', chat: 'Short', output: 'Large',
      descriptions: 'On hover', background: 'Translucent', lines: false,
      cards: false, illustrations: false, dim: true, restore: true,
    };
    expect(presetFor(mix)).toBeUndefined();
    expect(decode(encode(mix))).toEqual(mix);
  });

  it('ignores unknown controls and invalid values in old or hand-edited links', () => {
    expect(decode('text=-20&chrome=129&messageOpacity=130&cards=no&messages=Invisible&chat=Short&extra=yes'))
      .toEqual({ ...original, chrome: 100, chat: 'Short' });
  });
});
