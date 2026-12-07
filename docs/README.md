# Nepal Racing Documentation

Nepal Racing is a free, open-source racing simulator that runs directly in your browser at [librecorsa.org](https://librecorsa.org/). These docs cover everything from setting up a wheel and racing online to porting hardware or content and inspecting the physics engine.

Everything here is maintained alongside the source code and published at [docs.librecorsa.org](https://docs.librecorsa.org/) directly from the repository's `docs/` directory.

## Start here

- [FAQ](FAQ.md): short answers on what Nepal Racing is, playing it, the cars and circuits, and the licence.
- [Features](FEATURES.md): everything in the game: the physics, the cars and circuits, the ways to race, and the hardware it works with.

## Playing

- **[Controls, controllers, and wheels](CONTROLS.md)**: Keyboard bindings, gamepads, DualSense features, touch controls, wheel calibration, and force feedback.
- **[Driving, setups, weather, and 2026 rules](DRIVING.md)**: Realism levels, tyre thermodynamics and wet grip, track evolution, 2026 active aero and MGU-K rules, Garage setup sheets, race starts and pit stops, and Career mode.
- **[Racing online and lap boards](ONLINE.md)**: Private multiplayer rooms, scheduled open races, leaderboards, ghosts, setup sharing, Time Trials, the weekly challenge, and the public `/stats` page and API.
- **[UDP telemetry and the local bridge](TELEMETRY.md)**: Streaming 60 Hz JSON telemetry to dashboards, SimHub, bass shakers, and motion rigs, plus bridge CLI flags.
- **[Performance and troubleshooting](PERFORMANCE.md)**: System requirements, graphics presets, automatic quality scaling, offline caching, URL parameters, and fixing common issues.
- **[Triple screens](SCREENS.md)**: Three monitors with a view of their own each: measurements, the true field of view, and performance.
- **[VR headsets](VR.md)**: WebXR on standalone headsets and PCVR: entering VR, head tracking and seat adjustment, cockpit HUD, performance defaults, and known limits.
- **[Desktop and Android apps](DOWNLOADS.md)**: Installing and running the desktop and Android apps, user data and mod folders, offline play, signed auto-updates, official release sources, SHA-256 checksums, and Android signing certificate verification.

## Porting

- **[Porting cars](PORTING-CARS.md)**: Converting car mods or Sketchfab-style GLB models and FMOD audio banks for a local build.
- **[Porting circuits](PORTING-TRACKS.md)**: Converting Assetto Corsa track mods or modelling and exporting an original circuit in Blender.
- **[Porting a circuit from an F1 25 mod](PORTING-F1-MODS.md)**: Extracting `.erp` track archives for personal, local use.
- **[Porting a circuit from an rFactor mod](PORTING-RFACTOR.md)**: Converting an rFactor 1 circuit (`.scn`, `.gmt`, `.aiw`) through the Blender circuit builder.
- **[Porting wheels](PORTING-WHEELS.md)**: Debugging and adding WebHID force feedback support for steering wheel bases.

## Contributing

- [Get involved](GET-INVOLVED.md): reporting bugs, bringing a circuit or car, translating, code and docs.
- [Translating](TRANSLATING.md): adding a language, translating it with an AI model, and adding text to the game.
- [Self-hosting and the online backend](SELF-HOSTING.md): deploying Nepal Racing as static files, or with the optional Cloudflare Worker (D1, R2, Durable Objects and TURN).

## How it works

- [How the code fits together](ARCHITECTURE.md): a map of the repository, the threads, and the rules that keep players' data working.
- [Physics validation](physics/README.md): the tyre model and the cars measured against real telemetry and reference data.
- [Race AI, contact and damage](race-ai.md): how the AI drivers race, and what happens when cars touch.

## Modding

- **[Making mods](modding.md)**: Creating, validating, and packaging data-only mod packages for circuits, cars, liveries, custom sound banks, physics patches, and sharing through catalogues.
- **[Painting liveries](LIVERIES.md)**: Templates for the F1 cars, GT3s, and LMDh, how to paint and package them, and how to send a livery in.
- **[Importing mods from other games](importing-mods.md)**: Converting Speed Dreams and Assetto Corsa circuits and cars (and your own Blender circuits) into packages, in the launcher or from the command line, and what their licences allow.
- **[Converter coverage](converter-coverage.md)**: What the Assetto Corsa importers convert, measured on a real library of 645 cars and 260 circuits: what stops a mod, what is guessed or left out, which physics values aren't carried, and how to measure your own.

## Elsewhere

- **Source code, issues, and releases:** [github.com/librecorsa/librecorsa](https://github.com/librecorsa/librecorsa)
- **Contributing guide:** [CONTRIBUTING.md](../CONTRIBUTING.md)
- **Reporting a security issue:** [SECURITY.md](../SECURITY.md)
