/**
 * Makes the art game launchers ask for (Playnite, Steam's non-Steam shortcuts, Heroic, Lutris and anything that reads
 * SteamGridDB's sizes): `npm run launcher-art`.
 *
 * Renders the LC26 prototype in the Nepal Racing #26 livery on RISE Motordrome in headless Chrome with the game's own
 * renderer (scripts/site/launcher-art/render.ts, one render per format at that format's aspect), then lays the logo
 * over the frames that carry it and writes public/press/launcher/:
 *
 *   librecorsa-cover-600x900.jpg    portrait cover: Playnite, Steam library capsule, SteamGridDB grid, Heroic, Lutris.
 *                                   The logo and car sit in the middle 600 x 800, which Playnite's default 3:4 grid
 *                                   (fill, cropped) keeps
 *   librecorsa-header-920x430.jpg   wide capsule: Steam's library header, SteamGridDB's horizontal grid. The logo stays
 *                                   inside the middle 920 x 345 too, the 184 x 69 banner shape
 *   librecorsa-hero-3840x1240.jpg   background with no text: Steam's library hero, SteamGridDB hero, Playnite's
 *                                   background. The car sits in the middle 1720 x 760 (Steam's 860 x 380 safe area read
 *                                   at the half-size hero) and inside the 16:9 middle a full-screen background keeps
 *   librecorsa-logo-1280.png        the emblem and wordmark in a row on transparency, 1280 px wide (Steam's library
 *                                   logo, SteamGridDB logo)
 *   librecorsa-logo.svg             the same logo as a vector
 *   librecorsa-icon-256.png, -512.png and librecorsa-icon.ico (16 to 256 px): the emblem, with the small drawing
 *                                   below 32 px like the favicon and the desktop app's icon
 *   thumbs/*.webp                   smaller copies of the three pictures for the press page
 *
 *   --plates <dir>   keep the raw renders there (default: a temporary folder)
 *   --compose-only   reuse the renders already in --plates instead of rendering again
 *   --only <name>    render just that shot (cover, header or hero), for framing
 *   --set <json>     override fields of the shots rendered (with --only), e.g. '{"s":4500,"cam":[-6,1.4,8]}'
 *
 * Needs the repository's RISE Motordrome and LC26 files (both ship in public/) and Chrome; LAUNCHER_ART_CHROME points at
 * another Chromium build. Run `npm run press-kit` afterwards to put the files in the press kit.
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright-core";
import sharp, { type OverlayOptions, type Sharp } from "sharp";
import { LOGO_COLORS, WORDMARK, WORDMARK_TONES } from "../../src/components/ui/logo/geometry";
import { LAUNCHER_ART, LAUNCHER_ART_DIR } from "../../src/lib/press";
import { EMBLEM_TIGHT, emblemPng, ico } from "./brand/raster";
import { emblemMarkup, svgDoc } from "./brand/svg";
import type { LauncherShot, LauncherShotInfo } from "./launcher-art/render";

const ROOT = process.cwd();
const PUBLIC = join(ROOT, "public");
const OUT = join(PUBLIC, LAUNCHER_ART_DIR);

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ktx2": "image/ktx2",
  ".wasm": "application/wasm",
  ".bin": "application/octet-stream",
};

const BASE = {
  trackId: "rwanda_official",
  liveryId: "librecorsa",
  cloud: 0.3,
  cloudSeed: 211,
} as const;

/** Each format is rendered at twice its size and scaled down: smoother edges and less shimmer on the road */
const SHOTS: LauncherShot[] = [
  {
    ...BASE,
    name: "cover",
    width: 1200,
    height: 1800,
    s: 860,
    // 20 degrees off the nose from the right, low, the car in the lower half under open sky for the logo
    cam: [-3.36, 0.85, 9.2],
    look: [0.37, 2.05, 1.1],
    fovDeg: 40,
    sunRelDeg: -65,
    sunElevationDeg: 10,
  },
  {
    ...BASE,
    name: "header",
    width: 1840,
    height: 860,
    s: 860,
    // the car in the right half, the left half for the logo
    cam: [-6.8, 1.05, 8.4],
    look: [0, 0.7, -2.4],
    fovDeg: 24,
    sunRelDeg: -60,
    sunElevationDeg: 10,
  },
  {
    ...BASE,
    name: "hero",
    width: 7680,
    height: 2480,
    s: 860,
    // the car in the middle 1720 x 760, calm road at the bottom left where Steam's logo goes by default
    cam: [-5.94, 0.9, 7.56],
    look: [0.39, 0.55, 0.61],
    fovDeg: 22,
    sunRelDeg: -60,
    sunElevationDeg: 10,
  },
];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function launchBrowser(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    ...(process.env.LAUNCHER_ART_CHROME ? { executablePath: process.env.LAUNCHER_ART_CHROME } : { channel: "chrome" }),
    args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"],
  });
}

