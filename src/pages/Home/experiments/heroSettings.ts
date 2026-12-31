// The control vocabulary is also the allowlist for a copied comparison URL.
export const options = {
  type: ['Normal', 'Blurred', 'Abstract lines', 'Hidden'],
  timeline: ['Labels', 'Single', 'Thumbnails', 'Both'],
  chat: ['Current', 'Short', 'Minimal'],
  bubble: ['Original', 'Muted', 'Neutral'],
  messages: ['Normal', 'Abstract lines', 'Hidden'],
  output: ['Current', 'Large', 'Dominant'],
  descriptions: ['Visible', 'On hover', 'Hidden'],
  background: ['Solid', 'Translucent', 'None'],
} as const;

export type Choice = keyof typeof options;
export type Toggle = 'inspector' | 'illustrations' | 'lines' | 'cards' | 'restore' | 'dim';
export type Settings = { [K in Choice]: typeof options[K][number] }
  & Record<Toggle, boolean> & { text: number; chrome: number; messageOpacity: number };

export const original: Settings = {
  text: 100, type: 'Normal', chrome: 100, timeline: 'Labels', inspector: true,
  chat: 'Current', bubble: 'Original', messages: 'Normal', messageOpacity: 100, output: 'Current',
  cards: true, illustrations: true, descriptions: 'Visible', lines: true, background: 'Solid',
  restore: false, dim: false,
};

export const presets: Record<string, Settings> = {
  Authentic: original,
  Subdued: {
    ...original, text: 45, chrome: 80, timeline: 'Single',
    bubble: 'Muted', messageOpacity: 62, output: 'Large', descriptions: 'On hover',
  },
  Illustrative: {
    ...original, type: 'Abstract lines', timeline: 'Thumbnails',
    chat: 'Minimal', bubble: 'Muted', messages: 'Abstract lines', output: 'Dominant', descriptions: 'Hidden',
  },
};
export const defaultHero = presets.Subdued;

const keys = Object.keys(original) as (keyof Settings)[];
export function presetFor(settings: Settings) {
  return Object.keys(presets).find(name => keys.every(key => presets[name][key] === settings[key]));
}

// Named fields allow missing options to keep their defaults when sharing a mix.
export function encode(settings: Settings) {
  const params = new URLSearchParams();
  for (const key of keys) {
    if (settings[key] !== original[key]) params.set(key, String(settings[key]));
  }
  return params.toString();
}

export function decode(value: string) {
  const fields = new URLSearchParams(value);
  const settings = { ...original };
  for (const key of keys) {
    const field = fields.get(key);
    if (!field) continue;
    if (key === 'text' || key === 'chrome' || key === 'messageOpacity') {
      if (/^\d{1,3}$/.test(field)) settings[key] = Math.min(100, Number(field));
    } else if (typeof original[key] === 'boolean') {
      if (field === 'true' || field === 'false') settings[key as Toggle] = field === 'true';
    } else if (options[key as Choice].some(item => item === field)) {
      Object.assign(settings, { [key]: field });
    }
  }
  return settings;
}

export const exchanges = {
  Short: { request: 'Let the ending breathe a little.', reply: 'I’ve extended the final shot.' },
  Minimal: { request: 'Hold the ending.', reply: 'Done.' },
};
