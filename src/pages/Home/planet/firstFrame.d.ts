type FirstDrawContext = Pick<WebGL2RenderingContext,
  'fenceSync' | 'flush' | 'isContextLost' | 'clientWaitSync' | 'deleteSync'
> & {
  readonly SYNC_GPU_COMMANDS_COMPLETE: number;
  readonly TIMEOUT_EXPIRED: number;
};

export function afterFirstDraw(gl: FirstDrawContext, ready: () => void): () => void;
