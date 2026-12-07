/**
 * Browser half of `npm run launcher-art` (scripts/site/build-launcher-art.ts bundles and serves it).
 *
 * Draws one still of the LC26 prototype in the Nepal Racing #26 livery on RISE Motordrome with the game's desktop-High
 * pipeline (`buildCircuitScene`, the golden-hour environment with the physical sky and clouds, `createPostFx` with 4x
 * MSAA), at the size and framing the runner asks for, so each launcher format is rendered at its own aspect.
 *
 *   /__launcher-art/?shot=<base64 JSON LauncherShot>
 */
import * as THREE from "three";
import { getTrackData, LIVERIES, setActiveTrack, type RawTrackJson } from "@/lib/track-data";
import { buildCircuitScene } from "@/lib/scene-builder";
import { setKtx2Renderer } from "@/lib/render/ktx2";
import {
  applyGraphicsQuality,
  configureRenderer,
  createGoldenHourEnvironment,
  createPostFx,
} from "@/lib/render/golden-hour-environment";
import { presetPlan } from "@/lib/render/adaptive-quality";
import { createF1Car2026 } from "@/lib/car-builder-2026";
import { LC26_MODEL_URL } from "@/lib/lc26-car-model";
import { addContactShadow } from "@/lib/render/contact-shadow";

/** One render: where the car sits, where the camera is in the car's frame, and the light */
export interface LauncherShot {
  name: string;
  width: number;
  height: number;
  trackId: string;
  liveryId: string;
  /** Track distance of the car (m) */
  s: number;
  /** Extra lateral offset from the racing line (m, + right) */
  lateralM?: number;
  /** Camera position in the car's frame: x left, y up, z forward (m from the car's origin on the road) */
  cam: [number, number, number];
  /** Point the camera looks at, in the car's frame */
  look: [number, number, number];
  fovDeg: number;
  /** Sun azimuth relative to the camera's view direction (deg, + clockwise seen from above) */
  sunRelDeg: number;
  sunElevationDeg: number;
  cloud: number;
  cloudSeed: number;
}

export interface LauncherShotInfo {
  name: string;
  carPos: [number, number, number];
  camPos: [number, number, number];
  physicalSkyReady: boolean;
  /** The car's extent in its own frame before it is placed (min x, y, z, max x, y, z) */
  carBox: number[];
}

declare global {
  interface Window {
    __artReady?: boolean;
    __artError?: string;
    __artInfo?: LauncherShotInfo;
  }
}

const LOAD_TIMEOUT_MS = 120_000;
const SKY_TIMEOUT_MS = 20_000;

interface RawSample {
  s: number;
  p: [number, number, number];
  r: [number, number, number];
  t: [number, number, number];
  yProf?: number[];
  ro: number;
}

/** The car's pose on the racing line at `s`: on the road surface, along the road, tilted with its camber */
function carPose(raw: RawTrackJson, s: number, lateralM: number): THREE.Matrix4 {
  const samples = (raw as unknown as { samples: RawSample[] }).samples;
  const offsets = (raw.metadata as { latProfileOffsets?: number[] }).latProfileOffsets ?? [];
  const spacing = samples[1].s - samples[0].s;
  const i = Math.round(s / spacing) % samples.length;
  const smp = samples[i];
  const t = new THREE.Vector3(...smp.t).normalize();
  const right = new THREE.Vector3(-t.z, 0, t.x).normalize();
  const lat = smp.ro + lateralM;
  const pos = new THREE.Vector3(...smp.p).addScaledVector(right, lat);
  // Height and cross slope from the lateral profile (offsets are + right, the same as the racing line's)
  let slope = 0;
  if (smp.yProf && offsets.length === smp.yProf.length) {
    let k = 0;
    while (k < offsets.length - 2 && offsets[k + 1] < lat) k++;
    const a = THREE.MathUtils.clamp((lat - offsets[k]) / (offsets[k + 1] - offsets[k]), 0, 1);
    pos.y = THREE.MathUtils.lerp(smp.yProf[k], smp.yProf[k + 1], a);
    slope = (smp.yProf[k + 1] - smp.yProf[k]) / (offsets[k + 1] - offsets[k]);
  } else if (lateralM === 0) {
    pos.copy(new THREE.Vector3(...smp.r));
  }
  const rightSloped = right.clone().setY(slope).normalize();
  const up = new THREE.Vector3().crossVectors(rightSloped, t).normalize();
  const left = new THREE.Vector3().crossVectors(up, t).normalize();
  const fwd = new THREE.Vector3().crossVectors(left, up).normalize();
  return new THREE.Matrix4().makeBasis(left, up, fwd).setPosition(pos);
}

