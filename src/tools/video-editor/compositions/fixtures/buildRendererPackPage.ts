/** Build the real editor surface against an ordinary generated source catalog. */
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

export async function buildRendererPackPage(app: string, source: string, root: string): Promise<string> {
  const dist = path.join(root, 'dist');
  await writeFile(path.join(root, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>');
  await writeFile(path.join(root, 'entry.tsx'), `import ${JSON.stringify(path.join(app, 'src/tools/video-editor/compositions/fixtures/rendererPackPage.tsx'))};`);
  const aliases = {
    '@': path.join(app, 'src'), '@astrid/editor-sdk': path.join(app, 'src/sdk/index.ts'),
    '@astrid': path.join(source, 'astrid'),
    '@astrid-rendering/shared': path.join(source, 'astrid/packs/rendering/shared'),
    react: path.join(app, 'node_modules/react'), 'react-dom': path.join(app, 'node_modules/react-dom'),
    remotion: path.join(app, 'node_modules/remotion'), '@remotion/player': path.join(app, 'node_modules/@remotion/player'),
    '@remotion/layout-utils': path.join(app, 'node_modules/@remotion/layout-utils'), '@remotion/media': path.join(app, 'node_modules/@remotion/media'),
    '@workspace-effects': path.join(app, 'vendor/banodoco-effects'), '@workspace-animations': path.join(app, 'vendor/banodoco-animations'),
    '@workspace-transitions': path.join(app, 'vendor/banodoco-transitions'),
  };
  const build = path.join(root, 'build.mts');
  await writeFile(build, `import {build} from ${JSON.stringify(path.join(app, 'node_modules/vite/dist/node/index.js'))};
await build({configFile:false,root:${JSON.stringify(root)},publicDir:false,logLevel:'error',esbuild:{jsx:'automatic'},
resolve:{alias:${JSON.stringify(aliases)},dedupe:['react','react-dom','remotion']},build:{outDir:${JSON.stringify(dist)},target:'esnext',minify:false}});`);
  await promisify(execFile)(process.execPath, ['--import', path.join(app, 'node_modules/tsx/dist/loader.mjs'), build], { maxBuffer: 2_000_000 });
  return dist;
}
