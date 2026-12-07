/**
 * Remakes the press kits from the pictures listed in src/lib/press.ts: `npm run press-kit`.
 *
 * Writes a 1024 × 576 WebP thumbnail of each screenshot for the press page (public/press/screenshots/thumbs/), and
 * public/press/librecorsa-press-kit.zip with the full-size screenshots, the logos and the launcher art (from
 * `npm run launcher-art`); the same for RISE Motordrome's renders in public/press/rise/ (thumbs/ and
 * rise-motordrome-press-kit.zip).
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import {
  LAUNCHER_ART,
  LAUNCHER_ART_DIR,
  PRESS_KIT_ZIP,
  PRESS_SCREENSHOTS,
  RISE_PRESS_KIT_ZIP,
  RISE_RENDERS,
} from "../../src/lib/press";

const PUBLIC = join(process.cwd(), "public");
const SHOTS = join(PUBLIC, "press/screenshots");
const THUMBS = join(SHOTS, "thumbs");
// The logo files come from `npm run brand` (scripts/site/build-brand.ts); run it first when the logo changes
const LOGOS = [
  "branding/librecorsa-logo.svg",
  "branding/librecorsa-logo-on-light.svg",
  "branding/librecorsa-logo-mono.svg",
  "branding/librecorsa-mark.svg",
  "branding/librecorsa-mark-mono.svg",
  "branding/icon-512.png",
  "press/banner.png",
];

async function main(): Promise<void> {
  const missing = PRESS_SCREENSHOTS.filter((s) => !existsSync(join(SHOTS, s.file))).map((s) => s.file);
  if (missing.length) throw new Error(`Missing from public/press/screenshots: ${missing.join(", ")}`);
  const launcher = join(PUBLIC, LAUNCHER_ART_DIR);
  const missingArt = LAUNCHER_ART.filter((a) => !existsSync(join(launcher, a.file))).map((a) => a.file);
  if (missingArt.length) throw new Error(`Missing from public${LAUNCHER_ART_DIR} (npm run launcher-art): ${missingArt.join(", ")}`);

  rmSync(THUMBS, { recursive: true, force: true });
  mkdirSync(THUMBS, { recursive: true });
  for (const s of PRESS_SCREENSHOTS) {
    await sharp(join(SHOTS, s.file))
      .resize(1024, 576, { fit: "cover" })
      .webp({ quality: 80 })
      .toFile(join(THUMBS, s.file.replace(/\.jpg$/, ".webp")));
  }

  const stage = mkdtempSync(join(tmpdir(), "press-kit-"));
  const kit = join(stage, "librecorsa-press-kit");
  mkdirSync(join(kit, "screenshots"), { recursive: true });
  mkdirSync(join(kit, "logos"), { recursive: true });
  mkdirSync(join(kit, "launcher"), { recursive: true });
  for (const s of PRESS_SCREENSHOTS) copyFileSync(join(SHOTS, s.file), join(kit, "screenshots", s.file));
  for (const f of LOGOS) copyFileSync(join(PUBLIC, f), join(kit, "logos", f.split("/").pop()!));
  for (const a of LAUNCHER_ART) copyFileSync(join(launcher, a.file), join(kit, "launcher", a.file));

  const zip = join(PUBLIC, PRESS_KIT_ZIP);
  rmSync(zip, { force: true });
  execFileSync("zip", ["-r", "-X", "-q", zip, "librecorsa-press-kit"], { cwd: stage });
  rmSync(stage, { recursive: true, force: true });
  console.log(`${PRESS_SCREENSHOTS.length} thumbnails and ${PRESS_KIT_ZIP}`);
  await buildRiseKit();
}

/** RISE Motordrome's renders: thumbnails beside them and their own ZIP (the official render stays out of it) */
async function buildRiseKit(): Promise<void> {
  const dir = join(PUBLIC, "press/rise");
  const thumbs = join(dir, "thumbs");
  const missing = RISE_RENDERS.filter((r) => !existsSync(join(dir, r.file))).map((r) => r.file);
  if (missing.length) throw new Error(`Missing from public/press/rise: ${missing.join(", ")}`);
  rmSync(thumbs, { recursive: true, force: true });
  mkdirSync(thumbs, { recursive: true });
  for (const r of RISE_RENDERS) {
    await sharp(join(dir, r.file))
      .resize(1024, 576, { fit: "cover" })
      .webp({ quality: 80 })
      .toFile(join(thumbs, r.file.replace(/\.jpg$/, ".webp")));
  }
  const stage = mkdtempSync(join(tmpdir(), "rise-kit-"));
  const kit = join(stage, "rise-motordrome-press-kit");
  mkdirSync(kit, { recursive: true });
  for (const r of RISE_RENDERS) copyFileSync(join(dir, r.file), join(kit, r.file));
  const zip = join(PUBLIC, RISE_PRESS_KIT_ZIP);
  rmSync(zip, { force: true });
  execFileSync("zip", ["-r", "-X", "-q", zip, "rise-motordrome-press-kit"], { cwd: stage });
  rmSync(stage, { recursive: true, force: true });
  console.log(`${RISE_RENDERS.length} RISE thumbnails and ${RISE_PRESS_KIT_ZIP}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
