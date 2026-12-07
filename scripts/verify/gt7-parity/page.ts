/**
 * Browser half of scripts/verify/verify-gt7-tonemapping.ts, bundled by it with esbuild and run in headless Chromium.
 *
 * One row of HDR colours (a float texture) drawn through GT7 on the GPU into a float target and read back:
 *   - WebGL: the GLSL of gt7-tone-mapping.ts (what Gt7ToneMappingEffect and three's CustomToneMapping chunk run)
 *   - WebGPU: the TSL of webgpu/gt7-tone-mapping-node.ts, on a WebGPU device where the browser has one, and on three's
 *     WebGL2 backend (the same graph written out as GLSL)
 * at the given exposures, and the TSL with the HDR target's constants. The node side compares them with the CPU reference.
 */
import * as THREE from "three";
import * as GPU from "three/webgpu";
import { ivec2, screenCoordinate, textureLoad, uniform, vec4 } from "three/tsl";
import { GT7_TONE_MAPPING_GLSL } from "../../../src/lib/render/gt7-tone-mapping";
import { gt7ShaderConstants, type Gt7ToneMappingParams } from "../../../src/lib/render/gt7-curve";
import { gt7ToneMapping } from "../../../src/lib/render/webgpu/gt7-tone-mapping-node";

export interface Gt7ParityRequest {
  /** Linear Rec.709 colours, rgb rgb ... */
  colours: number[];
  exposures: number[];
  /** HDR target to run the TSL with too */
  hdr: Gt7ToneMappingParams;
}

export interface Gt7ParityReport {
  /** Per path, per exposure: rgb rgb ... read back (the HDR path: one run at exposure 1) */
  glsl: number[][];
  tslWebgpu: number[][] | null;
  tslWebgl: number[][] | null;
  tslHdr: number[] | null;
  webgpuAdapter: string;
  errors: string[];
}

declare global {
  interface Window {
    runGt7Parity?: (req: Gt7ParityRequest) => Promise<Gt7ParityReport>;
  }
}

function inputTexture<T extends typeof THREE.DataTexture | typeof GPU.DataTexture>(Ctor: T, colours: number[], n: number) {
  const data = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    data[i * 4] = colours[i * 3];
    data[i * 4 + 1] = colours[i * 3 + 1];
    data[i * 4 + 2] = colours[i * 3 + 2];
    data[i * 4 + 3] = 1;
  }
  const tex = new Ctor(data, n, 1, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const rgbOf = (rgba: Float32Array, n: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  return out;
};

function runGlsl(req: Gt7ParityRequest, n: number): number[][] {
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.setSize(n, 1, false);
  const target = new THREE.WebGLRenderTarget(n, 1, { type: THREE.FloatType, depthBuffer: false });
  const exposure = { value: 1 };
  const material = new THREE.ShaderMaterial({
    uniforms: { tIn: { value: inputTexture(THREE.DataTexture, req.colours, n) }, uExp: exposure },
    vertexShader: "void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
    fragmentShader: `
uniform sampler2D tIn;
uniform float uExp;
${GT7_TONE_MAPPING_GLSL}
void main() {
  vec3 c = texelFetch( tIn, ivec2( gl_FragCoord.xy ), 0 ).rgb;
  gl_FragColor = vec4( gt7ToneMapSdr( c * uExp ), 1.0 );
}`,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const out: number[][] = [];
  for (const e of req.exposures) {
    exposure.value = e;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    const buf = new Float32Array(n * 4);
    renderer.readRenderTargetPixels(target, 0, 0, n, 1, buf);
    out.push(rgbOf(buf, n));
  }
  renderer.setRenderTarget(null);
  renderer.dispose();
  return out;
}

async function runTsl(req: Gt7ParityRequest, n: number, forceWebGL: boolean, errors: string[]) {
  const renderer = new GPU.WebGPURenderer({ antialias: false, forceWebGL });
  await renderer.init();
  const backend = renderer.backend as unknown as { isWebGPUBackend?: boolean; adapter?: { info?: { vendor?: string; architecture?: string } } };
  if (!forceWebGL && !backend.isWebGPUBackend) {
    renderer.dispose();
    return null;
  }
  const target = new GPU.RenderTarget(n, 1, { type: THREE.FloatType, depthBuffer: false });
  const tex = inputTexture(GPU.DataTexture, req.colours, n);
  const exposure = uniform(1);
  const read = textureLoad(tex, ivec2(screenCoordinate.xy)).rgb as unknown as GPU.Node<"vec3">;
  const run = async (material: GPU.NodeMaterial): Promise<number[]> => {
    const quad = new GPU.QuadMesh(material);
    renderer.setRenderTarget(target);
    quad.render(renderer);
    const buf = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, n, 1)) as Float32Array;
    return rgbOf(buf, n);
  };
  const sdr = new GPU.NodeMaterial();
  sdr.fragmentNode = vec4(gt7ToneMapping(read, exposure as unknown as GPU.Node<"float">), 1.0);
  const out: number[][] = [];
  for (const e of req.exposures) {
    exposure.value = e;
    out.push(await run(sdr));
  }
  let hdr: number[] | null = null;
  if (!forceWebGL) {
    const hdrMaterial = new GPU.NodeMaterial();
    hdrMaterial.fragmentNode = vec4(gt7ToneMapping(read, 1, gt7ShaderConstants(req.hdr)), 1.0);
    hdr = await run(hdrMaterial);
  }
  const info = backend.adapter?.info;
  renderer.setRenderTarget(null);
  renderer.dispose();
  if (errors.length > 0 && forceWebGL) errors.push("(after the WebGL2-backend run)");
  return { out, hdr, adapter: info ? `${info.vendor ?? ""} ${info.architecture ?? ""}`.trim() : "" };
}

window.runGt7Parity = async (req: Gt7ParityRequest): Promise<Gt7ParityReport> => {
  const n = req.colours.length / 3;
  const errors: string[] = [];
  const glsl = runGlsl(req, n);
  let tslWebgpu: number[][] | null = null;
  let tslHdr: number[] | null = null;
  let webgpuAdapter = "none";
  if (typeof navigator !== "undefined" && "gpu" in navigator && navigator.gpu) {
    try {
      const r = await runTsl(req, n, false, errors);
      if (r) {
        tslWebgpu = r.out;
        tslHdr = r.hdr;
        webgpuAdapter = r.adapter || "webgpu";
      }
    } catch (e) {
      errors.push(`webgpu: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  let tslWebgl: number[][] | null = null;
  try {
    tslWebgl = (await runTsl(req, n, true, errors))?.out ?? null;
  } catch (e) {
    errors.push(`webgl2 backend: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { glsl, tslWebgpu, tslWebgl, tslHdr, webgpuAdapter, errors };
};
