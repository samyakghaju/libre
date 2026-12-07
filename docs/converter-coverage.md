# Converter coverage

What the Assetto Corsa importers convert, measured on one player's library in November 2026: 645 car folders and 259 circuit folders, holding Kunos's own content and several hundred mods. Every car and every circuit went through the same whole import a player runs from the launcher. For a car that is its data read, its base model chosen, its physics patch made and driven (flat out, braking, and two laps of RISE on the autopilot), and its body, liveries, sound and driver converted. Every car also went through the physics checks alone, which skip the lap, for the physics tables below. Use it to see where the converter stands and what to work on next. If you make mods, it shows what to avoid. [Measuring your own library](#measuring-your-own-library) shows how to run it again.

## At a glance

| | Folders | Convert | Don't |
|---|---|---|---|
| Cars | 645 | **637 (99%)** | 6 aren't cars, 1 has no model, 1 has its wheels modelled into its body |
| Circuits | 259 | **239 (92%)** | 17 are add-ons or updates for a circuit installed separately, 2 are region maps too large to build, 1 has no lane and no loop |

Before this round of work on the importers (the same library, the day before), 305 of the 645 car folders passed the physics checks. Kunos's own cars were refused, 75 cars failed their test drive, and cars with locked data or a model in another folder failed.

## Cars

### What stops a car

| Folders | What the import says | What it means |
|---|---|---|
| 4 | this folder holds only a sound folder (`sfx/`), not a car | Left over from a car that was removed. Nothing to convert. |
| 1 | this folder holds only liveries (`skins/`), not a car | A skin pack whose folder name doesn't match its car. Copy the skins into the car's `skins/` folder. |
| 1 | this folder is a single livery, not a car | It belongs in a car's `skins/` folder. |
| 1 | no `.kn5` model in the folder | The mod is incomplete. |
| 1 | nothing is drawn under any of its `WHEEL_` nodes | Its wheels are modelled into the body, where they never turn. The converter needs each wheel as a model of its own. |

Every car that converts has its own body, liveries and engine sound: 7,387 liveries in all. A car's whole import takes 43 s at the median, 90% under 75 s, the longest 5 minutes. Its package is 18 MB at the median, 90% under 36 MB.

### Whose physics a car drives

| Physics | Cars |
|---|---|
| Its own, on the base model chosen for its class | 604 |
| Its own, on another base: it slid on its test lap on the first, so the next base that drives the same wheels | 28 |
| The base model's own: its own slid on every base tried | 3 |
| The base model's own: its author locked its data (Content Manager's or an extension's protection) | 2 |

The test lap is two laps of RISE on the autopilot. A car fails it when it slides past 25° for a tenth of a second together. A shorter blip, the autopilot catching it at once, isn't a spin.

When a car's own brake balance spins it under hard braking, or slides it round on the lap, the import moves the balance forward, 75% front at most, to the first share that drives cleanly, and says by how much. 10 cars needed it, among them Kunos's 911 GT3 Cup 2017: from 62% to 70% front.

The AI and the HUD plan a car from its own mass, power, drag, downforce and grip. The 2026 F1 car is the one base without a plan of its own: it drives the circuit's braking guide, made for it. Until the import gave each car on it a plan from its data, every car there was driven at the 2026 car's corner speeds, and 58 open-wheelers slid off on their test lap. With their own plans, 38 of them now drive on the 2026 car, among them Kunos's Lotus 72D and 98T, Ferrari 312T, both Maserati 250Fs and the Tatuus FA01. So do two hybrid-era F1 mods, which drove on no base before.

20 of the 28 on another base are still open-wheelers, all on the 2007 F1 car: the 17 cars of one 1991 Formula 1 pack, and Kunos's Lotus 25 and 49 and Ferrari 312/67. On the 2026 car the 1991 cars understeer on the brakes into one of RISE's braking zones. The autopilot eases the pedal to turn, and they run off the road. The three 1960s cars spin under power on a straight. The base's hybrid isn't the cause: the import takes it out of a car without one, and a 1991 car with the rest of it taken out too drives the same. The other 8 are road and racing cars that slid on the Porsche 934, the AMG GT3, the Liana or the MTR 496R, and drive on the M1 Procar or the R33.

The 3 on the base's physics: a 1906 Renault with no front brakes, a shifter kart and a drift car.

### Base models

The importer puts each car's physics on one of the game's vehicle models, chosen by its drivetrain, class, tags, year, mass and power. These are the bases chosen first: 28 cars end on another (above).

| Base model | Cars |
|---|---|
| `vw-scirocco-gtx` (road cars, front-wheel drive) | 26% |
| `f12026-car` (open-wheelers) | 21% |
| `amg-gt3` (modern GTs) | 16% |
| `nissan-r32-jtcc` (four-wheel drive) | 8% |
| `bmw-m1-procar` (classic racers) | 7% |
| `mtr-496r`, `lc-lmdh` (prototypes) | 11% |
| `liana` (light road cars) | 6% |
| `porsche-934-rsr`, `nissan-r33-jgtc`, `f1-2007` | 5% |

### Physics the game's model doesn't carry

The share of the 634 surveyed cars whose data sets each value the conversion leaves out or simplifies. The import lists these for each car. The most common are where a change to the physics model would help the most cars.

| Assetto Corsa value | Cars | What the conversion does |
|---|---|---|
| Aero elements' angle and ground-height tables (`aero.ini [WING_n]`) | 72–79% | Read once at the static ride height: downforce doesn't change with pitch or ride height. |
| A second turbo (`engine.ini [TURBO_1]`) | 34% | Its boost is in the power curve; its lag is the first turbo's. |
| Tyre compounds beyond the base's slots | 26–34% | Left out. |
| Rear brakes, on a base whose rear brakes are by wire | 21% | The base's, blended with its engine braking. |
| Aero fins (side force in yaw) | 19% | Not modelled. |
| Suspension of another type than the base's (double wishbone, strut, solid axle) | 6–16% | The base's geometry stays. |
| A turbo's boost controller that boosts the same in every gear (`ctrl_turbo`) | 14% | Read once, at full throttle. |
| Camber-change tables, heave springs' progression, braking stiffness (`DCAMBER_LUT`, `PROGRESSIVE_SPRING_RATE`, `BRAKE_DX_MOD`) | 6–8% | The base model has no such value. |
| A DRS flap (`drs.ini [WING_n]`) | 12% | Not modelled: the flap stays shut. On an F1 base, the base's DRS is off too. |

Since the first measurement the conversion also carries, for the share of cars that set each: the launch rpm (94%), the rear tyre's own values (78%), rolling resistance from slip (73%), the engine's altitude sensitivity (47%), bump stops and packers (47%), tyre growth with speed (46%), pressure's effect on rolling resistance (37%), the fuel tank's position (36%), progressive springs (27%), turbo lag (21%), tyre wear (21%), the handbrake (15%), four-wheel drive's centre coupling (4.5%) and its controllers by gear (2%), and boost by gear (1%).

Added on 29 November 2026, after that measurement: hybrids' and electric cars' own drive. 94 cars in the library have a motor, 88 in `ers.ini` and 6 a KERS in `kers.ini`, and all 94 convert and drive their test lap. The 54 open-wheelers converted onto the 2026 F1 car run its rules' ERS. The other 40 carry their own: the motor at the gearbox, the electric front axle (20 cars), a mode for each of their delivery controllers, and the lap's ration. Their battery is kept as the game keeps it, as a share of full: each motor's `DISCHARGE_TIME` empties it at full delivery; braking and the engine's overrun fill it at `CHARGE_K`; the rear brakes ease off by `BRAKE_REAR_CORRECTION`; a turbo charges it by `HEAT_CHARGE_K`; the push button gives full delivery where `HAS_BUTTON_OVERRIDE` allows; the pit limiter cuts it and a pit stop fills it. The front axle's torque vectoring splits its torque by the load on its wheels, as the game does. The KERS cars (Kunos's Ferrari F138 and LaFerrari, and four mods) deploy on their controller or the push button, which the AI presses away from the corners, and charge on the brakes alone. Over two autopilot laps of RISE, 38 of the 40 end each lap with 60 % or more of the battery; the KERS F1 cars spend nearly all of it on a lap and win it back under braking. By the game's own rules, three lose charge lap on lap, by 20 %, 11 % and 5 % a lap. The Koenigsegg CC850's front motors empty the battery in 7 s, so it ends each lap near half and dips to 9 %. The electric car made the game's way, an engine table of 0 with its motor in `[KINETIC]` (the Tesla Model S P100D), drives on its own motor: 0 to 100 km/h in 2.6 s, against a claim of 2.5 s.

