import type { StructureScene } from './StructureViewScene';
import type { SceneReply, SceneRequest } from './structureWorker';
import { loadStructure } from './structureLoader';

let scene: StructureScene | undefined;
function reply(status: SceneReply) {
  self.postMessage(status);
}
const failed = () => reply('failed');

self.onmessage = async ({ data }: MessageEvent<SceneRequest>) => {
  try {
    switch (data.type) {
      case 'init': {
        if (typeof self.requestAnimationFrame !== 'function') return failed();
        data.canvas.addEventListener('webglcontextlost', failed);
        const render = await loadStructure(data.canvas);
        if (!render) return failed();
        scene = render(data.canvas, data.clips, () => reply('frame'), failed);
        reply('initialized');
        break;
      }
      case 'resize':
        scene?.resize(data);
        break;
      case 'play':
        scene?.play(data.running);
        break;
      case 'dispose':
        scene?.dispose();
        scene = undefined;
        reply('disposed');
        break;
    }
  } catch {
    failed();
  }
};
