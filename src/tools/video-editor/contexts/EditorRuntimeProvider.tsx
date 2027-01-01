import { EditorRuntimeRoot, type EditorRuntimeProviderProps } from './EditorRuntimeRoot.tsx';
import { VideoEditorRuntimeContent } from './VideoEditorProvider.tsx';
import { createExtensionContext } from '../runtime/extensionContextFactory';

export type { EditorRuntimeProviderProps } from './EditorRuntimeRoot.tsx';

/** Browser hosts keep the synchronous scoped editor. The public homepage
 * mounts the same root without importing this installed-editor boundary. */
export function EditorRuntimeProvider(props: EditorRuntimeProviderProps) {
  return <EditorRuntimeRoot {...props} scopedContent={VideoEditorRuntimeContent} createExtensionContext={createExtensionContext} />;
}