Added on 30 November 2026: values the game's own check refused. In 171 of the 645 cars, part of the conversion was refused by the game's check, and the base's value stood in. On a base with a turbo of its own (125 cars), the game's boost law, the throttle working inside it, was left out; on the Liana (38 cars), load-scaled tyre wear. A turbo without `LAG_UP` and `LAG_DN`, with a `REFERENCE_RPM` of 0 or a gauge top under 0 was refused whole on a base without one, and a second bump stop set below the first was refused. Now a base's turbo or tyre wear takes the car's fields its own leaves out, a turbo's missing `LAG_UP` and `LAG_DN` read as 0, no lag (assumed: the game's reader is taken to give 0 for a missing key, unchecked for `engine.ini`), a `REFERENCE_RPM` of 0 is full boost at any speed, and the far bump stop is never nearer than the near one. Over the 202 cars this touches, two still have a refused value: a kart lighter than its four wheels, and a car on an extension's `COSMIC` suspension, which the conversion doesn't read. No car's outcome or base changed. 0–100 km/h is a median 1 % slower, the boost now following a part throttle as in the game, and no car newly falls short of its claimed speed or acceleration. The MPG R5 3E drift car, whose `REFERENCE_RPM` of 0 had left its power curve unreadable and the base's engine in its place, now drives on its own: 275 km/h against a claim of 265.

