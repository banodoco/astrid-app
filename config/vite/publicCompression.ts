import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import type { OutputBundle } from 'rollup';
import type { Plugin } from 'vite';

const compress = promisify(brotliCompress);
const hashedText = /^assets\/[\w.-]+-[\w-]{8,}\.(?:js|css)$/;

/** Only the public entries, their static dependencies and Home's editor and decoder.
 * A full workspace build has hundreds of unrelated dynamic chunks. */
function publicAssets(bundle: OutputBundle) {
  const files = new Set<string>();
  const visit = (name: string) => {
    if (files.has(name) || !hashedText.test(name)) return;
    const item = bundle[name];
    if (!item) return;
    files.add(name);
    if (item.type !== 'chunk') return;
    item.imports.forEach(visit);
    item.viteMetadata?.importedCss.forEach(visit);
  };
  for (const item of Object.values(bundle)) {
    const entry = item.type === 'chunk' && (['publicBootstrap', 'PublicAstridShell', 'PublicAstridVision'].includes(item.name)
      || (item.isEntry && item.name === 'index'));
    if (entry || /^assets\/preview-(editor|decoder)-/.test(item.fileName)) visit(item.fileName);
  }
  return files;
}

/** Vite preview serves the hosted build. Let its existing static handler
 * supply the MIME type, encoding and validator for the selected .br file.
 * A missing variant or a lower preference for Brotli keeps Vite's normal
 * negotiation, including gzip for older clients. */
export function createPublicCompressionPlugin(): Plugin {
  return {
    name: 'astrid-public-compression',
    async writeBundle({ dir }, bundle) {
      if (!dir) return;
      // Read final files, including Rollup's source map references.
      await Promise.all([...publicAssets(bundle)].map(async name => {
        const file = path.join(dir, name);
        const data = await readFile(file);
        if (data.length < 4096) return;
        // Spend the extra compression time once, at build time. These
        // immutable JS and CSS files are on every cold visit's critical path.
        const encoded = await compress(data, { params: {
          [constants.BROTLI_PARAM_QUALITY]: 11,
          [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        } });
        await writeFile(file + '.br', encoded);
      }));
    },
    async configurePreviewServer(server) {
      const { root, build } = server.config;
      const assets = await readdir(path.resolve(root, build.outDir, 'assets')).catch(() => []);
      const variants = new Set(assets.filter(file => file.endsWith('.br'))
        .map(file => 'assets/' + file.slice(0, -3)).filter(file => hashedText.test(file)));
      server.middlewares.use((request, response, next) => {
        const url = request.url ?? '';
        const [pathname] = url.split('?', 1);
        if (pathname.startsWith('/') && variants.has(pathname.slice(1)) && (request.method === 'GET' || request.method === 'HEAD')) {
          response.appendHeader('Vary', 'Accept-Encoding');
          const accepts = request.headers['accept-encoding'] ?? '';
          if (!request.headers.range && accepts.split(',').some(token => /^\s*br\s*(?:;\s*q=1(?:\.0{0,3})?\s*)?$/i.test(token))) {
            request.url = pathname + '.br' + url.slice(pathname.length);
          }
        }
        next();
      });
    },
  };
}
