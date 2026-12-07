# FAQ

Short answers to what people ask most, with links to the full pages.

## About Nepal Racing

### Is Nepal Racing free? Will it stay free?

Yes, for good. There are no ads, no paid content and no paid tiers. Donations pay for the servers and help me keep working on it, and they don't unlock anything in the game.

### Who makes it?

I do, Alp Yalay, as a side project next to my job. I write it with the help of AI coding tools. Most cars and circuits were made by modders who let me use their work, and every one of them is credited in the game and in [CREDITS.md](../CREDITS.md).

### Why is it called Nepal Racing?

"Libre" as in free and open, and "corsa" is Italian for race.

### How often is it updated?

When I have time. Nepal Racing is a hobby next to my job, so updates come in bursts. What's new on the home page at [librecorsa.org](https://librecorsa.org/) lists every one. The game tells you when a new version is ready, and a reload gets it.

### Is librecorsa.com, or another site with the name, official?

No. **[librecorsa.org](https://librecorsa.org/) is the only official Nepal Racing website**, and the code lives at [github.com/librecorsa/librecorsa](https://github.com/librecorsa/librecorsa). Every other site with Nepal Racing in its address or title is unofficial, whatever it claims. I don't run or approve any of them. That includes librecorsa.com, librecorsa.games, librecorsaplay.com and the "guide", "play" and "unblocked" sites. Many use the game's name without permission to sell ads, and those ads can bring pop-ups and fake virus warnings. Nepal Racing has no ads, and I earn nothing from those sites.

**Sites that copy Nepal Racing's cars and circuits without permission, or run ads around the ones licensed for non-commercial use, are breaking the law.** Nepal Racing's code is open source, but most of its cars and circuits are not. Most modders allowed theirs in Nepal Racing only, many models are licensed for non-commercial use only, and RISE Motordrome is all rights reserved. Hosting those files elsewhere without permission, or making money from them with ads, breaks their licences and infringes their makers' copyright. I report sites that do this to their hosts and ad networks. In December 2026, librecorsaplay.com ran ads around a copy of RISE Motordrome (that copy is now offline), and librecorsa.games began running ads on the page where it plays its own copy of RISE Motordrome.

Play on librecorsa.org so your laps, settings and garage save, and your wheel and full screen work. How others may use the name and logo is in the [trademark policy](../TRADEMARK.md).

### Is it safe? A site showed me pop-ups or said my phone was hacked

librecorsa.org has no ads and no pop-ups, and in a browser there's nothing to install. Pop-ups and "your phone is hacked" warnings come from ads on other sites that use the name. Close them, don't install anything they offer, and play on [librecorsa.org](https://librecorsa.org/). The desktop and Android apps are only on [librecorsa.org/download](https://librecorsa.org/download) and the project's GitHub releases.

### Is it affiliated with Formula 1, the FIA or any team?

No. Nepal Racing is an independent fan project, not affiliated with Formula 1, the FIA, any team or any circuit.

## Playing

### What can I play it on?

- **In a browser** on Windows, macOS or Linux: any browser with WebGL2 and hardware acceleration turned on.
- **The desktop app** for Windows, macOS and Linux, which plays offline and updates itself, plus an **Android app** (Android 7 or later, with Chrome). Online, both play the live game, so updates arrive without reinstalling. See [Desktop and Android apps](DOWNLOADS.md).
- **iPhone and iPad** in Safari. Share, then Add to Home Screen, gives you full screen.
- **VR headsets** through WebXR (standalone headsets like Quest and Pico, or PCVR in Chrome/Chromium with SteamVR or OpenXR), from **Settings > Display > Graphics** or **Enter VR** in the pause menu, with in-cockpit HUD plates, headset controller support, and an in-headset pause and recenter panel. It's experimental, so expect rough edges. See [VR headsets](VR.md).

### Can I play offline?

In the desktop app, yes. It has the game built in and keeps every car and circuit it loads, so without a connection it plays what it kept. Most circuits and cars are only served from librecorsa.org, because their makers allowed Nepal Racing to host them, not for the files to be passed around, so each needs loading once while you're online. Racing online needs a connection, of course.

In a browser, not yet. If you clone the repository, you can run RISE Motordrome with the LC26 and LC25 Prototypes on your own machine without a connection.

### Which wheels and controllers work?

- **Controllers**: Xbox and PlayStation pads, with rumble. A DualSense paired in Chrome or Edge also gets adaptive triggers, haptics and its lights. Phones and tablets have touch controls or tilt to steer.
- **Wheels**: any wheel your computer sees as a game controller can steer, brake and accelerate. Force feedback works straight from Chrome or Edge on many bases, or through a small bridge on Windows for the rest.
- I've only driven a MOZA R9, and a player has confirmed force feedback on a PXN V99 in Chrome on Windows, so the rest of the list is what the code should do. [Which wheels work](CONTROLS.md) has the table, and a wheel report on GitHub moves your wheel into it.

### How do I race my friends?

Open Multiplayer and press Host a room. Send your friends the invite link or the six-character code. A room takes you and up to 15 friends, and everyone needs the same version of the game. There's also an open race every 15 minutes that anyone can join. See [Racing online](ONLINE.md).

### It's slow, the screen went black, or it crashed. What do I do?

- **Slow**: first check that your browser's hardware acceleration is on (in Chrome: Settings > System > "Use graphics acceleration when available"), then reload. If it's still slow, lower Quality in Settings > Display > Graphics or turn on Automatic quality, and race fewer AI cars. On a phone, the 30 fps frame rate keeps it cooler.
- **Black or blank screen**: usually the browser lost its connection to the graphics card. The game shows what to press. If it says 3D graphics are off, turn on hardware acceleration in your browser and reload.
- [Performance and troubleshooting](PERFORMANCE.md) has the rest, and how to send me a bug report with the details I need.

### How are lap times checked? Are there cheaters?

The board checks every lap for plausibility, but it can't prove a lap was driven. If a time looks wrong, report that entry in a GitHub issue and I'll look at it.

### Do I need an account? What do you collect?

No account is needed, and you don't have to give a name to play. When you stop driving, the game sends what you drove and for how long, and the site only adds it to daily totals. No player id, cookie or address is kept. The [privacy page](https://librecorsa.org/privacy) has the details.

Accounts are optional, and you sign in with Discord, Google, Steam or a passkey. An account keeps your driver names, settings, setups, liveries, race history and personal bests the same on every device you sign in on. If you only play on one device, you don't need one. Without one, your name is held by a driver key saved in your browser, so save the key to a file (Settings > Profile and data > Data) before clearing site data.

## Cars and circuits

### Are the cars and circuits taken from other games?

Some cars and circuits started as community mods that modders made for other sims. They're in Nepal Racing because their makers said yes, and each one names its maker in its Source panel in the game and in [CREDITS.md](../CREDITS.md). The rest are freely licensed models or made for Nepal Racing. If you think something is in the game without permission, open an [issue](https://github.com/librecorsa/librecorsa/issues/new/choose) and I'll check it and take it out if it is.

### Why isn't Monza, Spa or Silverstone in the game?

I add circuits that are freely licensed or whose maker said yes. Famous circuits come in when a modder who built their own version gives permission.

### Can I request a car or circuit?

Yes, but a request alone rarely gets one in, since I can only add what I have permission for. The ways that work:

- **Ask the modder.** If you know a mod you'd like, ask its author to let Nepal Racing use it, and post their answer in a [request](https://github.com/librecorsa/librecorsa/issues/new?template=content-request.yml).
- **Port it yourself.** With the author's permission, convert it with the [circuit](PORTING-TRACKS.md) or [car](PORTING-CARS.md) guide and open a pull request. [Get involved](GET-INVOLVED.md) explains how.
- **Make your own.** Your own circuit or car, under a licence that lets Nepal Racing host it, goes in the same way.

### Will you add real F1 teams, drivers or liveries?

No. What I add myself needs the rights to it. Some cars ported from mods carry real brand names and liveries. Those are their makers' work, and their responsibility.

### Can I paint my own liveries or install mods?

Yes, in the [desktop app](DOWNLOADS.md) (the hosted web version on `librecorsa.org` does not load local mods):

- **Custom liveries:** Nepal Racing ships painting templates for five cars (LC26 Prototype, LC25 Prototype, Mercedes-AMG GT3 Evo, BMW M4 GT3 Evo, and LC-LMDH). See [Painting liveries](LIVERIES.md) for templates and packaging instructions.
- **Mods and conversions:** Drop mod packages into `Documents/LibreCorsa/mods/` (see [Making mods](modding.md)), or drop Assetto Corsa, Speed Dreams, or Blender circuits and cars into `Documents/LibreCorsa/import/` and convert them directly from the desktop app's **Mods** panel (see [Importing mods from other games](importing-mods.md)).

### Will Nepal Racing come to Steam or consoles?

No plans right now.

## Open source

### Can I use the code or host my own copy?

Yes. The code is under the [GNU Affero General Public License v3.0](../LICENSE), so you can run it, change it and host it. If you run a changed version for other people, you share its source under the same licence. A clone carries no car and no circuit. Every circuit and every car, RISE Motordrome and the LC26 and LC25 Prototypes among them, stays on librecorsa.org.

### Can I use the cars and circuits in my own game or mod?

It depends on each one, and [CREDITS.md](../CREDITS.md) lists every maker and licence.

- **Under a Creative Commons licence**, you can use it on that licence's terms. That includes the LC26 Prototype's, the LC25 Prototype's and the LC-LMDH's bodies (CC BY 4.0).
- **RISE Motordrome** is mine and [all rights reserved](licenses/rise-motordrome.md): play it in Nepal Racing, or in Assetto Corsa from its [OverTake release](https://www.overtake.gg/downloads/rise-motordrome-bugesera-rwanda.88890/). Anything else needs my permission.
- **Used with permission**, as most modders' cars and circuits are, means the permission is for Nepal Racing only. Ask the maker yourself.

### How can I support Nepal Racing?

- **Donate** at [Buy Me a Coffee](https://buymeacoffee.com/alpyalayg). It pays for the servers and helps development.
- **Support the modders.** Each car and circuit's Source panel in the game links its maker's Patreon or PayPal where they have one.
- **Play, report and share.** Bug reports, wheel reports and telling people about the game all help.

### Is there a Discord or a subreddit?

There's a subreddit, [r/librecorsa](https://www.reddit.com/r/librecorsa/), which I run: post clips, setups, lap times and questions there. There's no official Discord, so any Discord server using the name is run by players, not me. Bugs go in [issues](https://github.com/librecorsa/librecorsa/issues/new/choose) (or Feedback in the game), and ideas in [GitHub Discussions](https://github.com/librecorsa/librecorsa/discussions).
