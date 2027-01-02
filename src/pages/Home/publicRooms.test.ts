// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { preloadVisibleContent } from './publicRooms';

const editor = '/assets/preview-editor-1234567890abcdef.js';
const hint = document.createElement('meta');
hint.name = 'astrid-editor';
let compact = true;

function preload(path: string) {
  history.replaceState(null, '', path);
  preloadVisibleContent();
  return document.head.querySelector<HTMLLinkElement>('link[rel$="preload"]');
}

beforeEach(() => {
  compact = true;
  vi.stubGlobal('fetch', undefined);
  hint.content = editor + ' /assets/panels-abcd1234.css';
  document.head.append(hint);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: compact } as MediaQueryList));
  vi.stubGlobal('WebGL2RenderingContext', class {});
  vi.stubGlobal('DecompressionStream', class {});
});

afterEach(() => {
  hint.remove();
  document.head.querySelectorAll('link[rel$="preload"]').forEach(node => node.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('public first-visit payload', () => {
  it('only accepts the packaged same-origin Home editor', () => {
    const link = preload('/home');
    expect(link?.getAttribute('href')).toBe(editor);
    expect(link?.rel).toBe('modulepreload');
    link?.remove();
    hint.content = 'https://other.invalid' + editor;
    expect(preload('/home')).toBeNull();
  });
  it('starts a CORS-matched mesh request on compact Vision', () => {
    const link = preload('/vision');
    expect(link?.as).toBe('fetch');
    expect(link?.crossOrigin).toBe('anonymous');
    expect(link?.href).toContain('mobile-planet-packed.bin');
  });
  it('skips desktop, anchored, unsupported, offline and hidden entries', () => {
    compact = false;
    expect(preload('/vision')).toBeNull();
    compact = true;
    expect(preload('/vision#roadmap')).toBeNull();
    vi.stubGlobal('DecompressionStream', class { constructor() { throw new Error('unsupported'); } });
    expect(preload('/vision')).toBeNull();
    vi.stubGlobal('WebGL2RenderingContext', undefined);
    vi.stubGlobal('DecompressionStream', class {});
    expect(preload('/vision')).toBeNull();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(preload('/home')).toBeNull();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    expect(preload('/home')).toBeNull();
  });
  it.each([{ saveData: true }, { effectiveType: 'slow-2g' }, { effectiveType: '2g' }])(
    'leaves both payloads to their mounted owners on %o', connection => {
      vi.stubGlobal('navigator', { onLine: true, connection });
      expect(preload('/vision')).toBeNull();
      expect(preload('/home')).toBeNull();
    });
});
