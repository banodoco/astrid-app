// @vitest-environment node
import { runInNewContext } from 'node:vm';
import type { OutputBundle } from 'rollup';
import { describe, expect, it } from 'vitest';
import { publicHints } from './publicHints';

function preload(pathname: string, fonts: string[] = []) {
  const chunks = [
    ['publicBootstrap', 'base', ['common']],
    ['PublicAstridShell', 'home', ['common', 'index']],
    ['PublicAstridVision', 'vision', ['common', 'markdown']],
    ['vendor', 'common', []],
    ['markdown', 'markdown', []],
    ['index', 'index', []],
    ['PublicAstridMountedEditor', 'editor', []],
  ] as const;
  const bundle = Object.fromEntries(chunks.flatMap(([name, file, imports]) => [
    [`assets/${file}.js`, {
      type: 'chunk', name, fileName: `assets/${file}.js`, isEntry: name === 'index',
      imports: imports.map(id => `assets/${id}.js`), dynamicImports: ['assets/editor.js'],
      viteMetadata: { importedCss: new Set([`assets/${file}.css`]) },
    }],
    [`assets/${file}.css`, { type: 'asset', fileName: `assets/${file}.css` }],
  ])) as OutputBundle;
  for (const font of fonts) {
    const fileName = 'assets/' + font;
    bundle[fileName] = { type: 'asset', fileName } as OutputBundle[string];
  }
  const links: { href: string; as: string; rel: string; crossOrigin: string }[] = [];
  runInNewContext(publicHints(bundle).slice('<script>'.length, -'</script>'.length), {
    location: { pathname },
    document: { createElement: () => ({}), head: { appendChild: (node: typeof links[number]) => links.push(node) } },
  });
  return links;
}

describe('public preload hints', () => {
  it('only warms the public text faces used above the fold, matching the CORS font request', () => {
    const primary = 'Inter-Regular-Public-a1.woff2';
    const home = ['Inter-Medium-Public-b2.woff2', 'Inter-Bold-Public-c3.woff2'];
    const fonts = [primary, ...home, 'Inter-Regular-d4.woff2', 'Other.woff2'];
    const getFonts = (path: string) => preload(path, fonts).filter(link => link.as === 'font');
    const hint = (name: string) => ({ href: '/assets/' + name, rel: 'preload', as: 'font', crossOrigin: '' });
    expect(getFonts('/')).toEqual([]);
    expect(getFonts('/vision')).toEqual([hint(primary)]);
    expect(getFonts('/home')).toEqual([primary, ...home].map(hint));
  });
  it.each(['/', '/vision.html', '/tools/video-editor', '/home/'])('leaves %s to the classifier', path => {
    expect(preload(path)).toEqual([]);
  });
  it.each([
    ['/home', ['base', 'home', 'common']],
    ['/vision', ['base', 'vision', 'common', 'markdown']],
  ] as const)('only warms the static graph of %s once', (path, names) => {
    const links = preload(path);
    expect(links).toHaveLength(names.length * 2);
    for (const name of names) {
      expect(links).toContainEqual({ href: `/assets/${name}.js`, rel: 'modulepreload', as: 'script', crossOrigin: '' });
      expect(links).toContainEqual({ href: `/assets/${name}.css`, rel: 'preload', as: 'style', crossOrigin: '' });
    }
  });
});
