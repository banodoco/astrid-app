import type { OutputBundle, OutputChunk } from 'rollup';
import type { Plugin } from 'vite';

/**
 * The HTML also serves the workspace and installer. Only /home and /vision
 * unconditionally belong to the site. Leave / to the normal entry classifier
 * (including its stored preference and the local launcher witness).
 */
export function publicHints(bundle: OutputBundle) {
  const chunks = Object.values(bundle).filter((item): item is OutputChunk => item.type === 'chunk');
  const assets = (room: string) => {
    const files = new Set<string>();
    const visit = (name: string) => {
      if (files.has(name) || !/^assets\/[\w.-]+\.(js|css)$/.test(name)) return;
      const item = bundle[name];
      if (!item || (item.type === 'chunk' && item.isEntry)) return;
      files.add(name);
      if (item.type !== 'chunk') return;
      item.imports.forEach(visit);
      item.viteMetadata?.importedCss.forEach(visit);
    };
    for (const chunk of chunks) {
      if (chunk.name === 'publicBootstrap' || chunk.name === room) visit(chunk.fileName);
    }
    // These small, same-origin subsets are otherwise discovered on the
    // first layout. Avoid a second pass over an already mounted editor.
    // Vision uses only the regular face until its dynamic feed arrives.
    for (const file of Object.keys(bundle)) {
      if (!/^assets\/Inter-(Regular|Medium|Bold)-Public-[\w-]+\.woff2$/.test(file)) continue;
      if (room === 'PublicAstridShell' || file.includes('-Regular-')) files.add(file);
    }
    return [...files];
  };
  // Match Vite's CORS mode. Stylesheets are applied in Vite's order, with
  // the same load/error handlers as an ordinary dynamic import.
  return `<script>(function(){
    var path=location.pathname;
    if(path!=="/home"&&path!=="/vision")return;
    var files=path==="/home"?${JSON.stringify(assets('PublicAstridShell'))}:${JSON.stringify(assets('PublicAstridVision'))};
    files.forEach(function(file){
      var link=document.createElement("link");
      if(file.endsWith(".css")){link.rel="preload";link.as="style"}
      else if(file.endsWith(".woff2")){link.rel="preload";link.as="font"}
      else{link.rel="modulepreload";link.as="script"}
      link.crossOrigin="";
      link.href="/"+file;
      document.head.appendChild(link);
    });
  })()</script>`;
}

export function createPublicHintsPlugin(): Plugin {
  return {
    name: 'astrid-public-hints',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const html = bundle['index.html'];
        if (html?.type !== 'asset' || typeof html.source !== 'string') return;
        // Start the transfers before the synchronous time-of-day theme
        // calculation, after the extension import map at the head's start.
        html.source = html.source.replace(/<meta name="viewport"[^>]*>/, tag => tag + '\n    ' + publicHints(bundle));
      },
    },
  };
}
