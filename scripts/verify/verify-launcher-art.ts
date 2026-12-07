/**
 * The launcher art in public/press/launcher/ (`npm run launcher-art`) against its list in src/lib/press.ts: every file
 * is there at the size its entry and its name give; the pictures are JPEGs with no transparency and the logo and icons
 * PNGs on transparency, the logo with a clear edge so no letter is cut; the ICO holds the 16 to 256 px frames, the
 * same as the desktop app's icon; the press page's thumbnails exist; the files stay small; the press kit ZIP
 * (`npm run press-kit`) carries every file in its launcher/ folder; and the desktop app's art/ folder (what
 * launcher/build.mjs copies) and its Add to Steam (launcher/steam.go) find the files they name.
 *
 *   npx tsx scripts/verify/verify-launcher-art.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { LAUNCHER_ART, LAUNCHER_ART_DIR, PRESS_KIT_ZIP } from "../../src/lib/press";
import { icoFrames } from "../site/brand/raster";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(76)} ${detail}`);
  if (!ok) failed++;
}

const PUBLIC = join(process.cwd(), "public");
const DIR = join(PUBLIC, LAUNCHER_ART_DIR);
const KB = 1024;
/** Upper bounds per file, generous over what they are now */
const BUDGET_KB: Record<string, number> = { jpg: 250, png: 80, svg: 20, ico: 60 };
const HERO_BUDGET_KB = 1200;

