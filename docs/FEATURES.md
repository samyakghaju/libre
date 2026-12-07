# Features

Everything Nepal Racing has, in one list: the physics, the cars and circuits, the ways to race, and the hardware it works with. The [README](../README.md) has the short version.

## Physics
- **500 Hz fixed-step integration** (4 × 2 kHz sub-steps), with each wheel riding the real track surface. Every car runs on a 6-DOF rigid body that carries the spinning wheels' gyroscopic coupling. The tyres feel the road over the whole contact patch: five ground samples per wheel (centre, both ends, both tread edges) fold into one height and slope, so a seam or a kerb's step edge is rolled over rather than hit at a point, and the road carries a fine ISO 8608 texture (about 0.5 mm RMS) for them to roll over.
- **Tyres**: a Pacejka-style slip curve with combined slip on a friction ellipse, load sensitivity, carcass relaxation, a load-dependent rolling radius and a pneumatic trail set by the contact patch's length. The cornering stiffness saturates with load, so the peak slip angle grows under load. The contact patch is three strips (inner, middle, outer): camber and inflation move the load across them, and each grips by its own load and temperature, with a tread surface over the tread's bulk over the carcass liner in each. The brakes heat the rims, the rims and the carcass heat the inflation gas, and its pressure (less the carcass's stretch) sets carcass stiffness. The tyres wear. Soft, medium and hard slicks, plus intermediates and full wets that clear water up to a depth and aquaplane past it.
- **Chassis**: double-wishbone suspension built from its hardpoints, with springs, dampers, bump stops, anti-roll bars and heave elements. The solver poses each upright for camber, Ackermann and bump steer, and the tyre forces reach the body through the links: roll-centre jacking, anti-dive, anti-squat and anti-lift, and the full load transfer. The race cars have a preload / power / coast limited-slip differential, the R32 JTCC drives all four wheels through a centre coupling, the LC26 Prototype and the GT3s have compliant halfshafts, and every car has thermal brakes whose pad friction changes with temperature.
- **Steering**: the rack torque is the front tyres' moment about the kingpin axes: braking and drive force at the scrub radius, cornering force at the caster and pneumatic trail, the steered wheels' weight jacking, and the wheels' gyroscopic torque. A parked tyre twists against the road instead of turning freely, and the road texture reaches the rim only through the tyre forces. The LC26 Prototype and the GT3s have hydraulic power steering (the GT3's fades out with speed) and give up a little steering angle under cornering force.
- **Aero**: ride-height-sensitive wings and floor, altitude-corrected air density, and dirty air behind other cars. 2026 active aero switches between Z-mode (cornering) and X-mode (straights); the 2025 LC25 Prototype uses rear-wing DRS.
- **Surfaces**: one data table for road, kerb, sausage kerb, run-off, pit lane, grass and gravel, with dry and wet friction, rolling resistance, a bump ripple you feel through the wheel, vibration and whether it counts for track limits. A circuit can override it in its track data. Kerbs rise to a 32 mm crown with a 2 mm ripple.
- **Weather and time of day**: clear, overcast, light rain, heavy rain, drying and dynamic weather. The water film builds and drains in puddles and standing water, cars dry the racing line first, and rain beads on closed-cockpit windscreens (with working wipers) and kicks up lit tyre spray. Seven times of day, and the clock can run at up to 60×. On Medium and High graphics a physically based sky with volumetric clouds follows the weather, and wet asphalt reflects the trackside and lights.
- **Evolving track**: the racing line rubbers in as you drive.
- **Assists**: traction control on the friction circle, ABS, and a slip-angle-limited steering assist for keyboards and gamepads (S-curve key ramp, self-aligning, slide catch) with pedal slip help for the keys. Each can be tuned, and all but the keyboard's steering assist switched off.
- **Realism levels**: Casual (no tyre wear, forgiving tyre temperatures, milder rain), Standard and Full.

