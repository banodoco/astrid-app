import * as THREE from 'three';
import { JOURNEY_DOWNBEATS } from './journeyTiming';
import { buoyAt, center, frames, height, lakeModel, voyage, width, type Face } from './StructureViewWorld';

export type SceneSize = { width: number; height: number; ratio: number };
export type StructureScene = ReturnType<typeof renderStructure>;

// Pack all the triangles for each independently moving part into one draw.
// The transparent glass and reflected faces share planes, so render the
// layers in illustration order instead of fighting over the depth buffer.
function mesh(faces: Face[]) {
  const vertices: number[] = [];
  const colors: number[] = [];
  const triangles: number[] = [];
  const color = new THREE.Color();
  for (const { points, fill, bottom } of faces) {
    const start = vertices.length / 3;
    points.forEach((point, i) => {
      const paint = i > 1 && bottom ? bottom : fill;
      color.set(paint.slice(0, 7));
      colors.push(color.r, color.g, color.b, paint.length > 7 ? parseInt(paint.slice(7), 16) / 255 : 1);
      vertices.push(...point);
      if (i > 1) triangles.push(start, start + i - 1, start + i);
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(triangles);
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthTest: false,
    side: THREE.DoubleSide,
  });
  material.forceSinglePass = true;
  return new THREE.Mesh(geometry, material);
}

export function renderStructure(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  clips: string[],
  firstFrame: () => void,
  onFailure: () => void,
) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, depth: false });
  renderer.autoClearDepth = false;
  renderer.sortObjects = false;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 1, 1000);
  // A worker has no HTMLImageElement. Flip at decode time because WebGL
  // ignores the texture's flipY flag when uploading an ImageBitmap.
  const loader =
    typeof document === 'undefined'
      ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' })
      : new THREE.ImageLoader();
  let loaded = 0;
  let playing = false;
  let disposed = false;

  function toPlane(url: string, index: number) {
    const { x, y, z, width, height } = frames[index];
    const map = new THREE.Texture();
    loader.load(
      url,
      (image) => {
        if (disposed) {
          if ('close' in image) image.close();
          return;
        }
        // Match the SVG's xMidYMid slice without stretching a long hold.
        const aspect = width / height / (image.width / image.height);
        map.repeat.set(Math.min(1, aspect), Math.min(1, 1 / aspect));
        map.offset.set((1 - map.repeat.x) / 2, (1 - map.repeat.y) / 2);
        map.image = image;
        map.needsUpdate = true;
        loaded++;
        if (playing && loaded === clips.length) renderer.setAnimationLoop(draw);
      },
      undefined,
      onFailure,
    );
    map.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false }),
    );
    plane.position.set(x + width / 2, y - height / 2, z);
    return plane;
  }
  const model = lakeModel();
  const canoe = mesh(model.canoe);
  const paddle = mesh(model.paddle);
  paddle.position.set(8, 14, 2);
  canoe.add(paddle);
  const cursor = mesh(model.cursor);
  const buoys = JOURNEY_DOWNBEATS.map((beat) => {
    const marker = mesh(model.buoy);
    marker.position.set(...buoyAt(beat));
    return marker;
  });
  scene.add(mesh(model.landscape), canoe, ...buoys, mesh(model.glass), ...clips.map(toPlane), cursor);

  let painted = false;
  function resize({ width, height, ratio }: SceneSize) {
    renderer.setDrawingBufferSize(width, height, ratio);
    if (painted) renderer.render(scene, camera);
  }

  let start = performance.now();
  let elapsed = 0;
  let last = 0;
  function draw(now: number) {
    if (disposed || !playing) return;
    if (now - last < 1000 / 30 - 2) return;
    last = now;
    // Loading textures is not camera travel. The first draw must match the
    // SVG even when a worker starts slowly. Resume keeps the previous phase.
    if (!painted) start = now;
    elapsed = now - start;
    const pose = voyage(elapsed);
    camera.rotation.set(-pose.pitch, pose.yaw, 0, 'YXZ');
    camera.position.set(0, 0, 500).applyQuaternion(camera.quaternion);
    camera.position.y += center;
    cursor.position.set(...pose.cursor);
    canoe.position.set(...pose.canoe);
    paddle.rotation.z = pose.paddle;
    canoe.material.opacity = paddle.material.opacity = pose.opacity;
    buoys.forEach((buoy, i) => buoy.scale.setScalar(pose.scales[i]));
    renderer.render(scene, camera);
    if (!painted) {
      painted = true;
      firstFrame();
    }
  }
  return {
    resize,
    play(running: boolean) {
      if (disposed || playing === running) return;
      playing = running;
      // The final texture starts the camera if still requested. A slow
      // download needs no frame callbacks while the SVG is on screen.
      if (loaded !== clips.length) return;
      start = performance.now() - elapsed;
      renderer.setAnimationLoop(running ? draw : null);
    },
    dispose() {
      disposed = true;
      renderer.setAnimationLoop(null);
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          object.material.map?.image?.close?.();
          object.material.map?.dispose();
          object.material.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
