import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { minify } from '@swc/core';
import { rollup, type OutputBundle, type OutputChunk } from 'rollup';
import { transformWithEsbuild, type Plugin } from 'vite';
import { linkPublicDecoder, type PublicMediaEntries } from './publicDecoder';

async function compactScript(name: 'editor' | 'decoder', source: string, input: string) {
  // Lower syntax to the same Safari floor before compressing the linked
  // graph. Keep license notices separate from the code being optimized.
  const lowered = await transformWithEsbuild(source, input, {
    target: ['es2020', 'safari14'], sourcemap: false, legalComments: 'external',
  });
  const compact = await minify(lowered.code, {
    module: true, ecma: 2020, safari10: true, compress: { passes: 2 }, mangle: true,
  });
  const code = compact.code + '\n' + (lowered.legalComments ?? '');
  const hash = createHash('sha256').update(code).digest('hex').slice(0, 16);
  return { fileName: `assets/preview-${name}-${hash}.js`, code };
}

async function prepareDecoder(bundle: OutputBundle, entries: PublicMediaEntries, reader: string) {
  const media = bundle[entries.media];
  const input = bundle[reader];
  if (media?.type !== 'chunk' || input?.type !== 'chunk') throw new Error('Missing media input or decoder');
  const linked = await linkPublicDecoder(media, input);
  const asset = await compactScript('decoder', linked.code, entries.media);
  return { asset, bridge: linked.bridge(entries.loader, asset.fileName) };
}

/**
 * A failed ES module can remain failed for the lifetime of the tab (even a
 * successful fetch of the entry cannot repair a missing transitive import).
 * Give the public editor an independent entry. Native previews need no
 * further scripts. Reuse the already mounted shell's React and journey contexts.
 */
export async function packPublicEditor(bundle: OutputBundle, entries?: PublicMediaEntries) {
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

  if (entries) visit(entries.loader, local);
  const split = entries && await prepareDecoder(bundle, entries, entry('vendor-media-input'));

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
        if (split && id === entries?.media) return split.bridge;
        const chunk = bundle[id];
        if (chunk?.type !== 'chunk') throw new Error(`Missing editor dependency: ${id}`);
        // Clip volume and inspector helpers use the same twelve descriptors
        // as the public renderer. Keep installed-only metadata in the app.
        if (chunk.name === 'editor-catalog') {
          return `export * from "./${posix.basename(entry('public-catalog'))}";`;
        }
        // Vite can hoist the decoder's transitive imports onto the editor.
        // Its reader now initializes inside the independent decoder module.
        if (split && chunk.name === 'vendor-media-input') return '';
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
    const result = await compactScript('editor', chunk.code, input);
    return { ...result, styles: [...styles], decoder: split?.asset };
  } finally {
    await build.close();
  }
}

export function createPublicEditorPlugin(): Plugin {
  let media: string;
  let loader: string;
  return {
    name: 'astrid-public-editor',
    apply: 'build',
    buildStart() {
      // Preserve actual export names for relinking. Only the packed editor
      // substitutes the adapter. Split and installed editors still import
      // @remotion/media directly, including audio and render paths.
      media = this.emitFile({ type: 'chunk', id: '@remotion/media', name: 'remotion-media', preserveSignature: 'strict' });
      loader = this.emitFile({
        type: 'chunk', id: '@/tools/video-editor/compositions/createPublicPreviewDecoder.tsx',
        name: 'public-decoder-loader', preserveSignature: 'strict',
      });
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const html = bundle['index.html'];
        if (html?.type !== 'asset' || typeof html.source !== 'string') return;
        const editor = await packPublicEditor(bundle, {
          media: this.getFileName(media), loader: this.getFileName(loader),
        });
        if (editor.decoder) {
          this.emitFile({ type: 'asset', source: editor.decoder.code, fileName: editor.decoder.fileName });
        }
        this.emitFile({ type: 'asset', source: editor.code, fileName: editor.fileName });
        // A hint, not a preload. Direct visits to Vision must not fetch the editor.
        const urls = [editor.fileName, ...editor.styles].map(file => '/' + file).join(' ');
        html.source = html.source.replace('</head>', `<meta name="astrid-editor" content="${urls}">\n  </head>`);
      },
    },
  };
}
