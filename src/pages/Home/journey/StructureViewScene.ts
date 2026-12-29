import { JOURNEY_DOWNBEATS, SCORE_SECONDS, levelAt } from './journeyTiming';
import * as THREE from 'three';

export type SceneSize = { width: number; height: number; ratio: number };
export type StructureScene = ReturnType<typeof renderStructure>;

export function renderStructure(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  clips: string[],
  firstFrame: () => void,
  onFailure: () => void,
) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 30);
  // A worker has no HTMLImageElement. Flip at decode time because WebGL
  // ignores the texture's flipY flag when uploading an ImageBitmap.
  const loader =
    typeof document === 'undefined'
      ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' })
      : new THREE.ImageLoader();
  const amber = 0xff782b;
  let loaded = 0;
  let disposed = false;

  function toPlane(url: string, index: number) {
    const map = new THREE.Texture();
    loader.load(
      url,
      (image) => {
        if (disposed) {
          if ('close' in image) image.close();
          return;
        }
        map.image = image;
        map.needsUpdate = true;
        loaded++;
      },
      undefined,
      onFailure,
    );
    map.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(1.63, 1), new THREE.MeshBasicMaterial({ map }));
    plane.rotation.y = 1.06;
    plane.position.set((index - 1) * 2, 0.61, 0);
    plane.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(plane.geometry),
        new THREE.LineBasicMaterial({ color: 0xffce97 }),
      ),
    );
    return plane;
  }
  const planes = clips.map(toPlane);
  scene.add(...planes);

  function line(points: number[][], color: number, opacity = 1) {
    const geometry = new THREE.BufferGeometry().setFromPoints(
      points.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    );
    const stroke = new THREE.Line(
      geometry,
      new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity,
      }),
    );
    scene.add(stroke);
    return stroke;
  }

  const floor = new THREE.GridHelper(12, 24, 0x9d7550, 0x9d7550);
  floor.material.transparent = true;
  floor.material.opacity = 0.16;
  floor.position.y = -1;
  scene.add(floor);
  line(
    [
      [-2.8, 0, 0],
      [2.8, 0, 0],
    ],
    amber,
    0.8,
  );
  line(
    [
      [-2.8, -1, 0],
      [2.8, -1, 0],
    ],
    0xffddb5,
    0.42,
  );

  function dot(x: number, y: number, size: number, color: number) {
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(size, 16, 10),
      new THREE.MeshBasicMaterial({ color }),
    );
    marker.position.set(x, y, 0);
    scene.add(marker);
    return marker;
  }
  // The markers belong to the score. They stay at 7, 19 and 27 seconds
  // while the camera turns, independent of the three picture centres.
  for (const beat of JOURNEY_DOWNBEATS) {
    const x = -2.7 + (5.4 * beat) / SCORE_SECONDS;
    const marker = new THREE.Shape();
    marker.moveTo(-0.12, 0.06);
    marker.lineTo(0.12, 0.06);
    marker.lineTo(0.02, -0.11);
    marker.lineTo(0.02, -1);
    marker.lineTo(-0.02, -1);
    marker.lineTo(-0.02, -0.11);
    marker.closePath();
    const flag = new THREE.Mesh(
      new THREE.ShapeGeometry(marker),
      new THREE.MeshBasicMaterial({ color: amber }),
    );
    flag.position.set(x, 0, 0.01);
    scene.add(flag);
  }

  const wave = Array.from({ length: 240 }, (_, i) => {
    const height = 0.02 + levelAt(i, 240) * 0.21;
    return [-2.7 + (i * 5.4) / 239, -0.57 + (i % 2 ? height : -height), 0];
  });
  line(wave, 0xe9b58e, 0.75);
  const cursor = line(
    [
      [0, -1, 0],
      [0, 0, 0],
    ],
    amber,
  );
  const head = dot(0, 0, 0.046, 0xfff4dd);

  let painted = false;
  function resize({ width, height, ratio }: SceneSize) {
    renderer.setDrawingBufferSize(width, height, ratio);
    camera.aspect = width / height;
    // The SVG trims 24 units at each vertical edge of the 300 × 220 projection.
    camera.zoom = Math.min(220 / 172, camera.aspect / (300 / 220));
    camera.updateProjectionMatrix();
    if (painted) renderer.render(scene, camera);
  }

  let start = performance.now();
  let elapsed = 0;
  let last = 0;
  function draw(now: number) {
    if (disposed || loaded !== clips.length) return;
    if (now - last < 1000 / 30 - 2) return;
    last = now;
    // Loading textures is not camera travel. The first draw must match the
    // SVG even when a worker starts slowly. Resume keeps the previous phase.
    if (!painted) start = now;
    elapsed = now - start;
    // Start at the SVG pose. Open the space between clips as the playhead
    // passes, then settle back before it wraps without snapping the camera.
    const sweep = (elapsed % 6000) / 6000;
    const arc = Math.cos(sweep * 2 * Math.PI);
    const yaw = 0.51 - 0.12 * (1 - arc);
    cursor.position.x = head.position.x = 2.7 * (2 * sweep - 1);
    camera.position.set(9.8 * Math.sin(yaw), 3.8, 9.8 * Math.cos(yaw));
    camera.lookAt(-2.7 * 0.035 * arc, 0, 0);
    renderer.render(scene, camera);
    if (!painted) {
      painted = true;
      firstFrame();
    }
  }
  return {
    resize,
    play(running: boolean) {
      start = performance.now() - elapsed;
      renderer.setAnimationLoop(running ? draw : null);
    },
    dispose() {
      disposed = true;
      renderer.setAnimationLoop(null);
      scene.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.Line ||
          object instanceof THREE.LineSegments
        ) {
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