async function main(): Promise<void> {
  const missing = LAUNCHER_ART.filter((a) => !existsSync(join(DIR, a.file))).map((a) => a.file);
  check("every listed launcher file is in public/press/launcher", missing.length === 0, missing.join(", "));
  if (missing.length) process.exit(1);

  for (const a of LAUNCHER_ART) {
    const path = join(DIR, a.file);
    const ext = a.file.split(".").pop()!;
    const kb = statSync(path).size / KB;
    const budget = a.file.includes("hero") ? HERO_BUDGET_KB : BUDGET_KB[ext];
    check(`${a.file} stays under ${budget} KB`, kb <= budget, `${kb.toFixed(0)} KB`);

    const named = a.file.match(/-(\d+)x(\d+)\./);
    if (named) check(`${a.file}: its entry's size is the one in its name`, `${a.width}x${a.height}` === `${named[1]}x${named[2]}`);

    if (ext === "jpg" || ext === "png") {
      const meta = await sharp(path).metadata();
      check(`${a.file} is ${a.width} x ${a.height}`, meta.width === a.width && meta.height === a.height, `${meta.width} x ${meta.height}`);
      check(`${a.file} is a ${ext === "jpg" ? "JPEG with no alpha" : "PNG with alpha"}`, ext === "jpg" ? meta.format === "jpeg" && !meta.hasAlpha : meta.format === "png" && Boolean(meta.hasAlpha));
    }
    if (ext === "svg") {
      const svg = readFileSync(path, "utf8");
      const [, , vw, vh] = (svg.match(/viewBox="([^"]+)"/)?.[1] ?? "0 0 0 0").split(/\s+/).map(Number);
      check(`${a.file}'s view box has the PNG logo's shape`, Math.abs((a.width * vh) / vw - a.height) < 1, `${vw} x ${vh}`);
      check(`${a.file} draws with paths only (no fonts or linked images)`, !/<text|<image|href="http/.test(svg));
    }
  }

  // The logo: transparent corners and a clear outer edge, so the emblem's rim and the last letter are whole
  const logo = LAUNCHER_ART.find((a) => a.file.startsWith("librecorsa-logo") && a.file.endsWith(".png"))!;
  const { data, info } = await sharp(join(DIR, logo.file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alphaAt = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
  let edge = 0;
  for (let x = 0; x < info.width; x++) edge = Math.max(edge, alphaAt(x, 0), alphaAt(x, info.height - 1));
  for (let y = 0; y < info.height; y++) edge = Math.max(edge, alphaAt(0, y), alphaAt(info.width - 1, y));
  check(`${logo.file} has a transparent border (nothing cut at the edge)`, edge === 0, `edge alpha max ${edge}`);
  const { info: ink } = await sharp(join(DIR, logo.file)).trim({ threshold: 1 }).toBuffer({ resolveWithObject: true });
  check(`${logo.file}'s ink fills the canvas but for a few pixels`, info.width - ink.width <= 12 && info.height - ink.height <= 12, `ink ${ink.width} x ${ink.height}`);

  for (const icon of LAUNCHER_ART.filter((a) => /icon-\d+\.png$/.test(a.file))) {
    const raw = await sharp(join(DIR, icon.file)).ensureAlpha().raw().toBuffer();
    check(`${icon.file}'s corner is transparent (the badge's cut corner)`, raw[3] === 0);
  }

  // The ICO: every Windows size, each frame a PNG of its size, and the desktop app's icon frame for frame
  const ico = icoFrames(readFileSync(join(DIR, "librecorsa-icon.ico")));
  check("librecorsa-icon.ico holds 16, 24, 32, 48, 64, 128 and 256 px", ico.map((f) => f.size).join(",") === "16,24,32,48,64,128,256", ico.map((f) => f.size).join(","));
  const framesOk = await Promise.all(ico.map(async (f) => {
    const m = await sharp(f.data).metadata();
    return m.format === "png" && m.width === f.size && m.height === f.size;
  }));
  check("every ICO frame is a PNG of its listed size", framesOk.every(Boolean));
  const app = icoFrames(readFileSync(join(process.cwd(), "launcher/icons/icon.ico")));
  const same = ico.length === app.length && ico.every((f, i) => f.size === app[i].size && Buffer.compare(f.data, app[i].data) === 0);
  check("librecorsa-icon.ico is the desktop app's launcher/icons/icon.ico", same);

  // The press page's thumbnails of the three pictures
  for (const a of LAUNCHER_ART.filter((x) => x.file.endsWith(".jpg"))) {
    const thumb = join(DIR, "thumbs", a.file.replace(/\.jpg$/, ".webp"));
    const ok = existsSync(thumb);
    const meta = ok ? await sharp(thumb).metadata() : null;
    const shape = meta ? Math.abs(meta.width! / meta.height! - a.width / a.height) < 0.01 : false;
    check(`thumbs/${a.file.replace(/\.jpg$/, ".webp")} exists at the picture's shape`, ok && shape, meta ? `${meta.width} x ${meta.height}` : "missing");
  }

  // The press kit carries the same bytes
  const zip = join(PUBLIC, PRESS_KIT_ZIP);
  const listing = execFileSync("unzip", ["-l", zip], { encoding: "utf8" });
  const notInKit = LAUNCHER_ART.filter((a) => !listing.includes(`librecorsa-press-kit/launcher/${a.file}`)).map((a) => a.file);
  check("the press kit ZIP has every launcher file in launcher/", notInKit.length === 0, notInKit.join(", "));
  const stale = LAUNCHER_ART.filter((a) => {
    if (notInKit.includes(a.file)) return false;
    const inKit = execFileSync("unzip", ["-p", zip, `librecorsa-press-kit/launcher/${a.file}`], { maxBuffer: 16 * 1024 * 1024 });
    return Buffer.compare(inKit, readFileSync(join(DIR, a.file))) !== 0;
  }).map((a) => a.file);
  check("the press kit's launcher files match public/press/launcher (rerun npm run press-kit)", stale.length === 0, stale.join(", "));

  // The desktop app carries the folder's files as art/ (launcher/build.mjs: every file directly in it, not thumbs/), and
  // Add to Steam copies them into Steam by name (launcher/steam.go)
  const topLevel = readdirSync(DIR, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith(".")).map((e) => e.name);
  const unlisted = topLevel.filter((f) => !LAUNCHER_ART.some((a) => a.file === f));
  check("public/press/launcher holds only the listed files (the desktop app carries each as art/)", unlisted.length === 0, unlisted.join(", "));
  const build = readFileSync(join(process.cwd(), "launcher/build.mjs"), "utf8");
  const artExts = build.match(/\.filter\(\(e\) => e\.isFile\(\) && \/\\\.\(([a-z|]+)\)\$\//)?.[1]?.split("|") ?? [];
  const notCarried = LAUNCHER_ART.filter((a) => !artExts.includes(a.file.split(".").pop()!)).map((a) => a.file);
  check("launcher/build.mjs copies every listed file into the app's art/", artExts.length > 0 && notCarried.length === 0, artExts.length ? notCarried.join(", ") : "its file filter wasn't found");
  const steamGo = readFileSync(join(process.cwd(), "launcher/steam.go"), "utf8");
  const named = [...new Set(steamGo.match(/librecorsa-[a-z0-9x-]+\.(?:jpg|png|ico|svg)/g) ?? [])];
  const unknown = named.filter((f) => !LAUNCHER_ART.some((a) => a.file === f));
  check("every art file launcher/steam.go names is in the art", named.length >= 6 && unknown.length === 0, `${named.length} named${unknown.length ? `; missing ${unknown.join(", ")}` : ""}`);

  console.log(failed ? `\n${failed} check(s) failed` : "\nall launcher art checks passed");
  if (failed) process.exit(1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
