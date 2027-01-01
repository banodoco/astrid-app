import { withLocalPreloadRecovery } from '@/shared/runtime/preloadRecovery';
import type { preparePublicAstridEditor, PublicAstridMountedEditor, PublicAstridMountedEditorProps } from './PublicAstridMountedEditor';
import type { PublicAstridExampleBundle } from './publicAstridExample';

type EditorPayload = {
  PublicAstridMountedEditor: typeof PublicAstridMountedEditor;
  preparePublicAstridEditor?: typeof preparePublicAstridEditor;
  PropertiesPanelBody?: PublicAstridMountedEditorProps['inspectorPanel'];
  PublicAstridScriptedConversation?: PublicAstridMountedEditorProps['conversationPanel'];
  example: PublicAstridExampleBundle;
};

export function isEditorImportFailure(error: unknown): boolean {
  return error instanceof Error && /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError|MIME type|Unable to preload CSS/i.test(error.message);
}

const styles = new Map<string, Promise<void>>();

function loadStyle(path: string, suffix: string): Promise<void> {
  const pending = styles.get(path);
  if (pending) return pending;
  if (document.querySelector<HTMLLinkElement>(`link[rel="stylesheet"][href="${path}"]`)?.sheet) {
    return Promise.resolve();
  }
  const promise = new Promise<void>((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = path + suffix;
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      styles.delete(path);
      reject(new Error(`Unable to preload CSS for ${path}`));
    };
    document.head.append(link);
  });
  styles.set(path, promise);
  return promise;
}

/**
 * Only the Home editor asks for this module. The build supplies one independent
 * file; the normal Vite graph is also available on a different set of URLs.
 * In dev and older documents there is no packed entry.
 */
export async function loadEditorPayload(
  split: () => Promise<EditorPayload>,
  attempt: number,
): Promise<EditorPayload> {
  const hint = document.querySelector<HTMLMetaElement>('meta[name="astrid-editor"]')?.content;
  if (!hint) return split();
  const [file, ...css] = hint.split(' ');
  if (!/^\/assets\/preview-editor-[a-f0-9]{16}\.js$/.test(file)
    || css.some(path => !/^\/assets\/[\w-]+\.css$/.test(path))) return split();

  return withLocalPreloadRecovery(async () => {
    // A user-initiated retry must change the module identity, even after a
    // failed preload and even in browsers that cache module failures.
    const suffix = attempt ? '?retry=' + attempt : '';
    const url = file + suffix;
    // Vite considers any matching stylesheet link loaded. If the script
    // fails first, wait for the pending styles to finish or remove their
    // failed links before handing the stage to the split loader.
    const [editor, ...styles] = await Promise.allSettled([
      import(/* @vite-ignore */ url) as Promise<EditorPayload>,
      ...css.map(path => loadStyle(path, suffix)),
    ] as const);
    if (editor.status === 'fulfilled' && styles.every(style => style.status === 'fulfilled')) {
      return editor.value;
    }
    if (editor.status === 'rejected' && !isEditorImportFailure(editor.reason)) throw editor.reason;
    return split();
  });
}
