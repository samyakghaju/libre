/**
 * Seals the hosted models already on R2 in place (docs/HOSTED-CONTENT.md, step 5): each GLB is fetched from the site,
 * sealed with the content key and put back at the same path. Only the encoding changes: the bytes sealed are the ones
 * the site serves, so a local copy that is older than R2's never replaces it, and track data, sounds and images are not
 * touched.
 *
 *   npm run seal-hosted -- --dry-run public/cars public/tracks    what would be sealed (no key, no upload)
 *   npm run seal-hosted -- public/cars public/tracks               seal them
 *   npm run seal-hosted -- public/tracks/monaco                    one circuit
 *
 * The folders only name the models: every *.glb under them is looked up at the same path on the site. One the site
 * doesn't have is skipped, and one that is sealed already is left as it is, so a cut-off run can simply be run again.
 * Models made from Creative Commons models are never sealed (PLAIN_MODELS in scripts/lib/content-seal.mjs).
 * The key comes from LIBRECORSA_CONTENT_KEY, the file LIBRECORSA_CONTENT_KEY_FILE names, or `.content-key` at the
 * repository's root (scripts/lib/content-seal.mjs). Needs `wrangler login` (or CLOUDFLARE_API_TOKEN).
 *
 * Cloudflare keeps the plain files at the edge until the next deploy: re-run the deploy afterwards.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isSealed, loadContentKeys, open, seal, staysPlain } from "../lib/content-seal.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PUBLIC = path.join(ROOT, "public");
const BUCKET = "librecorsa-assets";
const ORIGIN = (process.env.LIBRECORSA_SITE || "https://librecorsa.org").replace(/\/+$/, "");
const TRIES = 3;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const targets = args.filter((a) => a !== "--dry-run");
if (!targets.length) {
  console.error("Usage: node scripts/site/seal-hosted.mjs [--dry-run] <folder or .glb under public/> ...");
  process.exit(1);
}

const keys = loadContentKeys().keys;
if (!dryRun && !keys.length) {
  console.error("No content key here (LIBRECORSA_CONTENT_KEY, LIBRECORSA_CONTENT_KEY_FILE or .content-key): nothing was sealed");
  process.exit(1);
}

const found = new Set();
const walk = (p) => {
  if (statSync(p).isDirectory()) for (const e of readdirSync(p)) walk(path.join(p, e));
  else if (!path.basename(p).startsWith(".") && p.toLowerCase().endsWith(".glb")) found.add(p);
};
for (const t of targets) {
  const abs = path.resolve(t);
  if (!abs.startsWith(PUBLIC + path.sep)) {
    console.error(`${t}: not under public/`);
    process.exit(1);
  }
  walk(abs);
}
// A model in the repository is served from the site's own files (out/), never from R2: sealing a copy onto R2 would
// change nothing anyone downloads
const tracked = spawnSync("git", ["ls-files", "-z", "--", "public"], { cwd: ROOT, encoding: "utf8" });
if (tracked.status !== 0) {
  console.error("git ls-files failed: run this in the repository");
  process.exit(1);
}
const inRepo = new Set(tracked.stdout.split("\0").filter(Boolean).map((f) => f.replace(/^public\//, "")));
const named = [...found].map((f) => path.relative(PUBLIC, f).split(path.sep).join("/")).sort();
const hosted = named.filter((k) => !inRepo.has(k));
// Made from Creative Commons models: their licences don't allow sealing them
const keysToSeal = hosted.filter((k) => !staysPlain(k));
const leftPlain = hosted.length - keysToSeal.length;
console.log(
  `${keysToSeal.length} hosted model(s) named` +
    (named.length > hosted.length ? ` (${named.length - hosted.length} in the repository left out)` : "") +
    (leftPlain ? ` (${leftPlain} made from Creative Commons models left plain)` : "") +
    `; fetching each from ${ORIGIN}${dryRun ? " (dry run: nothing is sealed or uploaded)" : ""}`
);

/** The site's copy of a file, past the edge cache; null when the site doesn't have it */
async function fetchLive(key) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${ORIGIN}/${key.split("/").map(encodeURIComponent).join("/")}?seal=${Date.now()}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // A missing file can come back as the site's page
      if ((res.headers.get("content-type") ?? "").startsWith("text/html")) return null;
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (attempt >= TRIES) throw new Error(`${key}: ${err instanceof Error ? err.message : err}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

const work = mkdtempSync(path.join(tmpdir(), "lc-seal-"));
const counts = { sealed: 0, already: 0, absent: 0, failed: 0 };
let plainBytes = 0;
let sealedBytes = 0;
try {
  for (const key of keysToSeal) {
    let body;
    try {
      body = await fetchLive(key);
    } catch (err) {
      console.error(`FAIL ${err instanceof Error ? err.message : err}`);
      counts.failed++;
      continue;
    }
    if (!body) {
      console.log(`not on the site: ${key}`);
      counts.absent++;
      continue;
    }
    if (isSealed(body)) {
      counts.already++;
      continue;
    }
    if (body.subarray(0, 4).toString("latin1") !== "glTF") {
      console.error(`FAIL ${key}: the site's copy is not a GLB, left as it is`);
      counts.failed++;
      continue;
    }
    plainBytes += body.length;
    if (dryRun) {
      console.log(`would seal ${key} (${(body.length / 1048576).toFixed(1)} MB)`);
      counts.sealed++;
      continue;
    }
    const sealed = seal(body, keys[0]);
    // Opened again before it goes up: what replaces the site's copy must give back exactly its bytes
    if (!open(sealed, keys).equals(body)) {
      console.error(`FAIL ${key}: the sealed copy doesn't open to the site's bytes, left as it is`);
      counts.failed++;
      continue;
    }
    const file = path.join(work, "model.glb");
    writeFileSync(file, sealed);
    let ok = false;
    let err = "";
    for (let attempt = 1; attempt <= TRIES && !ok; attempt++) {
      const r = spawnSync("npx", ["wrangler", "r2", "object", "put", `${BUCKET}/${key}`, "--file", file, "--content-type", "model/gltf-binary", "--remote"], {
        cwd: ROOT,
        stdio: ["ignore", "ignore", "pipe"],
        encoding: "utf8",
      });
      ok = r.status === 0;
      err = (r.stderr ?? "").trim().split("\n").slice(-2).join(" ");
    }
    if (!ok) {
      console.error(`FAIL ${key}: ${err}`);
      counts.failed++;
      continue;
    }
    sealedBytes += sealed.length;
    counts.sealed++;
    console.log(`sealed ${key} (${(body.length / 1048576).toFixed(1)} → ${(sealed.length / 1048576).toFixed(1)} MB)`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(
  `${dryRun ? "would seal" : "sealed"} ${counts.sealed} (${(plainBytes / 1048576).toFixed(1)} MB plain` +
    (dryRun ? ")" : ` → ${(sealedBytes / 1048576).toFixed(1)} MB)`) +
    `, ${counts.already} sealed already, ${counts.absent} not on the site, ${counts.failed} failed`
);
if (!dryRun && counts.sealed) console.log("Re-run the deploy so Cloudflare's edge drops the plain copies it holds");
if (counts.failed) process.exit(1);
