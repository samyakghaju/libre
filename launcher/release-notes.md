Nepal Racing as a desktop app: the game runs from this computer, with no network needed, opens in its own window, and converts circuits and cars from other games into mods. Built by GitHub Actions from this tag's source (`.github/workflows/release-launcher.yml`).

## What's new in 0.4.0
- Converting got a lot more dependable. Put a car or circuit download in Documents/LibreCorsa/import as it is (.zip, .7z or .rar, packs of several, archives inside archives) and press Convert. The Mods panel shows each step and says plainly why something didn't convert.
- From my testing on one big library, 637 of 645 cars and 239 of 259 circuits convert now. Before, 305 of those cars did.
- Hybrid and electric cars keep their own battery and motors. Cars with locked data still convert, on the closest base. Every car keeps its own engine sound.
- A car that spins on its test lap is tried on another base, and a brake balance that spins it is moved forward. The import says when it does either.
- Nepal Racing fits your game launcher now. The app carries an `art` folder with the cover, wide cover, background, logo and icon that Playnite, Steam, Heroic and Lutris ask for.
- **Add to Steam** (Settings > Profile and data > Data) puts Nepal Racing in your Steam library as a non-Steam game, art and all. Quit Steam first: it rewrites its library when it closes.
- On Windows, Nepal Racing puts itself in the Start menu, so Windows search finds it and Playnite's scan for installed programs lists it with its icon.
- `--fullscreen` opens the game full screen, for Playnite's full-screen mode or Steam Big Picture. In Steam, add it under the game's Properties > Launch options.
- The game keeps running at full speed when another window covers it, such as your wheel's software: the picture and force feedback no longer stop, and the simulation keeps its share of the CPU. On laptops with two GPUs, Windows and macOS draw it all on the faster one.
- The app runs the force feedback bridge itself: on Windows a wheel gets force feedback with no Node.js and no terminal. Playing on librecorsa.org in your usual browser, you get force feedback from the app running beside it too.
- Your settings, setups, liveries, careers, race history and driver key come over from the website: press **Save all** under Settings > Profile and data > Data on librecorsa.org, then load the file in the app's first setup (or with **Load** on the same tab). Signing in to your account with a code brings them too.
- In the app, the game's page and its simulation share memory, so the physics and force feedback keep time better when the page is busy.
- `--uncapped-fps` draws frames as fast as your GPU can instead of once per screen refresh. It's off by default, because it can tear and makes the GPU run hot.
- The new Ultra graphics preset runs on WebGPU. Windows and macOS have it in Chrome already. On Linux, start the app with `--webgpu` to switch it on. It's off by default there, because Chrome leaves WebGPU off on Linux for some GPUs and drivers that misbehave with it.

## Downloads
- **macOS (Apple Silicon):** `LibreCorsa-*-mac-arm64.dmg` (or the `.zip`)
- **macOS (Intel):** `LibreCorsa-*-mac-x64.dmg` (or the `.zip`)
- **Windows (x64):** `LibreCorsa-*-win-x64.zip`
- **Linux (x64):** `LibreCorsa-*-linux-x64.tar.gz`

`launcher-latest.json` and its `.sig` are for the app itself: it checks for a newer release, and installs one only when its signature matches the key built into the app.

## Installing
- **macOS:** open the `.dmg` and drag Nepal Racing to Applications. The app is signed with a Developer ID and notarised by Apple, so macOS opens it without a warning. It then asks once to let Nepal Racing use Documents, where your mods go.
- **Windows:** unzip the folder anywhere you can write to (not Program Files), and run `LibreCorsa.exe`; it adds Nepal Racing to your Start menu. If SmartScreen stops it, click **More info**, then **Run anyway**.
- **Linux:** unpack the folder anywhere and run `librecorsa`; it adds Nepal Racing to your app menu.

The game opens in Chrome, Edge, Brave or Chromium when one is installed (wheels, pedals and pads need one), else in your default browser. Closing the game's window quits the app.

## Your files
Mods and the circuits and cars to convert are in **Documents/LibreCorsa** (`mods/`, `import/`); the Mods panel's **Open folder** buttons take you there. Saves live in the app's own browser profile and stay through updates.

## Updates
The app checks this repository's releases every few hours when online, downloads a newer one in the background, and offers **Restart to update** on the title screen (or installs it the next time it starts). If an update can't be installed, the app keeps its version.

## Code signing policy
Free Windows code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org). Who builds, reviews and approves releases, and what the app sends, is in the [code signing policy](https://github.com/librecorsa/librecorsa#code-signing-policy).
