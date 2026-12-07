/**
 * Browser half of scripts/verify/verify-finite-guard.ts, bundled by it with esbuild and run in headless Chromium.
 *
 * A metal sphere (a car's paint, lit by its environment map alone) with the game's own reflection probe round it, and a
 * box beside the probe whose shader writes a chosen value: NaN, +Inf, or 0 for the reference picture. Drawn through
 * the bloom and GT7 tone mapping as the game's High preset draws, it reports how many pixels differ from the reference. The
 * controls run the same pictures without one guard each (three's own prefilter of the probe's cube, a bloom without
 * the guard) to show that the injected value does black out the car or the screen.
 */
import * as THREE from "three";
import { BloomEffect, EffectComposer, EffectPass, RenderPass } from "postprocessing";
import { CarReflectionProbe } from "../../../src/lib/render/car-reflection-probe";
import { guardBloomInput } from "../../../src/lib/render/finite-guard";
import { Gt7ToneMappingEffect } from "../../../src/lib/render/gt7-tone-mapping";

export interface FiniteGuardReport {
  /** NaN / Inf texels the injected box left in the probe's filmed cube, per injected value */
  filmed: Record<string, { nan: number; inf: number }>;
  /** Pixels that differ from the reference picture, per case */
  changed: Record<string, number>;
  /** The reference picture's centre (the car) as 0..255 RGB */
  carCentre: number[];
  pixels: number;
}

declare global {
  interface Window {
    runFiniteGuard?: () => FiniteGuardReport;
  }
}

const SIZE = 256;
/** Layer of the box the main camera sees (the bloom cases): the probe's cube cameras keep to layer 0 */
const SCREEN_LAYER = 1;

const badShader = (uniform: { value: number }) =>
  new THREE.ShaderMaterial({
    uniforms: { uBad: uniform },
    vertexShader: "void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }",
    fragmentShader: "uniform float uBad; void main() { gl_FragColor = vec4( vec3( uBad ), 1.0 ); }",
  });

window.runFiniteGuard = (): FiniteGuardReport => {
  const canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE);
  const gl = renderer.getContext();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0.55, 0.65, 0.85);
  // Something for the paint to reflect besides the sky colour: a ground and a wall
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ color: 0x4a4a46 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1;
  scene.add(ground);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(30, 4, 1), new THREE.MeshBasicMaterial({ color: 0xc8b090 }));
  wall.position.set(0, 1, -12);
  scene.add(wall);

  // The car: metal, so all its light is the environment map's
  const carRoot = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.45 });
  carRoot.add(new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), paint));
  scene.add(carRoot);

  // Beside the probe (which films from 1.1 m over the car), behind the main camera: only the probe sees it
  const probeBad = { value: 0 };
  const probeBox = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), badShader(probeBad));
  probeBox.position.set(0, 1.1, 6);
  scene.add(probeBox);
  // In the main camera's view, off the car: only the main camera sees it (the bloom cases)
  const screenBad = { value: 0 };
  const screenBox = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.06), badShader(screenBad));
  screenBox.position.set(1.0, 0.9, 1.5);
  screenBox.layers.set(SCREEN_LAYER);
  scene.add(screenBox);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  camera.position.set(0, 0.4, 4.5);
  camera.lookAt(0, 0, 0);
  camera.layers.enable(SCREEN_LAYER);

  const probe = new CarReflectionProbe(renderer, scene, { mobile: false });
  probe.track(carRoot);
  // The probe's own cube (private): what the prefilter takes in
  const cubeTarget = (probe as unknown as { cubeTarget: THREE.WebGLCubeRenderTarget }).cubeTarget;
  const unguardedPmrem = new THREE.PMREMGenerator(renderer);
  let unguardedEnv: THREE.WebGLCubeRenderTarget | null = null;

  const film = (value: number) => {
    probeBad.value = value;
    probe.setQuality("off");
    probe.setQuality("high");
    probe.update(new THREE.Vector3(0, 0, 0), carRoot, 1);
    unguardedEnv = unguardedPmrem.fromCubemap(cubeTarget.texture, unguardedEnv) as THREE.WebGLCubeRenderTarget;
  };
  const countFilmed = () => {
    const fbs = renderer.properties.get(cubeTarget) as { __webglFramebuffer: WebGLFramebuffer[] };
    const buf = new Float32Array(cubeTarget.width * cubeTarget.width * 4);
    let nan = 0;
    let inf = 0;
    for (let face = 0; face < 6; face++) {
      renderer.state.bindFramebuffer(gl.FRAMEBUFFER, fbs.__webglFramebuffer[face]);
      gl.readPixels(0, 0, cubeTarget.width, cubeTarget.width, gl.RGBA, gl.FLOAT, buf);
      for (const v of buf) {
        if (Number.isNaN(v)) nan++;
        else if (!Number.isFinite(v)) inf++;
      }
    }
    renderer.setRenderTarget(null);
    return { nan, inf };
  };

  // The game's High chain: a half-float scene buffer, the bloom (as golden-hour-environment.ts sets it) and GT7 tone mapping
  const makeChain = (guarded: boolean) => {
    const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.1, luminanceSmoothing: 0.1, intensity: 0.4, radius: 0.7, levels: 5 });
    if (guarded) guardBloomInput(bloom);
    const pass = new EffectPass(camera, bloom, new Gt7ToneMappingEffect(renderer.toneMappingExposure));
    pass.renderToScreen = true;
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(pass);
    return composer;
  };
  const guardedChain = makeChain(true);
  const unguardedChain = makeChain(false);

  const draw = (chain: EffectComposer, env: THREE.Texture | null) => {
    paint.envMap = env;
    paint.needsUpdate = true;
    chain.render(0);
    const out = new Uint8Array(SIZE * SIZE * 4);
    gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  };
  const changed = (a: Uint8Array, b: Uint8Array) => {
    let n = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 8) n++;
    }
    return n;
  };

  const report: FiniteGuardReport = { filmed: {}, changed: {}, carCentre: [], pixels: SIZE * SIZE };
  film(0);
  const reference = draw(guardedChain, probe.texture);
  const c = (SIZE / 2) * SIZE * 4 + (SIZE / 2) * 4;
  report.carCentre = [reference[c], reference[c + 1], reference[c + 2]];

  for (const [name, value] of [
    ["nan", Number.NaN],
    ["inf", Number.POSITIVE_INFINITY],
  ] as const) {
    film(value);
    report.filmed[name] = countFilmed();
    report.changed[`probe-${name}`] = changed(draw(guardedChain, probe.texture), reference);
    report.changed[`probe-${name}-control`] = changed(draw(guardedChain, unguardedEnv!.texture), reference);
    film(0);
    screenBad.value = value;
    report.changed[`bloom-${name}`] = changed(draw(guardedChain, probe.texture), reference);
    report.changed[`bloom-${name}-control`] = changed(draw(unguardedChain, probe.texture), reference);
    screenBad.value = 0;
  }
  return report;
};
