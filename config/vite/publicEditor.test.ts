// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { OutputBundle, OutputChunk } from 'rollup';
import { parseAst } from 'rollup/parseAst';
import { describe, expect, it } from 'vitest';
import { packPublicEditor } from './publicEditor';

function fixture(splitHome: boolean) {
  const bundle: OutputBundle = {};
  function add(name: string, code: string, imports: string[] = []) {
    const fileName = `assets/${name}.js`;
    bundle[fileName] = {
      type: 'chunk', name, fileName, code,
      imports: imports.map(id => `assets/${id}.js`),
      viteMetadata: { importedCss: new Set([`assets/${name}.css`]), importedAssets: new Set() },
    } as OutputChunk;
  }
  add('publicBootstrap', '', splitHome ? [] : ['journey']);
  if (splitHome) add('PublicAstridShell', '', ['journey']);
  add('journey', 'export const context = Symbol("duplicate context")');
  add('PublicAstridMountedEditor', `
    import { context } from "./journey.js";
    export const PublicAstridMountedEditor = {
      context,
      chat: () => import("./PublicAstridScriptedConversation.js"),
      export: () => import("./exporter.js"),
    };
    export const preparePublicAstridEditor = () => context;
  `, ['journey']);
  add('PropertiesPanelBody', 'export const PropertiesPanelBody = "inspector"');
  add('PublicAstridScriptedConversation', 'export const PublicAstridScriptedConversation = "conversation body"');
  add('public-example', 'export const example = "opening example"');
  add('exporter', 'export const exporter = "unused exporter"');
  return { bundle, add };
}