async function main(): Promise<void> {
  const encoded = new URLSearchParams(location.search).get("shot");
  if (!encoded) throw new Error("no ?shot=");
  const shot = JSON.parse(atob(encoded)) as LauncherShot;

  const res = await fetch(`/tracks/${encodeURIComponent(shot.trackId)}/track_data.json`);
  if (!res.ok) throw new Error(`${shot.trackId}: track_data.json HTTP ${res.status}`);
  const raw = (await res.json()) as RawTrackJson;
  setActiveTrack(shot.trackId, raw);
  const track = getTrackData();

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: false,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  configureRenderer(renderer);
  renderer.setPixelRatio(1);
  renderer.setSize(shot.width, shot.height);
  setKtx2Renderer(renderer);
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(shot.fovDeg, shot.width / shot.height, 0.1, 8000);
  const env = createGoldenHourEnvironment(renderer, scene, { physicalSky: true, deferPhysicalSky: false });
  const postFx = createPostFx(renderer, scene, camera, { multisampling: 4 });
  applyGraphicsQuality(renderer, postFx, env, presetPlan("high", 1));
  postFx.setSize(shot.width, shot.height);

  const circuit = buildCircuitScene(track);
  scene.add(circuit.sceneGroup);
  circuit.racingLineMesh.visible = false;
  await Promise.race([
    circuit.trackRoot,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("circuit load timeout")), LOAD_TIMEOUT_MS)),
  ]);

  const livery = LIVERIES.find((l) => l.id === shot.liveryId);
  if (!livery) throw new Error(`unknown livery ${shot.liveryId}`);
  const rig = createF1Car2026(livery, "soft", LC26_MODEL_URL);
  rig.setLivery(livery);
  rig.setTireCompound("soft");
  addContactShadow(rig.root, "lc26");
  scene.add(rig.root);
  const started = performance.now();
  while (!rig.getLc26Body()) {
    if (performance.now() - started > LOAD_TIMEOUT_MS) throw new Error("car model did not load");
    await new Promise((r) => setTimeout(r, 100));
  }
  rig.root.updateMatrixWorld(true);
  const localBox = new THREE.Box3().setFromObject(rig.getLc26Body()!);
  const pose = carPose(raw, shot.s, shot.lateralM ?? 0);
  pose.decompose(rig.root.position, rig.root.quaternion, rig.root.scale);
  rig.root.updateMatrixWorld(true);
  rig.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.name !== "ContactShadow") {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });

  const camPos = new THREE.Vector3(...shot.cam).applyMatrix4(pose);
  const lookAt = new THREE.Vector3(...shot.look).applyMatrix4(pose);
  camera.position.copy(camPos);
  camera.lookAt(lookAt);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  const skyStart = performance.now();
  while (env.physicalSky && !env.physicalSky.ready && performance.now() - skyStart < SKY_TIMEOUT_MS) {
    await new Promise((r) => setTimeout(r, 50));
  }
  if (env.physicalSky) postFx.setClouds(env.physicalSky);

  const view = new THREE.Vector3().subVectors(lookAt, camPos);
  const viewAzimuthDeg = ((Math.atan2(view.x, view.z) * 180) / Math.PI + 360) % 360;
  env.setCloudSeed(shot.cloudSeed);
  env.setConditions({
    elevationDeg: shot.sunElevationDeg,
    azimuthDeg: (viewAzimuthDeg + shot.sunRelDeg + 360) % 360,
    cloud: shot.cloud,
    rain: 0,
    windVxMs: 3,
    windVzMs: 1,
  });

  // Shaders, late textures (the livery atlas, scenery), shadow cascades and the clouds' temporal accumulation
  for (let i = 0; i < 48; i++) {
    circuit.updateEnvironment(i / 60);
    env.update(lookAt, camera);
    postFx.render(1 / 60);
    await new Promise((r) => requestAnimationFrame(r));
  }
  env.update(lookAt, camera);
  postFx.render(1 / 60);
  renderer.getContext().finish();

  window.__artInfo = {
    name: shot.name,
    carPos: rig.root.position.toArray().map((v) => Number(v.toFixed(2))) as [number, number, number],
    camPos: camPos.toArray().map((v) => Number(v.toFixed(2))) as [number, number, number],
    physicalSkyReady: Boolean(env.physicalSky?.ready),
    carBox: [...localBox.min.toArray(), ...localBox.max.toArray()].map((v) => Number(v.toFixed(2))),
  };
  window.__artReady = true;
}

main().catch((err: unknown) => {
  window.__artError = err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err);
});
