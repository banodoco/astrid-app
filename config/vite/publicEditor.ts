import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { minify } from '@swc/core';
import { rollup, type OutputBundle, type OutputChunk } from 'rollup';
import { transformWithEsbuild, type Plugin } from 'vite';

/**
 * A failed ES module can remain failed for the lifetime of the tab (even a
 * successful fetch of the entry cannot repair a missing transitive import).
 * Give the public editor an independent lazy entry with no additional script
 * requests, reusing the already mounted shell's React and journey contexts.
 */
export async function packPublicEditor(bundle: OutputBundle) {
  const chunks = Object.values(bundle).filter((item): item is OutputChunk => item.type === 'chunk');
  const entry = (name: string) => {
    const chunk = chunks.find(c => c.name === name);
    if (!chunk) throw new Error(`Missing public editor entry: ${name}`);
    return chunk.fileName;
  };
  const shared = new Set<string>();
  const styles = new Set<string>();
  const visit = (name: string, visited: Set<string>) => {
    const chunk = bundle[name];
    if (visited.has(name) || chunk?.type !== 'chunk') return;
    visited.add(name);
    chunk.imports.forEach(id => visit(id, visited));
    if (!shared.has(name)) chunk.viteMetadata?.importedCss.forEach(css => styles.add(css));
  };
  visit(entry('publicBootstrap'), shared);
  // Home has already mounted this graph when it requests the editor. Reuse
  // its React contexts even when Vision and Home have separate lazy entries.
  const shell = chunks.find(chunk => chunk.name === 'PublicAstridShell');
  if (shell) visit(shell.fileName, shared);
  const local = new Set(shared);
  const editor = entry('PublicAstridMountedEditor');
  const inspector = entry('PropertiesPanelBody');
  const conversation = entry('PublicAstridScriptedConversation');
  const example = entry('public-example');
  [editor, example, inspector, conversation].forEach(id => visit(id, local));

  // Work from this build's actual ES modules. Keep unrelated on-demand imports
  // (exporters, codecs, etc.) external, just as in the main editor.
  const input = 'assets/public-editor-entry.js';
  const build = await rollup({
    input,
    plugins: [{
      name: 'public-editor-graph',
      resolveId(source, importer) {
        if (!importer) return input;
        const id = posix.join(posix.dirname(importer), source);
        return local.has(id) && !shared.has(id) ? id : { id: source, external: true };
      },
      load(id) {
        if (id === input) return `export { PublicAstridMountedEditor, preparePublicAstridEditor } from "./${posix.basename(editor)}";
          export { PropertiesPanelBody } from "./${posix.basename(inspector)}";
          export { PublicAstridScriptedConversation } from "./${posix.basename(conversation)}";
          export { example } from "./${posix.basename(example)}";`;
        const chunk = bundle[id];
        if (chunk?.type !== 'chunk') throw new Error(`Missing editor dependency: ${id}`);
        // Settings validation has no registration side effects. Let Rollup
        // drop its CommonJS initialization only when no export is in use.
        if (chunk.name === 'vendor-extension-settings') {
          return { code: chunk.code, moduleSideEffects: false };
        }
        return chunk.code;
      },
    }],
  });
  try {
    const { output: [chunk] } = await build.generate({ format: 'es', inlineDynamicImports: true });
    // Lower syntax to the same Safari floor before compressing the linked
    // graph. Keep license notices separate from the code being optimized.
    const lowered = await transformWithEsbuild(chunk.code, input, {
      target: ['es2020', 'safari14'], sourcemap: false, legalComments: 'external',
    });
    const compact = await minify(lowered.code, {
      module: true, ecma: 2020, safari10: true, compress: { passes: 2 }, mangle: true,
    });
    const code = compact.code + '\n' + (lowered.legalComments ?? '');
    const hash = createHash('sha256').update(code).digest('hex').slice(0, 16);
    return { fileName: `assets/preview-editor-${hash}.js`, code, styles: [...styles] };
  } finally {
    await build.close();
  }
}

export function createPublicEditorPlugin(): Plugin {
  return {
    name: 'astrid-public-editor',
    apply: 'build',
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const html = bundle['index.html'];
        if (html?.type !== 'asset' || typeof html.source !== 'string') return;
        const editor = await packPublicEditor(bundle);
        this.emitFile({ type: 'asset', source: editor.code, fileName: editor.fileName });
        // A hint, not a preload. Direct visits to Vision must not fetch the editor.
        const urls = [editor.fileName, ...editor.styles].map(file => '/' + file).join(' ');
        html.source = html.source.replace('</head>', `<meta name="astrid-editor" content="${urls}">\n  </head>`);
      },
    },
  };
}
