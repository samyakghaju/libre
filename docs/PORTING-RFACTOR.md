# Porting a circuit from an rFactor mod

`scripts/tracks/extract_rf1_track.py` converts an rFactor 1 circuit mod into an uncompressed `.glb` and matching settings `.json`, which `scripts/tracks/build_blender_track.py` then builds into a playable Nepal Racing circuit using the shared pipeline described in [Porting circuits](PORTING-TRACKS.md).

Valencia Street Circuit (`valencia`) was the first circuit ported this way, from gonzaluigi's [Valencia Street Circuit Revival](https://www.overtake.gg/downloads/valencia-street-circuit-revival.60374/) mod, used with permission. It is used as the worked example throughout this guide.

## What the converter reads

rFactor 1 circuits use ISI's gMotor 2 format. `extract_rf1_track.py` reads the loose files inside a layout folder and translates them into the named surface meshes and helper splines expected by `build_blender_track.py` (see the module docstring at the top of [`scripts/tracks/extract_rf1_track.py`](../scripts/tracks/extract_rf1_track.py) for the binary layout details):

- **Scene file (`<layout>.scn`):** Lists each mesh instance and its flags. `HATTarget` marks surfaces the tyres stand on, `CollTarget` marks geometry a car can hit, `Moveable` marks objects that can be knocked over (such as trackside signs), and `Render=False` marks invisible posts and rFactor trigger gates (`xfinish`, `xsector*`, `xpitin`, `xpitout`), which are skipped from rendering.
- **Meshes (`.gmt`):** Loose mesh files holding vertex positions, normals, vertex colours, UVs, triangle indices, and materials with their diffuse texture names and alpha-test or double-sided flags. rFactor is left-handed while glTF is right-handed, so every position, normal, and waypoint is mirrored in `z` while keeping triangle winding intact.
- **Waypoints (`<layout>.aiw`):** Provides the lap path (`wp_branchID` 0), the pit lane path (`wp_branchID` 1), track widths and perpendicular vectors used to move the lap waypoints onto the middle of the road (`Track_Centreline`), the starting grid positions in `[GRID]`, and each team's pit stall (`PitPos`) in `[PITS]`.
- **Textures (`.dds`, `.png`, `.tga`, `.jpg`, `.bmp`):** Looked up by filename without extension inside the layout folder. Tiny or uniform maps (such as rFactor's flat colour textures) are turned into plain material colours instead of image files.
- **Track info (`<layout>.gdb`):** Not read automatically by the extractor, but useful to check by hand for venue metadata and the pit lane speed limit (`RacePitKPH` or `NormalPitKPH`).
- **`.mas` archives:** Not read by the extractor. Release mods normally ship the same `.gmt` and texture files loose in the layout folder, and Nepal Racing supplies its own sky.

## Prerequisites

- Everything listed in [Porting circuits](PORTING-TRACKS.md#prerequisites): **Node.js** with `npm install` completed (for the racing-line optimiser, verification scripts, and meshopt compression) and **[uv](https://docs.astral.sh/uv/)**, which runs **Python 3.14** with the packages pinned in `scripts/tracks/requirements.txt`.
- The mod's venue folder containing the layout subfolder with loose `.scn`, `.aiw`, `.gdb`, `.gmt`, and texture files. You do not need rFactor installed.

## Step by step

### 1. Find the layout folder

Locate the mod's venue folder (the directory that lives under `GameData/Locations/<venue>/` in rFactor). Inside it, find the layout folder holding `<layout>.scn`, `<layout>.aiw`, `<layout>.gdb`, and the loose `.gmt` and `.dds` files.

For Valencia, the venue folder was `~/Downloads/ValenciaF1` and the layout folder was `2025`, containing `2025.scn`, `2025.aiw`, `2025.gdb`, and the loose meshes and textures.

### 2. Add an `RF1_TRACKS` entry

Open `scripts/tracks/extract_rf1_track.py` and add an entry to `RF1_TRACKS` modelled on `valencia`:

- `folder`: venue folder name (for reference).
- `layout`: layout subfolder name, which also matches the stem of `<layout>.scn` and `<layout>.aiw`.
- `roles`: ordered list of `(role, regex)` pairs classifying diffuse texture names (see [Surface roles and texture rules](#surface-roles-and-texture-rules)).
- `startLineTexture` (optional): upper-cased texture stem of the painted start/finish line when you want `Track_Start` snapped to the painted line instead of the first waypoint.
- `settings`: the metadata object written to `<id>.json` (`name`, `layout`, `country`, `city`, `type`, `baseAltitudeM`, `pitboxes`, `description`, and `credit`, plus any builder overrides).

### 3. Run the extractor

```bash
uv run --python 3.14 --no-project --with-requirements scripts/tracks/requirements.txt \
  python -P scripts/tracks/extract_rf1_track.py valencia --src ~/Downloads/ValenciaF1 --out-dir <dir>
```

This writes `<dir>/valencia.glb` and `<dir>/valencia.json`. Check the printed face counts by role and any missing mesh or texture messages before building.

### 4. Run the circuit builder

```bash
uv run --python 3.14 --no-project --with-requirements scripts/tracks/requirements.txt \
  python -P scripts/tracks/build_blender_track.py valencia --glb <dir>/valencia.glb
```

The builder loads `<dir>/valencia.json` alongside the GLB automatically, writes `public/tracks/valencia/track_data.json` and `public/tracks/valencia/valencia.glb`, registers the circuit in `public/tracks/index.json`, optimises the F1 and GT3 racing lines, and meshopt-compresses the GLB. See [Running the Blender builder](PORTING-TRACKS.md#running-the-blender-builder) for flags such as `--no-line-opt`, `--no-glb`, `--no-compress`, and `--no-register`.

### 5. Verify and list it locally

```bash
npx tsx scripts/tracks/verify-tracks.ts valencia
NEXT_PUBLIC_HOSTED_CONTENT=1 npx tsx scripts/verify/verify-pit-lanes.ts valencia
NEXT_PUBLIC_HOSTED_CONTENT=1 npx tsx scripts/verify/verify-pit-guide.ts valencia
NEXT_PUBLIC_HOSTED_CONTENT=1 npx tsx scripts/verify/verify-ai-pit-stops.ts --track valencia
npm run home-outlines
```

See [Verification and compression](PORTING-TRACKS.md#verification-and-compression) for checking colliders in the browser with `?colliders=1`, and [Listing the circuit in a local clone](PORTING-TRACKS.md#listing-the-circuit-in-a-local-clone) for showing the circuit in a local build without committing local-only `index.json` entries.

## Surface roles and texture rules

Start by listing the `.dds` (or other image) filenames in the layout folder so you can see how the mod names its road, kerb, run-off, pit lane, grass, gravel, and painted markings.

For each material, `extract_rf1_track.py` takes the first (diffuse) texture's stem in upper case without its extension and tests the `roles` list in order. The first matching regex wins; anything left unmatched falls back to `paint`.

- **`skip`:** Drops faces completely (for example, lit start-light lenses that should not stay permanently glowing).
- **`pit`, `kerb`, `road`, `runoff`, `grass`, `gravel`:** Drivable surface roles. Gently sloped upward-facing triangles (`|normal y| > 0.5`) on `HATTarget` meshes are emitted as `PitLane`, `Kerb`, `Road`, `Runoff`, `Grass`, or `Gravel` meshes for `build_blender_track.py`.
- **`paint`:** Non-drivable textures on `HATTarget` meshes (painted lines, logos, kerbing details). Drawn with a `depthOffset` so they do not Z-fight with the asphalt underneath. Flat `paint` faces beside the lap (at least `5.5 m` from the lap centreline) are emitted as `Runoff` with `depthOffset`, because in rFactor mods they are often pieces of the ground mesh itself rather than overlays.
- **Walls and scenery:** Steep faces of non-drivable, non-`Moveable` `CollTarget` or `HATTarget` meshes near driven ground and taller than `0.15 m` become `Wall`. Everything else becomes `Scenery`, merged by texture.

Valencia's role table in `scripts/tracks/extract_rf1_track.py` shows the pattern:

```python
VALENCIA_ROLES = [
    ('skip', r'^(RD|GRN)GLOW\d*$'),
    ('pit', r'PITLANE'),
    ('kerb', r'RIPPLE|^RMBL'),
    ('road', r'^PISTA_VALENCIA(_PARRILLA|_META|_SOLALINEA)?$'),
    ('runoff', r'^ASFALTO'),
    ('grass', r'GRASS'),
    ('gravel', r'SAND|GRAVEL'),
    ('paint', r''),
]
```

## Pit lane and pit limit

The extractor chains the AIW's branch 1 waypoints (`wp_branchID` 1) into `Track_PitLane`: a smooth path through them, smoothed a little first (`PIT_SMOOTH_WAYPOINTS`), since the AI's waypoints jog by a metre or so and the guide line into the player's pit box would show that as an elbow. On Valencia the path stays within 1.6 m of the waypoints. The builder keeps the lane at full resolution, thinned to points at most 3 m apart that stay within 5 cm of it. Because rFactor mods often pave most of the pit lane with the main racing-surface texture, the extractor also splits off any `road`-textured faces within `7 m` of the pit lane path (and at least `2 m` closer to the pit lane than to the lap centreline) into `PitLane`.

The pit speed limit itself comes from `RacePitKPH` or `NormalPitKPH` in `<layout>.gdb`, and the speed-limit zone runs between the mod's `xpitin` and `xpitout` gates. Both go into `PIT_LIMIT_LINES` in `src/lib/sim/pit/pit-lane.ts` as `{ kmh, start: [x, z], end: [x, z] }` in track-frame coordinates.

The pit boxes are the mod's own stalls: the `[PITS]` section's `PitPos` (one a team, where the car stops for service; `GarPos` are the garage spots behind it) go into `<id>.json` as `pitBoxes`, and the builder writes them into the track data's pit lane facing down the lane. Team-mates share a box, as in rFactor. Without `pitBoxes` the game lays its own boxes out along the lane.

Because `build_blender_track.py` centres the circuit when writing `track_data.json`, the track frame is the GLB frame minus that centring offset. Read the `start` and `end` coordinates back from the built `track_data.json` pit lane (or subtract the same offset) rather than copying raw GMT positions. Then run `NEXT_PUBLIC_HOSTED_CONTENT=1 npx tsx scripts/verify/verify-pit-lanes.ts <id>` to confirm the limit zone, pit boxes, and entry and exit colliders, `verify-pit-guide.ts` for the guide line into the player's box, and `verify-ai-pit-stops.ts` for a race in which every AI car makes a stop.

## Starting grid and start line

Starting grid positions come from the `[GRID]` section of `<layout>.aiw`. The extractor mirrors each car position into glTF space, aligns a box to the local lap direction, and writes the list into `<id>.json` as `gridBoxes` so `build_blender_track.py` stands each car on the mod's grid slot.

`Track_Start` defaults to the first lap waypoint. If the painted finish line is elsewhere on the lap, set `startLineTexture` in `RF1_TRACKS` to that texture's upper-cased stem (`'PISTA_VALENCIA_META'` on Valencia). The extractor finds the `HATTarget` vertices using that texture and snaps `Track_Start` to the nearest point on the centreline.

## Common issues

These notes come directly from the Valencia port. For builder settings shared with Blender and Assetto Corsa ports (such as `depthOffset`, `crestMinRadiusM`, or `gridBoxes`), see [Common issues and fixes](PORTING-TRACKS.md#common-issues-and-fixes).

- **Grid doubled to 40 slots:** rFactor `.aiw` files contain `GridIndex` lines in both `[GRID]` and `[TELEPORT]`. Only `[GRID]` gives race starting positions; reading both doubled Valencia's 20-car grid to 40. The extractor reads `[GRID]` only.
- **Holes in the road on the grid or start line:** Many mods split the racing surface across separate textures for the grid, start line, and plain tarmac (`PISTA_VALENCIA_PARRILLA`, `PISTA_VALENCIA_META`, and `PISTA_VALENCIA_SOLALINEA` on Valencia). Leaving them in `paint` punches holes in the road collider, so include all of them in the `road` role regex.
- **Pit lane paved with the road texture:** On Valencia, the main racing-surface texture covers most of the pit lane. The extractor splits faces near AIW branch 1 waypoints off into `PitLane`; if `verify-pit-lanes.ts` still reports gaps, check that dedicated pit textures match `pit` and that the AIW branch 1 waypoints stay over the lane.
- **Holes in run-off under painted ground:** Flat painted ground on `HATTarget` meshes beside the lap (team markings, painted strips) replaces the ground mesh under it rather than floating above it. The extractor emits those faces as `Runoff` with `depthOffset` so they stay drivable without Z-fighting.
- **Kerb sides or signs turning into walls:** Only steep faces of non-drivable, non-`Moveable` `CollTarget` or `HATTarget` meshes that rise more than `0.15 m` count as `Wall`. That stops kerb sides and moveable signs from acting as solid barriers. If a real wall is missing, check its `CollTarget`, `HATTarget`, and `Moveable` flags in the `.scn`.
- **Timing gate offset from the painted finish line:** `Render=False` instances (`xfinish`, `xsector*`, `xpitin`, `xpitout`) are rFactor's trigger gates and are not drawn. On Valencia, `xfinish` stood about `128 m` before the painted finish line, mid-grid; setting `startLineTexture` kept the start/finish line on the paint.
- **Pit limit lines shifted from raw GMT coordinates:** `PIT_LIMIT_LINES` in `src/lib/sim/pit/pit-lane.ts` uses track-frame `x` and `z`, which is the GLB frame minus the builder's centring offset. Always read the zone ends back from the built `track_data.json` pit lane instead of raw GMT geometry.
- **An elbow in the pit guide at the pit entry:** Valencia's pit lane leaves the lap at the outside of a hairpin, and the raw waypoints gave the guide line a 16 to 23 degree elbow where it joins the lane (`verify-pit-guide.ts` allows 14). Smoothing the waypoints by 1.5 either side brought it to 11.7 degrees. Raise `PIT_SMOOTH_WAYPOINTS` a little for a tighter entry, and check the lane still lies on the paved pit road.
- **Mod ships only `.mas` archives:** `extract_rf1_track.py` does not read `.mas` files. Release mods normally ship the same files loose in the layout folder; if yours does not, unpack the `.mas` archives into the layout folder first.
- **Flat mods and turn numbering:** The Valencia mod has no elevation, and automatic turn detection found `22` corners against the real `25`. When you have a reliable numbered corner map, use `turnMergeGapM`, `turnSplitAtM`, `notTurnsAtM`, or `turns_override` in the circuit's `settings` block to match the numbering.

## Licences and permission

I only ship a ported rFactor circuit in Nepal Racing with the modder's permission and credit to that modder (for Valencia, gonzaluigi and [Valencia Street Circuit Revival](https://www.overtake.gg/downloads/valencia-street-circuit-revival.60374/)). Anything converted without permission or a redistributable licence is strictly for local use on your own machine.

All rules in [Licences](PORTING-TRACKS.md#licences) apply to rFactor ports too.
