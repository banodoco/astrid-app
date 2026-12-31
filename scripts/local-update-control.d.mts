export const LOCAL_UPDATE_RECEIPT: string;
export type EditorRuntimeSkewState =
  | 'interrupted'
  | 'runtime-ahead-incompatible'
  | 'editor-ahead-incompatible'
  | 'schema-incompatible'
  | 'runtime-degraded'
  | 'source-backend'
  | 'release-unknown'
  | 'runtime-release-unknown'
  | 'both-behind'
  | 'editor-behind'
  | 'runtime-behind'
  | 'editor-ahead-runtime-behind'
  | 'same-release-app-drift'
  | 'both-ahead'
  | 'editor-ahead'
  | 'runtime-ahead'
  | 'current';
export type EditorRuntimeSkewTransition =
  | 'recover'
  | 'pinokio-restart'
  | 'update-checkouts'
  | 'local-update'
  | 'restart-launcher'
  | 'diagnose'
  | 'settle-backend'
  | 'update-both'
  | 'update-app'
  | 'update-runtime'
  | 'no-downgrade'
  | 'noop';
export const EDITOR_RUNTIME_SKEW_STATES: readonly EditorRuntimeSkewState[];
export type EditorRuntimeSkewInput = {
  backendKind?: 'installed' | 'pinokio' | 'source';
  compatibility?: 'compatible' | 'degraded' | 'incompatible';
  editorRelease?: number | null;
  runtimeRelease?: number | null;
  servedRelease?: number | null;
  appContainsTarget?: boolean;
  interrupted?: boolean;
};
export type EditorRuntimeSkewResolution = {
  readonly state: EditorRuntimeSkewState;
  readonly transition: EditorRuntimeSkewTransition;
  readonly canStartEditor: boolean;
  readonly canUpdate: boolean;
  readonly updateApp: boolean;
  readonly updateRuntime: boolean;
};
export function resolveEditorRuntimeSkew(input?: EditorRuntimeSkewInput): EditorRuntimeSkewResolution;
export function incompatibleRuntimeMessage(options?: {
  backendKind?: 'installed' | 'pinokio' | 'source';
  sourceAction?: string;
  restartCommand?: string;
}): string;
export function controlReceiptPath(cwd: string): Promise<string>;
export type LocalUpdateReceipt = {
  format: 'astrid-local-update/v1';
  pid: number;
  cwd: string;
  url: string;
  origin: string;
  token: string;
  page?: { url: string; token: string };
  mode?: 'skew';
};
export function startLocalUpdateControl(options: {
  cwd: string;
  origin: string;
  update: () => unknown;
  page?: boolean;
  mode?: 'live' | 'skew';
}): Promise<{
  receipt: LocalUpdateReceipt;
  readonly mode: 'live' | 'skew';
  rotatePageToken(): Promise<void>;
  readonly busy: boolean;
  close(): Promise<void>;
}>;
export function requestLocalUpdate(options?: {
  cwd?: string;
  request?: typeof fetch;
}): Promise<unknown>;