describe('packed public editor', () => {
  it('only drops the settings initializer when the editor uses none of its exports', async () => {
    const { bundle, add } = fixture(true);
    const editor = bundle['assets/PublicAstridMountedEditor.js'] as OutputChunk;
    for (const name of ['vendor-extension-settings', 'another-module']) {
      add(name, `export const service = globalThis.initialize("${name} initializer");`);
      editor.imports.push(`assets/${name}.js`);
    }
    editor.code += `
      import { service } from "./vendor-extension-settings.js";
      import "./another-module.js";
    `;
    const unused = await packPublicEditor(bundle);
    expect(unused.code).not.toContain('vendor-extension-settings initializer');
    expect(unused.code).toContain('another-module initializer');
    editor.code += 'PublicAstridMountedEditor.service = service;';
    expect((await packPublicEditor(bundle)).code).toContain('vendor-extension-settings initializer');
  });

  it('links shared clip helpers to the public host catalog without changing the installed catalog', async () => {
    const { bundle, add } = fixture(true);
    add('editor-catalog', 'export const entries = ["public", "installed-only"];');
    add('public-catalog', 'export const entries = ["public-only"];');
    const main = bundle['assets/PublicAstridMountedEditor.js'] as OutputChunk;
    main.imports.push('assets/editor-catalog.js', 'assets/public-catalog.js');
    main.code += `
      import {entries as clips} from "./editor-catalog.js";
      import {entries as host} from "./public-catalog.js";
      Object.assign(PublicAstridMountedEditor, {clips, host});
    `;
    const { code } = await packPublicEditor(bundle);
    expect(code).not.toContain('installed-only');
    expect(code.match(/public-only/g)).toHaveLength(1);
    expect((bundle['assets/editor-catalog.js'] as OutputChunk).code).toContain('installed-only');
  });

  it('keeps WebCodecs out of the initial script and binds it to the same runtime on demand', async () => {
    const { bundle, add } = fixture(true);
    add('player', 'export const context = Symbol("player context")');
    add('vendor-media-input', '/*! @license decoder fixture */ export const reader = "heavy WebCodecs reader";');
    add('media', `
      import {context} from "./player.js";
      import {reader} from "./vendor-media-input.js";
      export const Video = () => ({context, reader});
      export const Audio = () => context;
    `, ['player', 'vendor-media-input']);
    add('loader', `
      export const createPublicPreviewDecoder = load => ({
        Video: () => load(0).then(m => m.Video()),
        Audio: () => load(1).then(m => m.Audio())
      });
    `);
    const main = bundle['assets/PublicAstridMountedEditor.js'] as OutputChunk;
    main.imports.push('assets/media.js', 'assets/vendor-media-input.js', 'assets/player.js');
    // Vite also hoists a side-effect import of the transitive dependency.
    main.code += `
      import {Audio, Video} from "./media.js";
      import "./vendor-media-input.js";
      import {context as player} from "./player.js";
      Object.assign(PublicAstridMountedEditor, {Audio, Video, player});
    `;
    const pack = () => packPublicEditor(bundle, { media: 'assets/media.js', loader: 'assets/loader.js' });
    const first = await pack();
    expect(first.code).not.toContain('heavy WebCodecs reader');
    expect(first.code).toContain('player context');
    expect(first.code).toContain('preview-decoder-');
    expect(first.decoder?.code).toContain('heavy WebCodecs reader');
    expect(first.decoder?.code).toContain('@license decoder fixture');
    expect(first.decoder?.code).not.toContain('player context');
    expect(first.decoder?.fileName).toMatch(/^assets\/preview-decoder-[a-f0-9]{16}\.js$/);
    const dir = await mkdtemp(join(tmpdir(), 'public-decoder-'));
    try {
      if (!first.decoder) throw new Error('Missing generated decoder');
      const entry = join(dir, basename(first.fileName));
      await Promise.all([
        writeFile(join(dir, 'package.json'), '{"type":"module"}'),
        writeFile(join(dir, 'journey.js'), 'export const context = Symbol("journey")'),
        writeFile(join(dir, basename(first.decoder.fileName)), first.decoder.code),
        writeFile(entry, first.code),
      ]);
      for (const suffix of ['', '?retry=1']) {
        const {PublicAstridMountedEditor: mounted} = await import(/* @vite-ignore */ pathToFileURL(entry).href + suffix);
        expect(await mounted.Video()).toEqual({ context: mounted.player, reader: 'heavy WebCodecs reader' });
        expect(await mounted.Audio()).toBe(mounted.player);
      }
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
    const again = await pack();
    expect(again.fileName).toBe(first.fileName);
    expect(again.decoder).toEqual(first.decoder);
    const input = bundle['assets/vendor-media-input.js'] as OutputChunk;
    input.code += 'globalThis.registerNewCodec();';
    const changed = await pack();
    expect(changed.decoder?.fileName).not.toBe(first.decoder?.fileName);
    expect(changed.fileName).not.toBe(first.fileName);
  });

  it('retains legal notices when compressing the linked preview', async () => {
    const { bundle } = fixture(true);
    const panel = bundle['assets/PropertiesPanelBody.js'] as OutputChunk;
    panel.code = '/*! @license public preview fixture */\n' + panel.code;
    const { code } = await packPublicEditor(bundle);
    expect(code.match(/@license public preview fixture/g)).toHaveLength(1);
  });

  it.each([true, false])('reuses the mounted journey and packs the inspector and opening data (split Home %s)', async splitHome => {
    const { code, styles } = await packPublicEditor(fixture(splitHome).bundle);
    const { body } = parseAst(code);
    expect(body.flatMap(node => node.type === 'ImportDeclaration' ? [node.source.value] : []))
      .toEqual(['./journey.js']);
    expect(body.flatMap(node => node.type === 'ExportNamedDeclaration'
      ? node.specifiers.map(({ exported }) => exported.type === 'Identifier' ? exported.name : exported.value)
      : []).sort()).toEqual([
      'PropertiesPanelBody', 'PublicAstridMountedEditor', 'PublicAstridScriptedConversation',
      'example', 'preparePublicAstridEditor',
    ]);
    expect(code).not.toContain('duplicate context');
    expect(code).toContain('conversation body');
    expect(code).toContain('./exporter.js');
    expect(code).not.toContain('unused exporter');
    expect(styles.sort()).toEqual([
      'assets/PropertiesPanelBody.css',
      'assets/PublicAstridMountedEditor.css',
      'assets/PublicAstridScriptedConversation.css',
      'assets/public-example.css',
    ]);
  });
});