/** Renders each shot to `<plates>/<name>.png` in a fresh browser */
async function renderPlates(plates: string, only?: string): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), "launcher-art-"));
  await build({
    entryPoints: [join(ROOT, "scripts/site/launcher-art/render.ts")],
    bundle: true,
    format: "esm",
    outfile: join(work, "render.js"),
    tsconfig: join(ROOT, "tsconfig.json"),
    define: {
      "process.env.NEXT_PUBLIC_BASE_PATH": '""',
      "process.env.NEXT_PUBLIC_HOSTED_CONTENT": '""',
      "process.env.NODE_ENV": '"production"',
    },
    logLevel: "warning",
  });
  writeFileSync(
    join(work, "index.html"),
    '<!doctype html><meta charset="utf-8"><body style="margin:0;background:#090b10;overflow:hidden"><script type="module" src="/__launcher-art/render.js"></script>',
  );
  const missing = new Set<string>();
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const file = url.pathname.startsWith("/__launcher-art/")
      ? join(work, url.pathname.slice("/__launcher-art/".length) || "index.html")
      : normalize(join(PUBLIC, decodeURIComponent(url.pathname)));
    if (!file.startsWith(work) && !file.startsWith(PUBLIC)) return void res.writeHead(403).end();
    if (!existsSync(file) || !statSync(file).isFile()) {
      missing.add(url.pathname);
      return void res.writeHead(404).end();
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;

  try {
    const set = arg("--set");
    for (const listed of SHOTS.filter((s) => !only || s.name === only)) {
      const shot: LauncherShot = set ? { ...listed, ...(JSON.parse(set) as Partial<LauncherShot>) } : listed;
      const browser = await launchBrowser();
      try {
        const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: 1 });
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
        const encoded = Buffer.from(JSON.stringify(shot)).toString("base64");
        await page.goto(`http://127.0.0.1:${port}/__launcher-art/?shot=${encodeURIComponent(encoded)}`);
        const state = await page
          .waitForFunction(() => (window.__artReady ? "ready" : window.__artError ? `error:${window.__artError}` : null), undefined, {
            timeout: 180_000,
          })
          .then((h) => h.jsonValue() as Promise<string>);
        if (state.startsWith("error:")) throw new Error(`${shot.name}: ${state.slice(6)}`);
        const info = (await page.evaluate(() => window.__artInfo)) as LauncherShotInfo;
        // The canvas itself (the drawing buffer is kept): a page screenshot sometimes times out on a frame this large
        const dataUrl = await page.evaluate(() => document.querySelector("canvas")!.toDataURL("image/png"));
        writeFileSync(join(plates, `${shot.name}.png`), Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"));
        console.log(`  ok  ${shot.name} ${shot.width}x${shot.height}  car ${info.carPos.join(",")} box ${info.carBox.join(",")}  sky ${info.physicalSkyReady ? "physical" : "classic"}`);
        if (errors.length) console.log(`      page errors: ${errors.slice(0, 3).join(" | ")}`);
      } finally {
        await browser.close().catch(() => {});
      }
    }
  } finally {
    server.close();
    rmSync(work, { recursive: true, force: true });
  }
  if (missing.size) console.log(`  not in this copy (served 404): ${[...missing].join(", ")}`);
}

// ---- The logo

const wordmarkPaths = () =>
  `<path d="${WORDMARK.libre}" fill="${WORDMARK_TONES["on-dark"].libre}"/>` +
  `<path d="${WORDMARK.corsa}" fill="${WORDMARK_TONES["on-dark"].corsa}"/>`;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The wordmark's ink in font units, measured on a large raster so the slanted letters' overhang is included */
async function wordmarkInk(): Promise<Box> {
  const span = WORDMARK.width + WORDMARK.overhang + 400;
  const pxPerUnit = 0.5;
  const svg = svgDoc(wordmarkPaths(), { viewBox: `-200 0 ${span} ${WORDMARK.em}`, width: span * pxPerUnit });
  const { info } = await sharp(Buffer.from(svg)).trim({ threshold: 1 }).toBuffer({ resolveWithObject: true });
  const left = -(info.trimOffsetLeft ?? 0) / pxPerUnit - 200;
  const top = -(info.trimOffsetTop ?? 0) / pxPerUnit;
  const x = Math.floor(left);
  const y = Math.floor(top);
  return { x, y, w: Math.ceil(left + info.width / pxPerUnit) - x, h: Math.ceil(top + info.height / pxPerUnit) - y };
}

/** The wordmark alone as an SVG cropped to its ink, `px` wide */
const wordmarkSvg = (ink: Box, px: number) =>
  svgDoc(wordmarkPaths(), { viewBox: `${ink.x} ${ink.y} ${ink.w} ${ink.h}`, width: px, title: "Nepal Racing" });

