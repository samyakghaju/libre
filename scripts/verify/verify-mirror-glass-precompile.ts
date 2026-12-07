/**
 * The live mirrors' glass compiled on WebGL as the cockpit view draws it, so a mirror coming into view mid-drive links
 * no program (a Windows High report: one MeshBasicMaterial program about 6 s after Drive, its key's second flag mask
 * 8389649 -> 8520723, i.e. `useFog` and `opaque` added: the LC26's glass surface, compiled at load on a bare scene).
 *
 * WebGL keys a program on the scene it draws in (fog, lights, their shadows) and on the bound target (the main view
 * draws into the post chain's half-float target: linear output, no tone mapping). The checks:
 *   - WingMirrors' WebGL prewarm compiles the glass with the real scene as its target scene (fog and lights), with the
 *     main view's target bound, and puts the previous target back
 *   - the session hands the mirrors that target on both renderers, and its warm-up's hidden parts (the loading's
 *     draw-ahead, warm-up frame and quality-ladder draws) swap the live glass in on WebGL too
 *
 *   npx tsx scripts/verify/verify-mirror-glass-precompile.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import { WingMirrors } from "../../src/lib/render/wing-mirrors";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(92)} ${detail}`);
  if (!ok) failed++;
}

interface CompileCall {
  root: THREE.Object3D;
  targetScene: THREE.Object3D | null;
  boundTarget: THREE.RenderTarget | null;
}

/** The parts of a WebGLRenderer the mirrors' constructor touches, recording each compile with the target bound then */
function fakeRenderer(parallel: boolean) {
  let bound: THREE.RenderTarget | null = null;
  const calls: CompileCall[] = [];
  const renderer = {
    extensions: { has: (name: string) => parallel && name === "KHR_parallel_shader_compile" },
    getRenderTarget: () => bound,
    setRenderTarget: (t: THREE.RenderTarget | null) => void (bound = t),
    compile: (root: THREE.Object3D, _camera: THREE.Camera, targetScene: THREE.Object3D | null = null) => {
      calls.push({ root, targetScene, boundTarget: bound });
      return new Set<THREE.Material>();
    },
  };
  return { renderer: renderer as unknown as THREE.WebGLRenderer, calls, bound: () => bound };
}

/** An LC26-like body: two glass meshes with the `mirror_1` / `mirror_2` materials (indexed, as the GLB's are) */
function lc26LikeBody(): THREE.Group {
  const body = new THREE.Group();
  body.name = "LC26_BODY";
  for (const [name, x] of [["mirror_1", 0.6], ["mirror_2", -0.6]] as const) {
    const glass = new THREE.MeshStandardMaterial({ name });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.053), glass);
    mesh.position.set(x, 0.75, 0.44);
    body.add(mesh);
  }
  return body;
}

for (const parallel of [true, false]) {
  const label = parallel ? "parallel compile" : "no parallel compile";
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xffffff, 10, 1000);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  scene.add(sun);
  const body = lc26LikeBody();
  scene.add(body);
  const mainView = new THREE.WebGLRenderTarget(64, 32, { type: THREE.HalfFloatType });
  const canvasTarget = null;
  const fake = fakeRenderer(parallel);
  fake.renderer.setRenderTarget(canvasTarget);
  const mirrors = new WingMirrors(fake.renderer, scene, body, { screenTarget: () => mainView });
  check(`${label}: the LC26-like body has live mirrors`, mirrors.found);

  const surfaces = new Set<THREE.Material>();
  const restore = mirrors.showLiveForWarmUp();
  body.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if ((o as THREE.Mesh).isMesh && m && !m.name.startsWith("mirror_")) surfaces.add(m);
  });
  restore();
  check(`${label}: showLiveForWarmUp swaps the glass surfaces in (and back)`, surfaces.size === 2);

  const glassCompiles = fake.calls.filter((c) => {
    let has = false;
    c.root.traverse((o) => {
      if (surfaces.has((o as THREE.Mesh).material as THREE.Material)) has = true;
    });
    return has;
  });
  check(`${label}: the glass is compiled once at construction`, glassCompiles.length === 1, `${glassCompiles.length} compile(s)`);
  const g = glassCompiles[0];
  check(`${label}: ... lit and fogged by the scene it draws in (fog, lights, shadows in its key)`, g?.targetScene === scene);
  check(`${label}: ... into the main view's target (its output, no tone mapping)`, g?.boundTarget === mainView);
  check(`${label}: the previous target is bound again after it`, fake.bound() === canvasTarget);
  const rearView = fake.calls.filter((c) => c.root === scene);
  check(
    `${label}: the rear view's own compile ${parallel ? "runs into the mirrors' target" : "is left to the session (sliced compile)"}`,
    parallel ? rearView.length === 1 && rearView[0].boundTarget !== null && rearView[0].boundTarget !== mainView : rearView.length === 0
  );
  mirrors.dispose();
}

// The session: the main view's target for the mirrors on both renderers, and the live glass shown for the WebGL warm-up
const session = readFileSync(resolve(process.cwd(), "src/lib/drive-session.ts"), "utf8");
const targetLine = session.match(/const mirrorScreenTarget = ([^;]+);/)?.[1] ?? "";
check("session: the mirrors get the main view's target on WebGL too (not WebGPU only)", /postFx\.composer\.inputBuffer/.test(targetLine) && !/prepared\s*\?/.test(targetLine), targetLine.slice(0, 60));
const hidden = session.match(/function showHiddenParts\(\): \(\) => void \{([\s\S]*?)\n    \}/)?.[1] ?? "";
const unliveLine = hidden.match(/const unlive = ([^;]+);/)?.[1] ?? "";
check("session: showHiddenParts shows the mirrors' live glass on both renderers", /showLiveForWarmUp\(\)/.test(unliveLine) && !/prepared/.test(unliveLine), unliveLine.slice(0, 60));
check("session: and switches it back", /unlive\(\);/.test(hidden));

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall mirror glass precompile checks passed");
