import { posix } from 'node:path';
import { rollup, type OutputChunk } from 'rollup';

export interface PublicMediaEntries {
  media: string;
  loader: string;
}

/**
 * Link the real decoder and its reader without bundling a second React or
 * Remotion. A static import back to the editor would bind a retried entry
 * (?retry=...) to the old module's contexts. Pass the current entry's
 * namespaces to an ordinary module factory instead.
 */
export async function linkPublicDecoder(media: OutputChunk, reader: OutputChunk) {
  if (!media.imports.includes(reader.fileName) || reader.imports.length) {
    throw new Error('Public decoder needs an independent media input chunk');
  }
  const sources = media.imports.filter(file => file !== reader.fileName);
  const names = sources.map((_, index) => `runtime${index}`);
  const runtime = sources.map(file => './' + posix.basename(file));
  const globals = Object.fromEntries(runtime.map((source, i) => [source, names[i]]));
  const build = await rollup({
    input: media.fileName,
    plugins: [{
      name: 'public-decoder-graph',
      resolveId(source, importer) {
        if (!importer) return media.fileName;
        return source === './' + posix.basename(reader.fileName)
          ? reader.fileName : { id: source, external: true };
      },
      load(id) {
        return id === media.fileName ? media.code : reader.code;
      },
    }],
  });
  try {
    const { output: [chunk] } = await build.generate({ format: 'iife', name: 'media', globals });
    return {
      code: `export function bindDecoder(${names.join(',')}) {\n${chunk.code}\nreturn media; }`,
      bridge(loader: string, decoder: string) {
        const imports = runtime.map((source, i) => `import * as ${names[i]} from "${source}";`);
        // Passing whole namespaces would retain the entire Remotion API in
        // the first script. Keep the imports used by this decoder build.
        const bindings = runtime.map((source, i) => {
          const keys = chunk.importedBindings[source];
          if (!keys || keys.includes('*')) return names[i];
          return '{' + keys.map(key => `${key}: ${names[i]}.${key}`).join(',') + '}';
        });
        return `
          import {createPublicPreviewDecoder} from "./${posix.basename(loader)}";
          ${imports.join('\n')}
          export const {Audio, Video} = createPublicPreviewDecoder(async attempt => {
            const url = new URL("./${posix.basename(decoder)}", import.meta.url);
            url.search = new URL(import.meta.url).search;
            if (attempt) url.searchParams.set("clip", String(attempt));
            const module = await import(url.href);
            return module.bindDecoder(${bindings.join(',')});
          });
        `;
      },
    };
  } finally {
    await build.close();
  }
}