/**
 * The launcher logo: the emblem and the wordmark in one row, with no tagline (it would be unreadable at launcher sizes).
 * Proportions are the large lock-up's (wordmark size and gap against the emblem), the capitals centred on the emblem.
 */
function titleLogo(ink: Box): { inner: string; viewBox: string; width: number; height: number } {
  const L = { mark: 64, word: 41.6, gap: 16 };
  const unit = 128 / L.mark;
  const ws = (L.word * unit) / WORDMARK.em;
  const capMid = WORDMARK.baseline - WORDMARK.capHeight / 2;
  const emblemLeft = (128 - EMBLEM_TIGHT) / 2;
  const emblemRight = emblemLeft + EMBLEM_TIGHT;
  const tx = emblemRight + L.gap * unit - ink.x * ws;
  const ty = 64 - capMid * ws;
  const right = tx + (ink.x + ink.w) * ws;
  // a hair of transparent margin, so no edge pixel of the emblem or the last letter is cut in a raster
  const pad = 2;
  const width = Math.ceil(right - emblemLeft) + 2 * pad;
  const height = EMBLEM_TIGHT + 2 * pad;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return {
    inner:
      emblemMarkup("color", "full", "lclogo") +
      `<g transform="translate(${r(tx)} ${r(ty)}) scale(${r(ws)})">${wordmarkPaths()}</g>`,
    viewBox: `${emblemLeft - pad} ${emblemLeft - pad} ${width} ${height}`,
    width,
    height,
  };
}

// ---- Composition

/** A soft dark halo under a transparent layer, so light letters hold on a bright patch of sky */
async function shadowOf(layer: Buffer, blur: number, opacity: number): Promise<{ input: Buffer; pad: number }> {
  const pad = Math.ceil(blur * 3);
  // one step per pipeline: sharp runs a pipeline's operations in its own order, not the order they are written
  const mask = await sharp(layer).ensureAlpha().extractChannel("alpha").toColourspace("b-w").png().toBuffer();
  const padded = await sharp(mask)
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0 } })
    .png()
    .toBuffer();
  const alpha = await sharp(padded).linear(opacity, 0).blur(blur).toColourspace("b-w").png().toBuffer();
  const { width, height } = await sharp(alpha).metadata();
  const input = await sharp({ create: { width: width!, height: height!, channels: 3, background: LOGO_COLORS.void } })
    .joinChannel(alpha)
    .png()
    .toBuffer();
  return { input, pad };
}