### Driven against the mod's claims

Each converted car is driven flat out on the test pad. Its top speed and 0–100 km/h time are compared with the claims in its `ui_car.json`. Each cell gives the median of measured ÷ claimed, then the middle 80% of cars in brackets. 1.00 matches the claim. A 0–100 ratio above 1 means slower off the line than claimed. The 0–100 time is taken as the game starts the car: tyres at air temperature, blankets only for cars that race on them.

| Cars | Top speed ÷ claim | 0–100 time ÷ claim | 0–100 before this round |
|---|---|---|---|
| All | 0.99 (0.86–1.10) | 1.10 (0.85–1.37) | 1.28 |
| Kunos's own (claims from the real car) | 1.00 (0.90–1.09) | 1.12 (0.91–1.33) | 1.26 |
| Rear-wheel drive | 0.99 (0.86–1.10) | 1.11 (0.89–1.36) | 1.28 |
| Four-wheel drive | 0.99 (0.92–1.12) | 0.86 (0.70–1.26) | 1.08 |
| Front-wheel drive | 0.99 (0.88–1.05) | 1.12 (0.92–1.36) | 1.20 |

Top speed matches: power, gearing and drag convert well. Acceleration from a standstill was a quarter slower than claimed; it is now about a tenth. The test drive had been launching from idle and lifting off after the first shift. On Kunos's own cars, whose claims are the real cars', the rest divides like this:

- The Assetto Corsa data itself allows the claim: a perfect launch with no drag or rolling resistance reaches 100 km/h in 1.00 × the claimed time.
- Drag, rolling resistance and the shift point cost about 4.5%, as they would in the real car.
- The launch costs about 6%: 4% for rear-wheel drive, 7% for front-wheel drive, and 23% for the four-wheel-drive cars whose coupling hands the front axle torque only once the rear slips (the Nissan R32's kind).
- Cold tyres cost another 3–4%, as they do in Assetto Corsa: on warm tyres Kunos's cars reach 1.08 × the claim.

## Circuits

239 of the 259 circuit folders convert, and so do all 21 of Kunos's own. Of the 711 layouts in them, 697 convert (8 of them the same road and models as another layout, built once).

### What stops a circuit

| Folders | What the import says | What it means |
|---|---|---|
| 7 | not a whole circuit: it has no 3D models, only the layout's AI lane and settings | An update for a circuit installed separately (its readme usually says where to get it). Convert that circuit's folder. |
| 7 | not a whole circuit: it has no 3D models and no AI lane, only settings, cameras or extension configs | An add-on for a circuit installed separately. |
| 3 | not a whole circuit: the models its models INI names are not in its folder | An update that draws on another circuit's models. |
| 2 | its course spreads over 13 by 15 km or more, a whole region's map: too large to convert as one circuit | Its build would need more than the 12 GB of memory or so the converter allows itself. |
| 1 | it has no AI lane, and the road in its models doesn't close into a loop to drive | Nothing tells the converter where the course runs. |

Within circuits that convert, 6 layouts don't: 3 point-to-point runs with no room round the road to close them into the loop the game drives, and 3 layouts of one region map (Targa Florio) too large to build.

### How layouts get their course

Most layouts drive their own AI lane (`ai/fast_lane.ai`). Of the rest:

- 27 run from one place to another and convert as a run from a start to a finish, which the game lists as a hill climb.
- 23 have no lane that can be used: their course is traced along the road. The import asks you to drive it once to check it is the course you expect.
- 19 have no lane of their own and take another layout's that runs on their road, the other way round where it must.
- 9 have a lane that runs on more than their road (run-off, gravel): those surfaces are driven as road too.

### Models

The models a layout's `models_<layout>.ini` moves or turns are drawn where the game puts them, once for each placement, and driven where they are physics surfaces: 49 circuits place models, and one, Siracusa, places its road. Moving and animated objects are left out: 844 models in 70 circuits. 214 models in 13 circuits are named in their INI but not in the folder.

### Values the mods didn't say

What the importer had to guess, by how many of the 723 layouts it read: the first place a modder can help.

| Value | Layouts | Where a mod sets it |
|---|---|---|
| Description | 65% | `ui_track.json` `description` (more than the circuit's name) |
| Author | 32% | `ui_track.json` `author` |
| Layout name | 23% | the layout's `ui_track.json` `name` |
| Country | 6% | `ui_track.json` `country` |
| City | 4% | `ui_track.json` `city` |
| Kerbs and lane width | 3% | derived from the models when the AI lane can't give them |

### Size and time

Import time without the racing-line optimiser: median 70 s, 90% under 5 minutes, longest 30 minutes (the Nordschleife's many layouts). Package size: median 57 MB, 90% under 274 MB.


## Measuring your own library

The survey reads an Assetto Corsa `content` folder and changes nothing in it. Nothing it writes belongs in the repository: the rows name the player's own mods. Run it from a clone:

```bash
# Every car imported for real: physics driven with the test lap, body, liveries and sound (a minute a car)
npx tsx scripts/verify/ac-corpus.ts full cars <content>/cars --out cars-full.jsonl [--shard 0/4]

# Every car's physics alone, without the lap: the base models, the values not carried, the claims (seconds a car)
npx tsx scripts/verify/ac-corpus.ts cars <content>/cars --out cars.jsonl [--shard 0/4]

# Every circuit converted for real, without the racing-line optimiser (a minute or two a circuit)
npx tsx scripts/verify/ac-corpus.ts full tracks <content>/tracks --out tracks.jsonl [--shard 0/3]

# This page's tables, and with --before, what changed since an earlier run
npx tsx scripts/verify/ac-corpus-report.ts cars.jsonl tracks.jsonl [--before old-cars.jsonl,old-tracks.jsonl] --out coverage.md
```

`--shard i/n` splits a run so that several can run at once. A folder that ran again (`--only a,b`) replaces its row from the earlier run. Make the report of the whole import and the one of the physics alone separately: both name a car by its folder, so in one report the later file's row would stand for both. Run the report with `--before` after a converter change: any folder that no longer converts is listed first.