## Cars
| Car | Model | Notes |
| :-- | :-- | :-- |
| **LC26 Prototype** (default) | 6-DOF rigid body on the track colliders | 1.6 L V6 turbo + 350 kW MGU-K, 4 MJ battery, Boost (usable any time) and Overtake Mode (earned within 1 s at the detection point in races, +0.5 MJ recharge); turbo boost that builds with exhaust energy while the MGU-K fills the lag; Z/X-mode Straight Mode active aero; live telemetry channels |
| **LC25 Prototype** | 6-DOF rigid body | 2025-spec Formula car: 1.6 L V6 turbo + 120 kW MGU-K and an MGU-H, 4 MJ battery under the 2025 energy-flow rules, rear-wing DRS, ground-effect aero mapped against ride height |
| **F1 2007** | 6-DOF rigid body | 2007-spec Formula grid (11 teams and their drivers under made-up names, 26 driver liveries, each bringing its own team's chassis, V8 sound, animated steering driver and helmet, plus an early-season body for one team): 2.4 L NA V8 to 19,000 rpm, 7-speed gearbox, grooved tyres, TC and no ABS, no ERS or DRS. Models, sounds and physics from Cimmerian Iter's mod, used with permission |
| **Mercedes-AMG GT3 Evo** | 6-DOF rigid body | 6.2 L NA V8, 6-speed sequential, multi-stage ABS / TC, its own braking-point model. The BMW M4 GT3 Evo drives on its physics |
| **MTRacing 496R** | 6-DOF rigid body | 2025 prototype: 4.0 L NA V8, rear-wheel drive, 6-speed paddle shift, heave springs, splitter / diffuser / rear-wing aero, TC, three slicks. 20 liveries, a live wheel screen and shift lights. Model, sound and physics from munyuturbo's mod of this car, used with permission |
| **LC-LMDH** | 6-DOF rigid body | LMDh prototype: twin-turbo V8 with the class's spec hybrid on a 7-speed spec gearbox, rear-wheel drive, power capped at the driveshafts as the regulations set it, TC and no ABS |
| **Nissan Skyline GT-R R33 JGTC** | 6-DOF rigid body | 1998 GT500: twin-turbo straight six, rear-wheel drive, 6-speed sequential, ride-height aero map. Model, sound and physics from gregsediting's mod of this car, used with permission |
| **Nissan Skyline GT-R R32 JTCC** | 6-DOF rigid body | 1993 Group A: twin-turbo straight six, four-wheel drive through a centre coupling. Model, sound and physics from gregsediting's mod of this car, used with permission |
| **Suzuki Liana 1.6** | 6-DOF rigid body | 2002 road car: 1.6 L four, front-wheel drive through an open differential, 5-speed manual, ABS and TC, one street tyre. Physics from alekabul's mod of this car, used with permission |
| **BMW M1 Procar** | 6-DOF rigid body | 1979 Procar: mid-mounted 3.5 L straight six, 5-speed manual, rear-wheel drive. Model, sound and physics from Pfalzdriver's mod of this car, used with permission |
| **Volkswagen Scirocco GTX 16V** | 6-DOF rigid body | 1985 road car: 1.8 L 16-valve four, front-wheel drive, 5-speed manual, one street tyre. Model, sound and physics from Pfalzdriver's mod of this car, used with permission |
| **Chaparral 2D** | 6-DOF rigid body | 1966 sports prototype: 5.4 L V8, two speeds on a torque converter, rear-wheel drive. Model, sound and physics from NPanic's mod of this car, used with permission |
| **Chaparral 2D 427** | 6-DOF rigid body | 1967: 7.0 L V8, three speeds on a torque converter, rear-wheel drive. From the same mod by NPanic, used with permission |
| **Porsche 934 Turbo RSR** | 6-DOF rigid body | 1976 Group 4: 3.0 L turbo flat six, 4-speed gearbox, rear-wheel drive, slicks or the original Group 4 tyres. Model, sound and physics from Pfalzdriver's mod of this car, used with permission |

Each car has its own cockpit, steering wheel and shift lights, plus a multi-layer sound bank (engine, turbo, transmission, shifts, backfires, limiter, tyre skid, TC cut). Interior and exterior sounds switch with the camera.

## Circuits
| Circuit | Country | Length |
| :-- | :-- | --: |
| **RISE Motordrome** (default; short / Grand Prix lap) | Rwanda | 5.34 / 5.89 km |
| Chang International Circuit | Thailand | 4.57 km |
| Okayama International Circuit (GP / Piper / Formula Drift) | Japan | 3.71 / 1.97 / 1.97 km |
| Red Bull Ring, Spielberg (GP / South / Inner skill course) | Austria | 4.31 / 2.34 / 0.93 km |
| Automotodrom Grobnik | Croatia | 4.17 km |
| Motorsport Arena Oschersleben | Germany | 3.69 km |
| Circuit de Monaco | Monaco | 3.31 km |
| Istanbul Park | Turkey | 5.32 km |
| Dunsfold Aerodrome | United Kingdom | 2.88 km |
| Barbagallo Raceway | Australia | 2.39 km |
| Virginia International Raceway (Full / North / South / Grand East / Grand West / Patriot, both ways) | United States | 5.25 / 3.66 / 2.61 / 6.46 / 6.64 / 1.57 km |
| Sachsenring (GP / short course) | Germany | 3.66 / 1.52 km |
| Norisring | Germany | 2.16 km |
| Circuit de la Sarthe, 1982 | France | 13.65 km |
| Bridgehampton Race Circuit | United States | 4.54 km |
| SpeedVegas | United States | 1.84 km |
| Riverside International Raceway (Long / Short / NASCAR course) | United States | 5.23 / 4.03 / 4.15 km |
| Watkins Glen International (Grand Prix / Short course) | United States | 5.46 / 3.93 km |
| Willow Springs International Raceway (Big Willow) | United States | 3.94 km |
| Qiddiya Speed Park | Saudi Arabia | 8.16 km |
| Las Vegas Strip Circuit | United States | 6.17 km |
| Jeddah Corniche Circuit | Saudi Arabia | 6.20 km |
| Valencia Street Circuit | Spain | 5.41 km |
| Road America (Full circuit / Motorcycle course) | United States | 6.44 / 6.49 km |

RISE Motordrome is my reading of the circuit planned beside Lake Kidogo at Bugesera, about 1,400 m above sea level: traced on the designers' own aerial renders and built in Blender on the site's real ground. Two anticlockwise laps share one model: the short lap (5.34 km, 14 corners, the default) and the Grand Prix lap (5.89 km, 17 corners, 191 m climbed a lap).

Chang, Okayama, Spielberg (Red Bull Ring), Grobnik, Oschersleben and Monaco are Assetto Corsa circuits by **Mitja Bonca** (used with permission), converted by `scripts/tracks/port_ac_track.py` with their 3D/2D trees, dynamic tyre grooves, skidmarks, starting lights and trackside semaphores, AI fast/pit lanes, kerbs, surface tables, section names, DRS zones, and TV cameras. Barbagallo and VIR are by **dazzyb2k3**, Sachsenring, Norisring, Le Mans 1982 and the two hill climbs by **gunnar333**, Watkins Glen, Bridgehampton and Riverside by **LilSki**, Road America by **LilSki** and **Johnr777**, SpeedVegas by **Gogol**, Willow Springs, the Las Vegas Strip Circuit and the Jeddah Corniche Circuit by **Nukedrop** (with UI and sections by **Fanapryde** and helicopters by **Mascot**), and Istanbul Park by **Enver Bozkaya** (SRTR), all used with permission and converted the same way. The Valencia Street Circuit is by **gonzaluigi**, used with permission and read from its rFactor files (`scripts/tracks/extract_rf1_track.py`). Qiddiya Speed Park is by **Maxim555** (circuit) and **Zhenix** (scenery), both used with permission. Dunsfold Aerodrome is by **ACU**.

Every circuit is meshopt-compressed (`npm run compress-tracks`) while keeping hidden physics meshes bit-exact, and has a lap-time-optimal racing line for each car class (the hill climbs and Le Mans keep a geometric one for now). Open the sim with `?colliders=1` to see the physics surfaces drawn over the circuit.

## Hill climbs
| Hill climb | Country | Run | Climb |
| :-- | :-- | --: | --: |
| Goodwood (Festival of Speed) | United Kingdom | 1.89 km | 94 m |
| Borgloh (Osnabrück hill climb) | Germany | 2.02 km | 76 m |

A hill climb is one timed run from the start line to the finish, one car at a time, so it has no AI or online races.

## Racing
- **Career mode**: regional and historic ladders with seasons, rivals, promotions and pre-season test days, running from the Club Cup (Suzuki Liana) and Coupé Cup (VW Scirocco) through Touring, Classic GT, Prototype Cup, GT3, Endurance Prototypes and Grand Prix, plus Procar, Group 4 Classic and Can-Am Legends, with a TV-style pre-race show before each round.
- **Time trials**: a Weekly Trial on a rotating circuit and car (fixed assists and realism, dry track) alongside the permanent Middle Gear Lap Board (Suzuki Liana at Dunsfold), with Hall of Fame podium records and `S.T.I.G.` and `GOAT` badges.
- **Race the AI**: up to 11 AI cars (five by default, default skill 95) with optional qualifying, standing or rolling starts (with formation speed limiter, live pace bar and 3-2-1 countdown), pit stops using each circuit's real pit lane and boxes (with pit speed limiter and required stops), yellow and blue flags, Virtual Safety Car, traffic and side-by-side racing, and after the flag a cool-down lap, full-screen podium and results screen. The AI level runs from Rookie to Alien and can be changed from the pause menu. In the rain the AI fits intermediates or full wets and plans its corner speeds and braking on the wet grip. An optional voice spotter (off by default under **Settings → Audio**, three Kokoro-82M voices with an optional pit-radio filter) calls cars alongside.
- **Split gaps**: the gap to the car ahead and behind at every sector split.
- **Practice tools**: lap and sector timing, a live delta, a lap telemetry analysis view (speed, throttle, brake, gear and steering traces, driving line map and corner observations), a ghost of your best lap (saved locally, exportable and importable), flashback rewind, optional practice damage, an instant replay of up to 20 minutes with free cameras, and shareable car setups.
- **Multiplayer**: private rooms, peer-to-peer over WebRTC, with qualifying, full race rules, car class and spec locks, live livery sync, and car-to-car collisions on by default (with safety guards and a ghost toggle). Host a room and send the link, or join with a friend's 6-character code; a manual offer/answer copy-paste works with no server at all, and browser tabs on the same machine can race each other. On librecorsa.org the site's own room server pairs the players and hands out relay servers for networks that block a direct link; without it the public PeerJS broker pairs them. Other players' cars are sent 60 times a second and predicted to the present from their newest packet, timed by the fastest trip measured, so you touch a car where you see it; contact with them is soft and switches off while their packets are stale. A car that goes quiet keeps going for a second, turns see-through after half a second and disappears after two, until it is heard from again. Everyone in a room needs the same version of the game (and matching mod hashes when racing mods).
- **Open races**: under Multiplayer, a race on the week's circuit and car (RISE Motordrome in the Dunsfold week, which is a time trial only) starts every 20 minutes for whoever has joined, with the week's fastest on pole (alone, you race the AI). Cars are ghosts on the opening lap, and after it a car that is stopped, going the wrong way, rejoining the track or ramming another passes through the others, as does a car that has taken the flag.
- **Race results**: the race server (or a room's host) sends one official result for everyone. Open races are kept, and the Open races card shows the week's top five by wins and podiums and your own record. A result counts for your name once you've claimed it with a lap on the board.
- **Online leaderboard, profiles and accounts**: one board per circuit and car. Every driver appears once, with their fastest lap, car setup, assists, realism, surface and input icon (keyboard, controller, wheel or touch), and the board can be narrowed to no-assist, full-realism or wet laps. New personal bests are posted automatically, and any lap on the board can be raced as a ghost. Click any driver to open their profile and career totals. Optional accounts (Discord, Google, Steam or a passkey) keep your driver names, settings, setups, race history and best laps synced across devices; without an online side, the board lists your own best laps.
- **Usage counter and public stats**: when you stop driving, the game sends the circuit, the car, the mode, the minutes driven and the laps completed, and the site only adds them to daily totals by country (shown on the public [stats page](https://librecorsa.org/stats)). It also sends what you drove with, the kind of screen, whether the track was wet, the assists and the game's version, each counted on its own. No player id, no cookie, no address is kept, and nothing ties one drive to the next. What the site keeps is set out on the [privacy page](https://librecorsa.org/privacy).
- **HUD and languages**: 15 HUD layouts (Blade by default) with a live layout editor (move, resize and toggle panels per layout) and colour-blind palettes, translated into 12 languages (English plus 11 translations, including right-to-left Arabic menus).
- **Cameras**: broadcast T-Cam (default), cockpit eye-point with live mirrors and the steering-wheel display, dash and shoulder views, chase presets, trackside TV cameras (`F8`) that pan, zoom and cut between corners, and a free-flying camera (`F7`).

The online side (rooms, boards, scheduled races) is a Cloudflare Worker in [`cloudflare/`](../cloudflare/README.md). It is optional: a copy of the game without it still has peer-to-peer rooms and local lap times.

## Hardware
- **Wheels**: steering, pedals and buttons through the browser for any wheel (including 8-way POV hat-switch D-pad navigation and automatic setup for bundles such as the MOZA R3). Force feedback straight from the browser over WebHID for bases that use the standard HID PID protocol, classic/HID++ Logitech wheels and listed Thrustmaster bases, or through a local bridge on Windows. [Supported wheels](CONTROLS.md#supported-wheels) lists what has been tested.
- **Gamepads**: Xbox and PlayStation, with rumble and trigger rumble. A DualSense paired over WebHID (Chrome or Edge) also gets adaptive triggers, haptics and its lights; DualSense and DualShock 4 support WebHID gyro tilt steering.
- **Touch**: on-screen pedals and steering (including a four-button layout), or tilt to steer. On a phone or tablet the title screen offers to install the game, so it opens full screen from the Home Screen.
- **Telemetry out**: 60 Hz UDP JSON through the bridge, for dashboards and motion rigs. The bridge relays it with or without a wheel, on Windows, macOS or Linux; the packet format is `TelemetryOutPacket` in `src/lib/input/telemetry-out.ts`.
- **Setup wizard**: picks your device, sets your driver profile, and tunes steering, pedals and force feedback on first launch.
- **Triple screens**: three independent off-axis views under **Settings → Display → Screens**, using your monitors' physical width, distance, bezel, side angle and eye height for true field of view, with menus and HUD on the centre screen and optional side-screen resolution scaling (not yet tested on a real triple-monitor rig).
- **VR (work in progress)**: WebXR headsets (standalone Meta Quest, Pico and Wolvic browsers, or Chrome with SteamVR / OpenXR), from the pause menu or **Settings → Display → Graphics**, with live wing mirrors, in-cockpit HUD plates, an in-headset pause panel and controller mapping. Standalone headset fixes were verified in an emulated Quest 3 and are not yet confirmed on real hardware.
