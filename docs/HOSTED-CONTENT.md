# Sealed hosted models

The hosted cars and circuits (the ones on librecorsa.org only, see `src/lib/hosted-content.ts`) are uploaded to the
`librecorsa-assets` R2 bucket **sealed**: every GLB is gzip-compressed and then encrypted with a key that is not in the
repository. A file copied from the site, from the browser's cache or from the desktop app's cache folder doesn't
open in Blender or any other glTF tool. The game opens it in memory and loads it as before.

This deters copying. It does not stop a determined person, see [What it doesn't stop](#what-it-doesnt-stop).

What is sealed: car, cockpit and circuit GLBs, venue files (`<venue>.shared.<build>.glb`, `<layout>.layout.<build>.glb`),
scenery GLBs and the phone models (`.ktx2.<build>.glb`, whose KTX2 textures are inside the GLB). What isn't: track
data (`track_data.json`), sounds, livery and thumbnail images, music. Sounds are the next candidate.

Models made from Creative Commons models aren't sealed either: the LC26's, the LC25's and the LC-LMDH's bodies (CC BY
4.0), the Mercedes-AMG GT3 Evo and the BMW M4 GT3 Evo (CC BY-NC-SA 4.0), the KA100 Kart's body (CC BY-NC-ND 4.0), and
RISE Motordrome's trees (`scenery/foliage.glb`, CC BY 4.0). A CC 4.0 licence doesn't allow technological measures that
keep people from what it lets them do (its section 2(a)(5)(C)), so `PLAIN_MODELS` in `scripts/lib/content-seal.mjs`
keeps them plain: `upload-hosted` sends them unsealed, `seal-hosted` leaves them alone, and the desktop app's seed
(`fetch-launcher-seed.mjs`) wants them plain. `verify-sealed-content` checks the list against the cars' licences, so a
new car made from a CC model fails it until its folder is on the list.

What still loads plain: the unsealed models above, plain files a developer puts in `public/`, and players' mod
packages. A file without the seal's magic bytes is used as it is. The repository itself carries no car or circuit
model.

## How it works

| Where | What |
| :-- | :-- |
| `scripts/lib/content-seal.mjs` | The container, Node side: seal, open, read the key |
| `scripts/site/upload-hosted.mjs` | Seals every GLB on its way to R2 (after the car models' meshopt compression) |
| `scripts/site/content-seal.mjs` | `npm run content-seal`: make a key, seal or open one file, check a file or a URL |
| `src/lib/sealed-content.ts` | The game side: WebCrypto AES-GCM and `DecompressionStream`, with clear errors |
| `src/lib/render/gltf-loader.ts` | Every model the game loads goes through `createGltfLoader()`, which opens sealed files when it parses them |
| `next.config.ts`, `src/lib/content-key-mask.ts` | Hand the key to the bundle masked |
| `scripts/verify/verify-sealed-content.ts` | Round trip, plain passthrough, wrong key, no key, damaged files, the loader |

The container:

| Offset | Bytes | |
| --: | --: | :-- |
| 0 | 4 | `LCE1` |
| 4 | 1 | format version, 1 |
| 5 | 1 | key id: the first byte of the SHA-256 of the key |
| 6 | 12 | random IV |
| 18 | n | AES-256-GCM ciphertext of the gzip-compressed GLB (bytes 0 to 17 are its additional data) |
| 18 + n | 16 | GCM tag |

The GLB is compressed before it is encrypted because encrypted bytes don't compress: Cloudflare's brotli would gain
nothing on the way, and transfers would grow. The download itself is unchanged (three's `FileLoader`, with the
`X-File-Size` progress the loading screen reads); the file is opened when the loader parses it. File paths don't
change, so the Worker, the service worker (`public/sw.js`) and the desktop app's mirror (`launcher/mirror.go`) keep and
serve the sealed bytes as they are.

What it costs, measured on an M-series Mac (1 Dec 2026, with the Las Vegas Strip Circuit, the largest circuit, 85 MB):
opening takes about 0.2 s (decrypt and decompress), and the sealed file is 34 MB, where Cloudflare's brotli sends the
plain one in about 31 MB, so a download grows by about 8 to 11 % on the largest circuits (3 % on RISE Motordrome).
For a moment the decrypted and decompressed copies are in memory together, about two and a half times the GLB's size.

## The key

One AES-256 key: 32 random bytes, written as base64. It lives in the repository secret **`LIBRECORSA_CONTENT_KEY`**,
in the maintainer's own copy (an environment variable, or a file), and in nothing that is committed.

- CI hands it to every build that serves hosted models: `deploy-pages.yml` (the site), the export job of
  `release-launcher.yml` (the desktop app) and `release-apple.yml` (the App Store app). The Android app opens the site.
- `next.config.ts` reads `LIBRECORSA_CONTENT_KEY` and puts it in the bundle masked, as `LC_CONTENT_SEAL`. The name has
  no `NEXT_PUBLIC_` prefix on purpose: Next copies a `NEXT_PUBLIC_` value into the bundle as written wherever code reads
  it.
- A build without the key (a clone, a fork, the pull-request checks) can't open sealed files. Its loading screen says
  "This copy of Nepal Racing can't open the cars and circuits hosted on librecorsa.org", the console says why, and stand-in
  geometry is shown. The repository's own content plays as usual. A copy built from the public repository therefore
  can't use the hosted content, which is intended.
- Changing the key: set the secret to `new,old` (comma-separated; the first one seals, every one opens), deploy and
  release, re-upload the GLBs with the new key, and later drop the old one. Copies that players' browsers and apps
  already keep then still open while they are replaced.

## Uploading

```bash
npm run upload-hosted -- public/cars/<id> public/tracks/<id>     # GLBs go up sealed
npm run upload-hosted -- --dry-run public/tracks/<id>            # what would be sealed, and the sealed sizes (no key needed)
npm run upload-hosted -- --plain public/cars/<id>                # unsealed, as before sealing
npm run seal-hosted -- --dry-run public/cars public/tracks      # which models on the site are still plain
npm run seal-hosted -- public/cars public/tracks                # seal the site's own copies in place
npm run content-seal -- check https://librecorsa.org/tracks/<id>/<id>.glb   # is the live file sealed, and does it open
```

`upload-hosted` sends the files in `public/` as they are on this machine, track data and sounds included: a local copy
older than R2's would replace it. To seal what is already hosted, use `seal-hosted`: it fetches each model from the
site, seals those bytes and puts them back at the same path, and touches nothing but GLBs. The folders only name the
models (a hosted model with no local file isn't seen), and models committed to the repository are left out.

The key comes from `LIBRECORSA_CONTENT_KEY`, else from the file `LIBRECORSA_CONTENT_KEY_FILE` names, else from
`.content-key` at the repository's root (gitignored). Without one, an upload stops before sending anything. Files in
`public/` stay plain on disk. As before, Cloudflare keeps the old file at the edge until the next deploy.

## Working with a key (contributors)

The owner hands the key to trusted contributors privately: never in an issue, a pull request, a commit, a log or a
public chat. With it, `npm run dev` opens sealed files fetched from librecorsa.org. Put it in `.env.local` (gitignored):

```bash
LIBRECORSA_CONTENT_KEY=<the key>
```

Without the key, plain files in `public/` still work as before.

- WebCrypto runs on secure pages only: `localhost`, `127.0.0.1` and https. A page opened over plain http on a LAN
  address (another device testing the dev server) can't open sealed files; use an https address for those.
- Scripts that read GLBs from disk (the verify suites, headless races) need plain files: `npm run content-seal -- open
  <sealed> <plain>`, or fetch them and open them in the same step.

## Rollout

Installed desktop apps and cached web pages built without sealing support can't open sealed files, so sealing
support goes live first and the files are sealed after. Nothing here is automatic: the owner does each step.

1. **Make the key**: `npm run content-seal -- keygen` (or `openssl rand -base64 32`). Keep a copy somewhere safe (a
   password manager): a lost key means re-uploading every GLB with a new one.
2. **Add the repository secret** `LIBRECORSA_CONTENT_KEY` (Settings, Secrets and variables, Actions) with that value,
   and keep the same value locally (`LIBRECORSA_CONTENT_KEY`, or `.content-key`).
3. **Deploy the site** with this change (push to `main`). The game now opens sealed files and still loads plain ones;
   nothing on R2 changes. Check a page source or two for the key: it must not appear as written.
4. **Wait a day or two.** Web players get the new game with their next page load, and the service worker's offline
   copy follows. The desktop app 0.3.0 plays the live site when online (`launcher/mirror.go`), so it runs the new game
   too, without an update. A tab left open since before step 3 runs the old game until it is reloaded.
5. **Seal the hosted GLBs in place**: `npm run seal-hosted -- public/cars public/tracks` (`--dry-run` first). It seals
   the site's own copies, so nothing older from this machine replaces them. Then re-run the deploy so Cloudflare's edge
   serves the new files, and check a few URLs with `npm run content-seal -- check <url>`.
6. **Release desktop 0.4.0** (tag `launcher-v0.4.0`). Its export job checks every model it bundles is sealed and
   opens with the build's key, so this comes after step 5 once RISE Motordrome and the LC26 are hosted-only
   (`scripts/site/dev-content.json`). Installed 0.3.0 apps update themselves to it (the signed `launcher-latest.json`).
7. **The App Store app** builds with the key from its first release (`release-apple.yml`).

RISE Motordrome and the LC26 moving to R2 (the hosted-only change) follow the same rule: R2 serves them only once
the deploy that drops them from the repository is live, and RISE is the circuit every new player starts on. Upload them
sealed only if that deploy comes with or after step 3, after the wait; before that, upload them with `--plain` and
seal them in step 5.

The LC25 followed later, the same way: its folder (`public/cars/lc25/`) goes up to R2 before the deploy that drops it
from the repository, from a copy that still has the files (`npm run upload-hosted -- public/cars/lc25`). Its model is
made from a CC BY 4.0 model, so it goes up plain whatever the step, and needs no key.

What an installed desktop app 0.3.0 does meanwhile: online, it serves the live site's pages and scripts, so after step
3 it opens sealed files like the website. Offline, it serves what it kept from its last online run: pages and models
kept together, both from before or both from after the change, so they match. With nothing kept, it serves the export
bundled with it, whose RISE Motordrome and LC26 are plain. Within six hours of starting online it offers 0.4.0, once
released, and installs it at the next start.

## What it doesn't stop

The key is in every build that can open the files: masked in the JavaScript bundle, not hidden. Someone determined can:

- read the key out of the bundle (the mask is undone by code that ships beside it), then open every file;
- set a breakpoint after `openSealed` in the browser's developer tools and save the decrypted GLB;
- capture the meshes and textures from the GPU (a WebGL frame capture), or export the loaded scene from the console;
- run their own copy of the game with the key to extract everything.

Sealing keeps casual copies out of 3D tools and asset rippers that work on files: the cache folders and the site's
URLs no longer give a usable model. It is a deterrent, and the licences the hosted content is used under still apply.
