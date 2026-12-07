# Importing mods from other games

Nepal Racing can turn a circuit or a car from another game into a [mod package](modding.md): Speed Dreams and Assetto Corsa content, and circuits you model yourself in Blender. An import converts the source, builds what the game needs (racing lines, AI plans, surfaces, the car's rig), checks the result as the game will load it, and writes a package you drive at once.

There are two ways to run one:

- **In the offline launcher**, with no tools to install: drop the download (or the folder) in, press Convert. See [Converting in the launcher](#converting-in-the-launcher).
- **From the command line**, in a clone of the repository: `npm run mod -- import <importer> <folder>`. See [From the command line](#from-the-command-line).

What you may do with the result depends on the source's licence. Read [Licences at a glance](#licences-at-a-glance) before you share anything.

## Converting in the launcher

The offline launcher converts a circuit or a car from another game into a mod package by itself: no clone, no Python or Node to install.

1. Put the circuit or the car into `Documents/LibreCorsa/import` (or `launcher/import` when running from a git clone; the folder has a README on what goes there). Either way works:
   - **the archive you downloaded**, as it is: a `.zip`, `.7z` or `.rar`. Nothing to unpack first.
   - **its folder**, copied from the game:
     - Assetto Corsa: `content/tracks/<name>` or `content/cars/<name>`
     - Speed Dreams: `data/tracks/<category>/<name>` or `data/cars/models/<name>`
     - your own Blender circuit: a folder with the `.glb` export and its settings `.json`

   The circuit or car doesn't have to be at the top. The launcher looks inside for it: in `content/cars/` or `content/tracks/`, under a wrapper folder, beside a readme and a template, or in an archive inside the archive (see [Archives and folders the launcher reads](#archives-and-folders-the-launcher-reads)).
2. Open the game's **Mods** panel, in the window the launcher opened (another window, or another browser, can't convert). Under **Convert from another game** each folder and archive is listed with what was found in it. One holding several circuits and cars (a pack) lists each of them, with its own **Convert** button and a **Convert all** for the lot.
3. The first time, the panel asks to download the converter's tools: uv and Node.js (pinned versions, each checked against a SHA-256 built into the launcher, and checked again before every run), then Python 3.14 and its packages through uv. That is about 200 MB, once, into the launcher's own folder beside its browser profile. Nothing is downloaded until you agree.
4. The conversion shows its steps as a checklist (unpacking or copying, then the converter's own steps, then the check), a progress bar for the step under way, and any warnings: things the converter worked around, such as a missing texture. **Details** shows the converter's own output. A car takes about a minute. A circuit takes longer, a few minutes for each of its layouts: the AI's racing lines are worked out on full physics laps. A circuit with several layouts becomes one package, listed with each layout's name.
5. The package goes into `Documents/LibreCorsa/mods` (`public/mods` in a clone) and is checked as the game will load it. The panel lists the circuits and cars it holds. Press **Restart now** and they are in the game.

If a conversion fails, the panel says why first, in plain words (the converter's own reason, such as an encrypted model or a missing file), and the step where it stopped. The full output, a Python traceback included, stays under **Details** for a bug report.

A converted package keeps its source's credit and licence, which the panel shows when it is done. Nothing in the import folder is ever run; the converter only reads a copy of what it converts, which the launcher makes first (unpacked from the archive, or copied from the folder) and removes afterwards. How the launcher keeps this safe is in [launcher/README.md](../launcher/README.md).

**Import .zip** in the Mods panel (**Import .zip, .7z or .rar** under the launcher) is for mod packages, not for another game's files. Pick an Assetto Corsa or Speed Dreams download there by mistake (or a 7z or RAR archive with a `.zip` name, as some downloads are) and the panel says what it is. Under the launcher it offers **Put it in the import folder**, which copies the file there for **Convert from another game**.

### Archives and folders the launcher reads

- **Formats**: `.zip` (including names in the old DOS code page), `.7z` and `.rar` (RAR 4 and 5), read by the launcher itself: 7-Zip or WinRAR need not be installed. A file is recognised by its first bytes, whatever its name says, so a 7z archive named `.zip` is read as the 7z it is. Other formats (`.tar.gz`, `.cab`) and archives split into parts (`.7z.001`, `.part1.rar`, `.r00`) can't be read, and the panel says so: unpack them yourself into a folder in the import folder.
- **Where the content is**: a circuit's or a car's folder is found up to eight folders deep, in an archive or in a folder, and in archives inside archives up to two levels down (a download holding a readme and the car's own `.rar`). Each one found is its own item. Only what one item needs is unpacked when you convert it: its folder, and the readmes and licence files met on the way down to it, which the converter reads for the licence.
- **Refused**: a password-protected archive (unpack it yourself if you have the password), a damaged or cut-short one, and one with a path that leads outside it (`../`) or is absolute. The panel says which.
- **Left out**: links in an archive (never created), and file names Windows can't hold (`CON`, `a:b`), each with a warning. An archive that unpacks to far more than it could hold (more than 200 times its size, or past 48 GB) is stopped.
- **Folders**: a folder holding a link to somewhere else is refused: copy the files themselves.
- **No circuit or car in it**: the panel says what the download holds instead, when it can tell: an update for a car (its `data/` or `data.acd` without its `.kn5` model: copy it over that car's folder, then convert the car), liveries alone (`skins/`: copy them into the car's folder first), an Assetto Corsa app (`apps/`), an add-on for an Assetto Corsa extension (`extension/`), Content Manager presets, or a model without what makes it a car or a circuit.

The archives are read in the background: a large one is listed as being looked into for a moment, then with what it holds.

### What the converter prints

The converter's output is for people and for the panel alike. Besides its ordinary lines, it writes lines the launcher reads:

| Line                     | Meaning                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `==> <step>`             | A step begins, such as `==> Converting the model`. The panel's checklist shows it.          |
| `progress: <n>% <what>`  | How far the step under way is. The panel's progress bar shows it.                            |
| `warning: <sentence>`    | Something it worked around. The panel lists it with the result.                              |
| `done: <summary>`        | Its last line when it succeeds: what it wrote, such as `wrote … with 2 circuits: …`.          |
| `failed: <reason>`       | Its last line when it fails: why, in plain words. The panel shows it first.                  |

`npm run mod` ends every command with a `done:` or `failed:` line. A converter that fails without saying why is reported by its error's message (a Python exception's last line, a refusal), never by a traceback.

A circuit's racing lines are steps of their own, `==> Finding the AI's racing line (F1)` and then `(GT3)`, for each layout. Their progress comes every couple of seconds, such as `progress: 42% racing line (F1), searching for the quickest line, about 35 s left`. It never goes back, holds at 99% until the line is written, and ends with `progress: 100% racing line (F1), done in 1 min`. Four warnings can come from them:

- **the search was cut short**: an import gives each line a time limit (see [Racing lines](#racing-lines)), and the AI drives the best line found by then, which may cost it a little time a lap;
- **the test laps were cut short**: the laps that check the lines on the full physics have a time limit too, so a line not checked in time isn't used: the AI drives the best line checked by then, or the line the circuit already had;
- **the line found was not saved**: read back as the game reads it from the circuit's file, it failed the check, so the AI keeps the line it had;
- **the line could not be worked out**: the optimiser stopped with an error, so the AI keeps the line the circuit had.

## From the command line

In a clone of the repository, with Node.js and [uv](https://docs.astral.sh/uv/) installed (car imports need ffmpeg on your PATH to convert a car's own sound, and borrow a game car's without it; Speed Dreams imports that download anything need git):

```bash
npm run mod -- import                     # list the importers
npm run mod -- import <name> --help       # one importer's options
npm run mod -- import <name> <folder>     # convert and package
```

| Importer        | Converts                                                         |
| --------------- | ---------------------------------------------------------------- |
| `sd-track`      | a Speed Dreams circuit (its folder, or `--fetch <circuit>`)      |
| `sd-car`        | a Speed Dreams car (its folder, or `--fetch <car>`)              |
| `ac-track`      | an Assetto Corsa circuit mod (its track folder)                  |
| `ac-car`        | an Assetto Corsa car mod (its `content/cars/<car>` folder)        |
| `blender-track` | a circuit you modelled in Blender (its `.glb` and settings JSON) |

Every importer also takes:

- `--package <author.name>`, `--name` and `--version`: the package's id, name and version (each has a default made from the source).
- `--out <folder>`: where the package goes. The default is `public/mods/`, which the dev server and the launcher serve: run `npm run dev` and the package is in the game.
- `--keep-build`: keep the converter's working files, for debugging: a circuit's build in `public/tracks/`, a car's working folder.

### Racing lines

A circuit's import works out the AI's racing lines for the F1 cars and the GT3s by driving candidate lines on full physics laps. By default it runs the optimiser lightly: one sweep, without the optimal-control start the game's own circuits get. On E-track-4 that was about a third of the time of the full run, with the AI about two seconds a lap slower. The optimiser uses every core but one; the light run of a line takes about a minute even on the 20.8 km Nordschleife. Its search is cut short after 3 minutes and its test laps after 10, so an import never hangs on its lines.

The game follows a circuit at 1200 points, or one every 5 m on a circuit over 6 km (the Nordschleife at 4160), so a long circuit's line keeps its detail when the game reads it back.

- `--best-lines`: the full optimiser, as the game's own circuits get: a few times longer than the light run.
- `--no-line-opt`: no optimiser. The import takes about a minute, and the AI drives the minimum-curvature line, clearly slower.

In the launcher, the Mods panel's **Racing lines for the AI** sets which: Quick (`--no-line-opt`, about a minute a circuit, the AI clearly slower), Good (the light run) or Best (`--best-lines`). Quick is the default, and the launcher remembers the player's choice. Its API takes it in the request body as `{"lines": "quick" | "good" | "best"}`, and a page that sends none gets Good.

The optimiser (`scripts/ai/optimize-lines.ts`) spreads each line's searches and test laps over worker threads, one for every core but one; `--jobs N` sets how many (0 runs everything on one thread), and the line written is the same either way. The light run gives each line 300 s (`--time-limit 300`): its searches stop at 60% of that, its test laps at twice that from the line's start (and always get half of it after the search), and the import says so in a warning. On a hill climb, a test car that hasn't moved 10 m in a minute of driving is stopped whatever the limit. A 21 km circuit takes about a minute a line on a 20-core machine, so only a far slower machine or a far longer circuit reaches the limit.

The import never touches the game's own circuits or cars. To share a package, `npm run mod -- pack public/mods/<package>` writes its zip; [a catalogue](modding.md#sharing-packages-through-a-catalogue) can offer it in the Mods panel.

How the importers are built, and how to add one, is in [scripts/mods/README.md](../scripts/mods/README.md).

## From Speed Dreams

[Speed Dreams](https://www.speed-dreams.net/) is a free racing sim with over 70 circuits and over 90 cars, most of them under the Free Art License. That licence lets you share a converted copy if you credit its authors and keep the licence, so Speed Dreams content can become packages you pass on.

### Circuits

```bash
npm run mod -- import sd-track --fetch brno                                 # one of Speed Dreams' own circuits, by its folder name
npm run mod -- import sd-track ~/speed-dreams/data/tracks/circuit/brno      # a circuit folder you already have
```

`--fetch` downloads the circuit the way Speed Dreams' own downloader does, checks it against a pinned hash (`scripts/mods/importers/sd-track.circuits.json`), and keeps it in `scripts/mods/.cache/speed-dreams/`. Speed Dreams' shared surfaces and textures come from its `speed-dreams-data` repository at the commit `scripts/cars/speed-dreams-cars.json` pins: each is fetched once, checked against that commit, and reused.

**What you get:** a package `sd.<circuit>` in `public/mods/`. The road, kerbs, run-off, grass, gravel, pit lane and barriers are rebuilt from the circuit's layout, so the cars drive the same road Speed Dreams does. The buildings, trees and terrain come from the circuit's 3D model. The package includes the circuit's readme and licence files, and the full text of each licence it is shared under.

Options: `--id`, `--country` and `--city` (Speed Dreams files don't say where a circuit is), `--sd-data <folder>` to use your own Speed Dreams data, and the usual package options.

**Limits:** closed circuits only. Grip uses Nepal Racing's surface types, not Speed Dreams' own values. The pit lane path is approximate. Baked shadows on buildings are dropped. Check the circuit's textures for real sponsor logos before you publish it.

### Cars

```bash
npm run mod -- import sd-car --fetch ls2-cavallo-360r                       # one of the cars Speed Dreams lists
npm run mod -- import sd-car ~/speed-dreams/data/cars/models/<car>          # a car folder you already have
```

A fetched car comes from Speed Dreams' own repositories at forge.a-lec.org, at the revision `scripts/cars/speed-dreams-cars.json` pins, and is kept in `scripts/mods/.cache/speed-dreams/`. Its category and the files it shares with other cars (wheels, engine samples) come from `speed-dreams-data` at the commit the same file pins, as the circuits' surfaces do. Nothing downloaded is unpacked or used before it matches its pin, and a car or circuit holding a link, or a file name that reaches outside its folder, is refused.

The package (`sd.<car>`) holds:

- the car's model, with its driver, steering wheel and wheels, its liveries and its picture;
- a sound bank made from its engine sample, pitched as Speed Dreams plays it at every rpm;
- its physics as a patch on the closest of the game's cars (a GT on the AMG GT3, a modern open-wheeler on the 2026 car, a road car on the Scirocco or the Liana). Its weights, engine, gearbox, brakes, tyres, suspension and aero are converted; `CONVERSION.md` in the package lists every value and what was left out;
- the car's and its liveries' readmes and licence files, and the full text of each licence it is shared under.

Before packaging, the importer drives the car in the game's simulation: flat out on a straight, full braking, and a lap of RISE Motordrome. It refuses a car that spins, can't reach a sensible top speed or can't stop.

Options: `--base <model>` picks the car it drives as, `--class` and `--year` place it in the menus, `--id` names it in the package, and `--category <file>` gives its category file when it isn't beside the car (`cars/categories/`).

### Licences

The importer reads every readme, licence, credits and authors file in the circuit's or car's folder, and the notice at the top of its XML (and a car's category's), and converts it only when, together, they let you share a changed copy (see [What counts as shareable](#what-counts-as-shareable)). Anything else is refused with the reason. The official list's licence counts only for a circuit or car fetched with `--fetch` at the revision the importer pins, when its folder has no readme or licence file of its own; a folder you already have takes nothing from the list.

A livery with a readme of its own (`<car>-<livery>-readme.txt`, `<Car>_<Livery>_readme.txt`) must be shareable too, or it is left out. So must a wheel or engine sample the car takes from Speed Dreams' shared data: Speed Dreams' data is under the Free Art License unless its credits say otherwise (`data/sound/SoundCredits.txt`), and a shared sample that can't be shared is replaced by one of the game's sounds.

`--personal` converts a circuit or car anyway, for you alone: its licence is then "unknown" and its credit says **"For personal use only: the author's permission is needed to share it"**, so don't pass it on. Anything the package holds that isn't shareable (a livery, a sample) does the same.

## From Assetto Corsa

Most Assetto Corsa mods don't allow redistribution, and a converted circuit or car is a copy of the mod. The importers always make the package for you to drive, and tell you when you may not share it (see [Licences](#licences-1) below). Kunos's own cars and circuits convert too, from your own copy of the game, for your own use only.

### Circuits

```bash
npm run mod -- import ac-track <track folder> [--layout <name>] [--settings <overrides.json>]
```

The track folder is the circuit's folder in Assetto Corsa's `content/tracks`: the one with the `.kn5` models, `ui/`, and `data/` or the layout folders. An import takes a few minutes for each layout, most of it the racing-line optimiser (see [Racing lines](#racing-lines)).

There is nothing to set up. The importer reads the circuit's settings from the mod and prints each one with where it came from:

- **Layouts**: each folder with an AI lane (`ai/fast_lane.ai`), or that Assetto Corsa lists (`ui/<layout>/ui_track.json` and the folder with its `data/` or `ai/`). Beside layout folders, the track folder is a layout only with its own `ui/ui_track.json`: a lane left there without one is a leftover of the mod's single-layout version. Every layout is converted, into one package: a circuit for each, which the game shows on one card (the launcher's panel lists them by layout). A layout that is another again (a wet or a "rare" copy of the same road) is converted once, and one that fails is reported while the others are packaged. `--layout` converts only the one it names, by its folder or its name in Assetto Corsa.
- **Course**: the layout's AI lane. A layout with no usable lane of its own takes another layout's that runs on its road, else its course is traced along its road (a loop), with a warning to drive it once and check it. A lane whose ends are apart becomes a run from a start to a finish, which the game lists as a hill climb.
- **Models**: the ones `models_<layout>.ini` loads, each where it puts it. A model it moves or turns (a helicopter in the sky, a marshal by the track, the start lights over the grid) is drawn there, as often as the file places it, and driven where it is a physics surface, as the game drives it; the import lists them. Assetto Corsa's moving objects (balloons and planes it flies about) and animated extension objects are left out, and the import says so.
- **Name, country, city, pitboxes, length, author, version and link**: from `ui_track.json`. A circuit tagged street, hill climb or oval gets that type.
- **Surfaces**: the mod's own surface names in `data/surfaces.ini`, read from their grip, whether they count as track, their sound and the pit-lane flag. Where the layout's own AI lane runs on a surface besides its road (a wet layout's asphalt, given the grip of run-off; a rallycross's dirt; a road whose name `surfaces.ini` leaves out), that surface is driven as road too, and the import says so.
- **Size**: a map of a whole region (a free-roam map many kilometres across) is built along its course only. One whose course itself spreads over more than about 8.5 by 8.5 km can't be converted: its build would need more than the 12 GB of memory or so the converter allows itself, so that it runs on a 16 GB computer.
- **Author and licence**: from `ui_track.json`, else the readme.

Some values are guessed, and marked GUESSED: the altitude (0 m; it sets the air density), a layout name when the mod has one layout, a country or city the mod doesn't give ("Unknown"), and a description when the mod's is only its name. To change any value, write it in a JSON file and pass it with `--settings`. It takes the keys of the game's own circuit entries in `scripts/tracks/port_ac_track.py`:

```json
{ "name": "Motorsport Arena Oschersleben", "layout": "Grand Prix layout", "baseAltitudeM": 88,
  "credit": { "author": "Mitja Bonca" } }
```

The package id is made from the author and the circuit's name (`--package` sets your own), the circuit's id from its layout's folder (`--id`), and the version from the mod's. The package keeps the name of the folder it came from (`imported-from.txt`), so a second mod of the same circuit by the same author (`ks_barcelona` and `fn_barcelona`) gets a package of its own, named after its folder, instead of replacing the first.

### Cars

```bash
npm run mod -- import ac-car <car folder> [--base <model>] [--no-physics] [--skins all|<skin,skin,…>]
```

Name the car's folder (`content/cars/<car>`), with its `data/` folder or `data.acd`. Keep the folder's own name: a packed `data.acd` is read with a key made from it. A car with both is read from its `data.acd`, as Assetto Corsa reads it; its `data/` folder only when the `data.acd` can't be read.

One command makes the whole package:

- **Body**: the car's model in the game's rig. If the repository has a preset for the car, it uses it. Otherwise it makes one: the tyres (by Assetto Corsa's tyre shader, a tyre name, or the outermost ring of each wheel), the paint (by its name and the skins that repaint it) and the windscreen (the glass the driver looks through). It prints what it chose. If a choice is wrong, a preset in `scripts/cars/port_ac_car.py` fixes it ([Porting cars](PORTING-CARS.md)).
- **Liveries**: every skin, or those `--skins` names (the first is the paint the model is made in). Each skin's `preview.jpg` is its picture. The first skin's preview, or else the car's badge, is the car's picture.
- **Sound**: the FMOD bank in `sfx/`, matched by its sample names. Without a bank or ffmpeg, the car uses its base model's sound.
- **Physics**: the car's own data as a physics patch on one of the game's vehicle models (see [Custom physics patches](modding.md#custom-physics-patches)). The model is chosen by the car's drivetrain, class, tags, year, mass and power: four-wheel-drive cars on `nissan-r32-jtcc` and front-wheel-drive cars on `liana` or `vw-scirocco-gtx`, whatever else they are; a street car whose tags name no race class (a McLaren F1, a 911 GT3 RS) is a road car; then open-wheelers on `f12026-car`, prototypes on `lc-lmdh` or `mtr-496r`, modern GTs on `amg-gt3`, 1990s GTs on `nissan-r33-jgtc`, classic racers on `porsche-934-rsr` or `bmw-m1-procar`, road cars on `liana` or `vw-scirocco-gtx`. `--base` picks another. The import lists every value the game can't take. It then drives the car headless (flat out, braking, a lap of RISE on the autopilot) to check it drives sanely. When the car's own brake balance spins it under hard braking, or slides it round on the lap, the import moves the balance forward where that fixes it (75% front at most) and says by how much. Otherwise the next models that drive the same wheels are tried, and the import says which it used and why. A car that drives sanely on none still imports, on the first model's own physics, and the import says so. A model named with `--base` is kept: the import stops if the car doesn't drive sanely on it. Try another `--base` then, or `--no-physics`, which drives exactly as the base model.
- **Locked physics**: a car whose author locked its data (Content Manager's or an extension's data protection, or a `data.acd` locked with another key) still imports, with its own body, liveries and sound. It drives as the base model its `ui_car.json` (class, tags, power, weight) matches it to, with none of its own physics, and the import warns that it does.
- **Name and id**: from `ui/ui_car.json` (name, brand, year, power). The package id is made from its author and the car's name, or from its folder's name when another folder's car already has that id (as for circuits, above). `--package`, `--name` and `--id` change them.

### Licences

- Kunos's own cars and circuits (the game's and its packs', the `ks_` folders), and mods made from them, convert from your own copy of Assetto Corsa, sounds included, for your own use only. Their package's licence is always "unknown" and its credit says **"For personal use only: the author's permission is needed to share it"**, whatever a file in the folder says; the import prints "Kunos Simulazioni's own car (…): converted from your copy of Assetto Corsa, for your own use only" (or circuit). **Keep such a package on your own machine: don't share, upload or host it.** It is never a catalogue's to offer.
- An encrypted model (some paid mods ship one) is the one thing refused: it can't be read. The import says so, and the panel shows it as the reason.
- The importer reads every text file in the mod's folder (and a circuit's layout folder, a car's skin folders) and a car's `ui_car.json` licence. If together they let a changed copy be shared (see [What counts as shareable](#what-counts-as-shareable)), the package carries that licence and its full text. A line that forbids sharing, anywhere, outranks any licence.
- Otherwise its licence is "unknown", and its credit says **"For personal use only: the author's permission is needed to share it"**. The import prints this, with the words in the mod that decided it. Keep the package on your own machine: don't upload, host or share it.
- If the author gives you permission to share a circuit, add it to your settings and import again: `{"credit": {"license": "Used with permission"}}`, or the licence they gave, such as `"CC BY 4.0"`. Keep a record of the permission. A licence in your settings that doesn't allow sharing ("All rights reserved", a no-derivatives licence) keeps the circuit for personal use, and so does a note in your settings: the personal-use note always stays.
- The mod's own readme and licence files go in the package either way.
- Nepal Racing hosts some Assetto Corsa circuits with their authors' permission. That permission is the game's and doesn't cover your copy; the import tells you when you import one of them.

## Your own circuit from Blender

```bash
npm run mod -- import blender-track path/to/circuit.glb [--settings circuit.json]
```

Model the circuit as [Porting circuits](PORTING-TRACKS.md) describes (surface meshes named Road, Kerb, Runoff, Gravel, Grass, Wall or PitLane, a `Track_Centreline` and a `Track_Start`), export it as `.glb`, and write its settings (name, place, credit) in a JSON file beside it. The package carries the credit and licence your settings give.

## Licences at a glance

| Source                    | What the import does                                                                                          | Sharing the package                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Speed Dreams              | Converts only content under a licence that allows sharing a changed copy; `--personal` converts the rest       | Yes, with the credit and licence the package carries    |
| Assetto Corsa             | Always converts (an encrypted model excepted), marking anything without a sharing licence "for personal use only" | Only when the package names a licence that allows it; never Kunos's own content |
| Your own Blender circuit  | Converts with the licence your settings give                                                                  | Your call                                               |

### What counts as shareable

Every importer reads licences the same way. A converted copy may be shared only under a licence that allows changing the work and passing it on for any use, and whose full text the package can carry:

- the **Free Art License 1.3** (also when a readme names it without a version, as Speed Dreams' do, or as an older 1.x "or later");
- **CC BY** and **CC BY-SA**, versions 3.0 and 4.0, and **CC0 1.0**;
- the **GNU GPL**, version 2.0 or 3.0, "only" or "or later".

A version is never guessed: "CC-BY" or "the GNU General Public License" alone isn't enough, nor is a version whose text isn't carried ("CC BY 2.0", "Free Art License 1.1" without "or later"). "GPL" alone isn't a licence in a readme (it is as often Grand Prix Legends). MIT, the LGPL and other licences aren't carried, so content under them stays for personal use, as does "public domain" without CC0 1.0.

Every licence and every restriction in every file is read, and one problem anywhere keeps the content from being shared: non-commercial or no-derivatives terms (NC, ND, in any spelling), a licence the text says doesn't apply ("not under the GPL"), one marked with "?" or "*", "Creative Commons" without saying which, and wording such as "all rights reserved", "personal use", "do not upload", "without my permission", "logos are property of their owners", "ripped from" another game or "restricted".

Content that may be shared is credited with its licences and carries their texts (`LICENSE-<id>.txt`) and the source's own readme and licence files. Content that may not has the licence "unknown", the note "For personal use only: the author's permission is needed to share it", and no licence text or link.

Whatever the importer says, you are responsible for what you share. A package never carries code, so it can't harm a player's machine, but it can carry someone else's work.
