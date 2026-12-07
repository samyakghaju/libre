/**
 * Browser half of scripts/verify/verify-pmrem-loops.ts, bundled by it with esbuild and run in headless Chromium.
 *
 * A cube filmed from a coloured scene, prefiltered twice: by three's own PMREMGenerator and by one whose GGX loop runs
 * to a uniform bound (pmrem-loops.ts). Metal spheres of a few roughnesses, lit by each map alone, are drawn and read
 * back: the two pictures must be the same.
 */
import * as THREE from "three";
import { loopPmremGgx } from "../../../src/lib/render/pmrem-loops";

export interface PmremLoopsReport {
  /** Pixels differing by more than 2/255 in any channel, and the largest difference */
  changed: number;
  maxDiff: number;
  pixels: number;
  /** The stock picture's brightest channel (the spheres are lit) */
  peak: number;
  /** The patched generator's GGX shader runs to the uniform */
  patchedSource: boolean;
}

declare global {
  interface Window {
    runPmremLoops?: () => PmremLoopsReport;
  }
}

const SIZE = 256;

window.runPmremLoops = (): PmremLoopsReport => {
  const canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE);
  const gl = renderer.getContext();

  // The filmed world: a sky colour, a bright sun disc, a ground and coloured walls, so the lobes have detail to blur
  const world = new THREE.Scene();
  world.background = new THREE.Color(0.35, 0.5, 0.9);
  const add = (geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    world.add(m);
  };
  add(new THREE.CircleGeometry(2, 32), 0xffffee, 6, 10, -4);
  add(new THREE.PlaneGeometry(60, 60), 0x40382e, 0, -3, 0.01);
  add(new THREE.PlaneGeometry(8, 4), 0xd04020, -10, 1, 0);
  add(new THREE.PlaneGeometry(8, 4), 0x20c050, 10, 1, 3);
  add(new THREE.PlaneGeometry(8, 4), 0x2040e0, 0, 1, 10);
  const cubeTarget = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cubeCamera = new THREE.CubeCamera(0.1, 100, cubeTarget);
  cubeCamera.update(renderer, world);

  const stock = new THREE.PMREMGenerator(renderer);
  const patched = new THREE.PMREMGenerator(renderer);
  loopPmremGgx(patched);
  const stockMap = stock.fromCubemap(cubeTarget.texture);
  const patchedMap = patched.fromCubemap(cubeTarget.texture);
  const ggx = (patched as unknown as { _ggxMaterial: THREE.ShaderMaterial | null })._ggxMaterial;
  const patchedSource = Boolean(ggx && ggx.fragmentShader.includes("i < uint( lcGgxSamples )") && ggx.uniforms.lcGgxSamples?.value === 256);

  // Spheres from mirror-like to rough: every level of the PMREM is read
  const view = new THREE.Scene();
  const spheres: THREE.MeshStandardMaterial[] = [];
  [0.05, 0.2, 0.4, 0.7].forEach((roughness, i) => {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness });
    spheres.push(mat);
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.9, 48, 24), mat);
    s.position.set((i % 2) * 2 - 1, Math.floor(i / 2) * -2 + 1, 0);
    view.add(s);
  });
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 50);
  camera.position.set(0, 0, 5.2);

  const draw = (map: THREE.Texture) => {
    view.environment = map;
    for (const m of spheres) m.needsUpdate = true;
    renderer.setRenderTarget(null);
    renderer.render(view, camera);
    const px = new Uint8Array(SIZE * SIZE * 4);
    gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  const a = draw(stockMap.texture);
  const b = draw(patchedMap.texture);
  let changed = 0;
  let maxDiff = 0;
  let peak = 0;
  for (let i = 0; i < a.length; i += 4) {
    let d = 0;
    for (let c = 0; c < 3; c++) {
      d = Math.max(d, Math.abs(a[i + c] - b[i + c]));
      peak = Math.max(peak, a[i + c]);
    }
    maxDiff = Math.max(maxDiff, d);
    if (d > 2) changed++;
  }
  return { changed, maxDiff, pixels: SIZE * SIZE, peak, patchedSource };
};
