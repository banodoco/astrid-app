// @vitest-environment node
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