/** A void-coloured fade over the frame: `stops` are [offset 0..1, opacity] along `dir` */
function fade(width: number, height: number, dir: "down" | "right", stops: [number, number][]): Buffer {
  const [x2, y2] = dir === "down" ? [0, 1] : [1, 0];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<defs><linearGradient id="f" x1="0" y1="0" x2="${x2}" y2="${y2}">` +
    stops.map(([o, a]) => `<stop offset="${o}" stop-color="${LOGO_COLORS.void}" stop-opacity="${a}"/>`).join("") +
    `</linearGradient></defs><rect width="${width}" height="${height}" fill="url(#f)"/></svg>`;
  return Buffer.from(svg);
}

/**
 * The emblem over the wordmark, centred on (cx, top), each with its halo: the cover and the wide cover's logo.
 * Returns the layers to composite and the block's bottom edge.
 */
async function stackedLogo(ink: Box, cx: number, top: number, emblemPx: number, wordPx: number, gap: number) {
  const emblem = await emblemPng("full", emblemPx);
  const word = await sharp(Buffer.from(wordmarkSvg(ink, wordPx))).png().toBuffer();
  const wordH = (await sharp(word).metadata()).height!;
  const ex = Math.round(cx - emblemPx / 2);
  const wx = Math.round(cx - wordPx / 2);
  const wy = Math.round(top + emblemPx + gap);
  const layers: OverlayOptions[] = [];
  for (const [img, x, y] of [
    [emblem, ex, Math.round(top)],
    [word, wx, wy],
  ] as const) {
    const halo = await shadowOf(img, Math.max(4, wordPx / 60), 0.55);
    layers.push({ input: halo.input, left: x - halo.pad, top: y - halo.pad });
  }
  layers.push({ input: emblem, left: ex, top: Math.round(top) }, { input: word, left: wx, top: wy });
  return { layers, bottom: wy + wordH };
}

const jpeg = (img: Sharp, quality: number) =>
  img.jpeg({ quality, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer();

const fileOf = (prefix: string) => {
  const f = LAUNCHER_ART.find((a) => a.file.startsWith(prefix));
  if (!f) throw new Error(`src/lib/press.ts LAUNCHER_ART has no ${prefix}*`);
  return f;
};

async function compose(plates: string): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const written: string[] = [];
  const put = (file: string, data: string | Buffer) => {
    writeFileSync(join(OUT, file), data);
    written.push(`${LAUNCHER_ART_DIR}/${file} (${(Buffer.byteLength(data) / 1024).toFixed(0)} KB)`);
  };
  const plate = (name: string) => {
    const p = join(plates, `${name}.png`);
    if (!existsSync(p)) throw new Error(`no render ${p}: run without --compose-only`);
    return p;
  };
  const ink = await wordmarkInk();

  // Logo: the SVG and a 1280 px wide PNG (Steam's library logo is 1280 wide and/or 720 tall)
  const logo = titleLogo(ink);
  const logoSpec = fileOf("librecorsa-logo-1280");
  const logoH = Math.round((logoSpec.width * logo.height) / logo.width);
  if (logoH !== logoSpec.height) throw new Error(`the logo is ${logoSpec.width} x ${logoH}: update LAUNCHER_ART in src/lib/press.ts`);
  const logoSvg = svgDoc(logo.inner, { viewBox: logo.viewBox, width: logoSpec.width, title: "Nepal Racing" });
  put("librecorsa-logo.svg", logoSvg);
  put(logoSpec.file, await sharp(Buffer.from(logoSvg)).png({ compressionLevel: 9 }).toBuffer());

  // Icons: the emblem on transparency, the small drawing below 32 px as in favicon.ico and the desktop app's icon.ico
  put("librecorsa-icon-512.png", await emblemPng("full", 512));
  put("librecorsa-icon-256.png", await emblemPng("full", 256));
  const frames = await Promise.all(
    [16, 24, 32, 48, 64, 128, 256].map(async (size) => ({ size, data: await emblemPng(size <= 32 ? "small" : "full", size) })),
  );
  put("librecorsa-icon.ico", ico(frames));

  // Cover, 600 x 900: Playnite crops it to 3:4 by default (600 x 800 from the middle), so the logo starts below y 50
  {
    const { width: w, height: h, file } = fileOf("librecorsa-cover");
    const base = await sharp(plate("cover")).resize(w, h, { kernel: "lanczos3" }).toBuffer();
    const logoLayers = await stackedLogo(ink, w / 2, 104, 104, 500, 22);
    const img = sharp(base).composite([
      { input: fade(w, h, "down", [[0, 0.82], [0.3, 0.55], [0.6, 0]]) },
      ...logoLayers.layers,
    ]);
    put(file, await jpeg(img, 90));
  }

  // Wide cover, 920 x 430: the logo in the left half, inside the middle 920 x 345 (the 184 x 69 banner shape)
  {
    const { width: w, height: h, file } = fileOf("librecorsa-header");
    const base = await sharp(plate("header")).resize(w, h, { kernel: "lanczos3" }).toBuffer();
    const emblemPx = 92;
    const wordPx = 344;
    const gap = 18;
    const blockH = emblemPx + gap + Math.round((wordPx * ink.h) / ink.w);
    const logoLayers = await stackedLogo(ink, 214, (h - blockH) / 2, emblemPx, wordPx, gap);
    const img = sharp(base).composite([
      { input: fade(w, h, "right", [[0, 0.84], [0.34, 0.6], [0.62, 0]]) },
      ...logoLayers.layers,
    ]);
    put(file, await jpeg(img, 90));
  }

  // Background, 3840 x 1240: no text (Steam lays the logo over it)
  {
    const { width: w, height: h, file } = fileOf("librecorsa-hero");
    const img = sharp(plate("hero")).resize(w, h, { kernel: "lanczos3" });
    put(file, await img.jpeg({ quality: 86, mozjpeg: true }).toBuffer());
  }

  // WebP thumbnails of the three pictures for the press page (the downloads stay full size)
  mkdirSync(join(OUT, "thumbs"), { recursive: true });
  for (const [prefix, width] of [["librecorsa-cover", 400], ["librecorsa-header", 690], ["librecorsa-hero", 1280]] as const) {
    const { file } = fileOf(prefix);
    const thumb = await sharp(join(OUT, file)).resize(width, null, { kernel: "lanczos3" }).webp({ quality: 80 }).toBuffer();
    put(`thumbs/${file.replace(/\.jpg$/, ".webp")}`, thumb);
  }

  console.log(written.join("\n"));
}

async function main(): Promise<void> {
  const platesArg = arg("--plates");
  const plates = platesArg ?? mkdtempSync(join(tmpdir(), "launcher-plates-"));
  mkdirSync(plates, { recursive: true });
  try {
    if (!process.argv.includes("--compose-only")) await renderPlates(plates, arg("--only"));
    if (!process.argv.includes("--render-only")) await compose(plates);
  } finally {
    if (!platesArg) rmSync(plates, { recursive: true, force: true });
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
