// @vitest-environment node
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPublicCompressionPlugin } from './publicCompression';

const shell = 'assets/publicBootstrap-aBCd321_.js';
const css = 'assets/publicBootstrap-h7JCOkdq.css';
const shared = 'assets/vendor-react-jIQ2ptk6.js';
const workspace = 'assets/workspace-NFpMvhQP.js';
const decoder = 'assets/preview-decoder-d3c0d3d4d3c0d3d4.js';
const editor = 'assets/preview-editor-4e9b82ba919817a3.js';

describe('public asset compression', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'public-compression-'));
    await mkdir(path.join(dir, 'assets'));
  });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('encodes the final public files including CSS and packed editor but skips unrelated dynamic chunks', async () => {
    const source = 'const sample = "abc";\n'.repeat(300) + '//# sourceMappingURL=sample.map';
    const files = [shell, css, shared, workspace, editor, decoder];
    await Promise.all(files.map(file => writeFile(path.join(dir, file), source)));
    const bundle = {
      [shell]: { type: 'chunk', name: 'publicBootstrap', fileName: shell, imports: [shared],
        dynamicImports: [workspace], viteMetadata: { importedCss: new Set([css]) } },
      [shared]: { type: 'chunk', name: 'vendor-react', fileName: shared, imports: [] },
      [workspace]: { type: 'chunk', name: 'workspace', fileName: workspace, imports: [] },
      [css]: { type: 'asset', fileName: css },
      [decoder]: { type: 'asset', fileName: decoder },
      [editor]: { type: 'asset', fileName: editor },
    };
    const write = createPublicCompressionPlugin().writeBundle as (options: { dir: string }, items: unknown) => Promise<void>;
    await write({ dir }, bundle);
    for (const file of [shell, css, shared, editor, decoder]) {
      const encoded = await readFile(path.join(dir, file + '.br'));
      expect(brotliDecompressSync(encoded).toString()).toBe(source);
    }
    expect(await readdir(path.join(dir, 'assets'))).not.toContain(path.basename(workspace) + '.br');
  });

  it('keeps queries and delegates to Vite for both representations and non-negotiated requests', async () => {
    await writeFile(path.join(dir, editor + '.br'), 'compressed');
    const use = vi.fn();
    const configure = createPublicCompressionPlugin().configurePreviewServer;
    if (typeof configure !== 'function') throw new Error('Missing preview plugin');
    await configure({ config: { root: dir, build: { outDir: '.' } }, middlewares: { use } } as never);
    const middleware = use.mock.calls[0][0];
    const request = (url: string, value: string, method = 'GET', range?: string) => {
      const req = { url, method, headers: { 'accept-encoding': value, range } };
      const appendHeader = vi.fn();
      const next = vi.fn();
      middleware(req, { appendHeader }, next);
      expect(next).toHaveBeenCalledOnce();
      return { url: req.url, vary: appendHeader.mock.calls };
    };
    const url = '/' + editor + '?retry=1';
    const vary = [['Vary', 'Accept-Encoding']];
    expect(request(url, 'gzip, deflate, br, zstd')).toEqual({ url: '/' + editor + '.br?retry=1', vary });
    expect(request(url, 'BR;q=1.0', 'HEAD').url).toBe('/' + editor + '.br?retry=1');
    for (const header of ['gzip', 'gzip, br;q=0', 'br;q=0.25, gzip', '*', '']) {
      expect(request(url, header)).toEqual({ url, vary });
    }
    expect(request(url, 'br', 'GET', 'bytes=0-1').url).toBe(url);
    expect(request(url, 'br', 'POST')).toEqual({ url, vary: [] });
    expect(request('/' + workspace, 'br')).toEqual({ url: '/' + workspace, vary: [] });
    expect(request('/vision', 'br')).toEqual({ url: '/vision', vary: [] });
  });
});
