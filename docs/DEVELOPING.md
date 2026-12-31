# Developing Sleekmeeter

How to build, test and change Sleekmeeter. The user guide is in [GUIDE.md](GUIDE.md).

## Build it

### Option A: GitHub Actions (no tools needed)

Push this folder to a GitHub repository. The included workflow (`.github/workflows/build-windows.yml`) builds on a Windows runner; download **Sleekmeeter-portable** from the run's Artifacts section.

### Option B: on your PC

1. Install [Rust](https://rustup.rs) (default MSVC toolchain, with the Visual Studio C++ build tools it asks for) and [Node.js](https://nodejs.org) 20+.
2. In this folder:
   ```
   npm install
   npm run build
   ```
3. The app is at `dist\release\Sleekmeeter\Sleekmeeter.exe`.
4. For a local test build, run `npm run package:dev`. The per-user installer and portable zip land in `dist\release`, with a `-dev` suffix such as `0.23.0-beta.6-dev`.
5. To package a release, run `npm run package`. The installer and portable zip land in `dist\release`, along with an MSI when the version supports it.

For live development with Voicemeeter running: `npm run dev`.

To check a build against your real Voicemeeter, run `npm run test:live` after `npm run build`. It runs a copy of the build from a temporary folder with a copy of your settings, closes your Sleekmeeter while it runs and starts it again afterwards, plays a test tone and your mic back, and opens Notepad once. Add `-- --no-sound` to skip the sound, or `-- --keep` to keep the folder and its log. `npm test` runs the checks that need no Voicemeeter, several at once (`tests/all.mjs`; `node tests/all.mjs ui-themes` runs only the ones with that in their name, and `TEST_JOBS` sets how many run together).

`npm test` also fails if the interface has English text without a translation: `scripts/i18n-check.mjs --strict` reads the code, and `tests/ui-languages.mjs` opens every view in each language. Text that's meant to stay English goes in `scripts/i18n-ignore.txt` or `tests/ui-languages-ignore.txt`.

`npm test` also presses every button, tab, switch and link in Graphite for each edition of Voicemeeter (`tests/every-button.mjs`), and fails if one can't be reached or causes an error. `node tests/every-button.mjs` without a theme's name does it in all of them, which takes a while.

`npm test` includes `tests/ui-themes.mjs` (also `npm run test:themes`, or `node tests/ui-themes.mjs clay glitch` for some themes only). It opens every theme in THEMES (src/app/20-start.js) at the smallest window, 760 x 520, and at 1280 x 800, and fails if a short label wraps, text is cut off, anything spills out of its channel, menu or dialog, or two buttons overlap. It also checks the tray panel in both layouts, at the size the panel asks for, the volume overlay at 340 x 120 and the in-game mixer at 920 x 250. `tests/ui-contrast.mjs` (also in `npm test`; `npm run test:contrast`, `--report` to list the faintest text per theme) photographs every view, every dialog and every Settings section in each theme, once as it is and once with the text made transparent, and fails if text or an icon is under 3:1 against the pixels behind it, or a switch's knob or lit track can't be told from its row. A new theme is checked as soon as it is in THEMES. For cost, run `node tests/perf-themes.mjs [theme ...]` and compare with Graphite: animate with transform and opacity only, never a position, size, blur or shadow.

## Preview the UI without Windows

Open `src/index.html` in any browser. With no Voicemeeter available it runs against a simulated Voicemeeter Banana. Add `?edition=1` (Standard) or `?edition=3` (Potato) to try the other layouts, `?panel` for the tray panel, `?update` for the update button, or `?offline` for the "not running" screen.

## How it works

- `src-tauri/src/vm.rs` finds Voicemeeter through its uninstall registry key, loads `VoicemeeterRemote64.dll`, and wraps the `VBVMR_*` functions (login, get/set parameters, levels, run).
- `src-tauri/src/main.rs` polls `VBVMR_IsParametersDirty` and `VBVMR_GetLevel` about 30 times a second, sends `vm-state` and `vm-levels` events to the window, and exposes commands for setting parameters and managing scenes.
- `src-tauri/src/gain.rs` works out fades, fading mute and ducking (Voicemeeter does the fading itself with `FadeTo`); `fades.rs` connects it to Voicemeeter and handles scene fades. `recorder.rs` drives the recorder, and `devwatch.rs` restarts the audio engine when a device comes back. `outputs.rs` keeps the output profiles, `hold.rs` handles push to talk and push to mute, and `appvol.rs` reads and sets each app's volume through Windows' audio sessions.
- `src-tauri/src/settings.rs` keeps settings in `settings.json`; `win.rs` handles start with Windows and Voicemeeter's window; `apps.rs` lists running apps for automatic scenes; `update.rs` checks GitHub for new releases.
- `src-tauri/src/actions.rs` runs one action (what shortcuts, MIDI, chat, the Stream Deck and the phone page all use); `macros.rs` runs several with waits, and `triggers.rs` decides when automatic rules start and end. `deviceeq.rs` puts EQ presets on with their devices, and `micdsp.rs` is hum removal and the de-esser. `sceneundo.rs` keeps the mix from before a scene, `vmguard.rs` restarts Voicemeeter after a crash, `report.rs` adds up the after-stream report, `views.rs` switches mixer views for scenes, rules and shortcuts, `gamemix.rs` runs the in-game mixer (its window takes no input: a mouse hook does, only while it's open), `sleeptimer.rs` is the sleep timer, `speakerdelay.rs` measures how late each output is, and `btd700.rs` keeps a Sennheiser BTD 700 dongle in Gaming mode. The phone page is `src-tauri/remote.html`; `tests/automation.mjs` runs it against a pretend PC.
- `src/` is the interface (plain HTML, CSS and JavaScript). `engine.js` talks to the Rust side inside the app, or to the simulator in a browser. `osd.html` is the volume overlay and `gamemix.html` the in-game mixer.

Parameter names follow the Voicemeeter Remote API documentation (e.g. `Strip[0].Gain`, `Strip[3].B1`, `Bus[0].Mute`), so adding more controls is mostly a matter of adding buttons that call `engine.setFloat(...)`.
