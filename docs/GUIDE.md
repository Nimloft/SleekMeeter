# Sleekmeeter guide

Everything Sleekmeeter does and where to find it. For a quick overview, see the [README](../README.md); for what changed in each version, the [changelog](../CHANGELOG.md).

## Contents

- [Using the mixer](#using-the-mixer)
  - [Where every setting is](#where-every-setting-is)
  - [Themes](#themes)
  - [Make your own theme](#make-your-own-theme)
  - [What feeds what, and why a channel is silent](#what-feeds-what-and-why-a-channel-is-silent)
  - [Signal map](#signal-map)
  - [Rearranging channels](#rearranging-channels)
  - [Mixer views](#mixer-views)
  - [Keeping the window in place, and locking the mixer](#keeping-the-window-in-place-and-locking-the-mixer)
  - [Equalizer (Banana and Potato)](#equalizer-banana-and-potato)
  - [Voice and effects (Potato)](#voice-and-effects-potato)
  - [Listening EQ, Steadier volume and Volume limit](#listening-eq-steadier-volume-and-volume-limit)
  - [A different mix on each output (Potato)](#a-different-mix-on-each-output-potato)
  - [Balance my mix](#balance-my-mix)
  - [Mix history, and comparing two mixes](#mix-history-and-comparing-two-mixes)
  - [In-game mixer](#in-game-mixer)
  - [Surround sound: every channel, and auto upmix](#surround-sound-every-channel-and-auto-upmix)
  - [Line up speakers (Banana and Potato)](#line-up-speakers-banana-and-potato)
  - [Smooth fades](#smooth-fades)
  - [Talk-over ducking](#talk-over-ducking)
  - [Recorder](#recorder)
  - [Devices that come back](#devices-that-come-back)
  - [If Voicemeeter crashes](#if-voicemeeter-crashes)
  - [Fix my audio](#fix-my-audio)
  - [Windows sound devices](#windows-sound-devices)
  - [Crackle doctor](#crackle-doctor)
  - [Driver check](#driver-check)
  - [Bluetooth headset warning](#bluetooth-headset-warning)
  - [Sennheiser BTD 700: Gaming mode by itself](#sennheiser-btd-700-gaming-mode-by-itself)
  - [Privacy and the user count](#privacy-and-the-user-count)
  - [Output profiles](#output-profiles)
  - [Push to talk and push to mute](#push-to-talk-and-push-to-mute)
  - [App volumes](#app-volumes)
  - [Apps tray: drag an app onto a channel](#apps-tray-drag-an-app-onto-a-channel)
  - [Stream mode: Be right back](#stream-mode-be-right-back)
  - [OBS Studio](#obs-studio)
  - [Going live](#going-live)
  - [Show runner](#show-runner)
  - [Instant replay](#instant-replay)
  - [Mic level](#mic-level)
  - [Mic clean-up](#mic-clean-up)
- [NVIDIA](#nvidia)
  - [VST3 plugins on your mic](#vst3-plugins-on-your-mic)
  - [Per-game profiles](#per-game-profiles)
  - [Backup, layout and the setup check](#backup-layout-and-the-setup-check)
  - [Soundboard](#soundboard)
  - [Music controls and the sleep timer](#music-controls-and-the-sleep-timer)
  - [Mic coach](#mic-coach)
  - [Mic chain, Setup guide and hear-yourself test](#mic-chain-setup-guide-and-hear-yourself-test)
  - [Recorder and Voicemeeter options](#recorder-and-voicemeeter-options)
  - [OBS overlay](#obs-overlay)
  - [Chat commands and stream events](#chat-commands-and-stream-events)
  - [Sleekmeeter Remote](#sleekmeeter-remote)
  - [Stream Deck](#stream-deck)
  - [MIDI controller](#midi-controller)
  - [Level history](#level-history)
  - [Your year in sound](#your-year-in-sound)
  - [Tray volume panel](#tray-volume-panel)
  - [Shortcuts and the volume overlay](#shortcuts-and-the-volume-overlay)
  - [Macros](#macros)
  - [Renaming and updating scenes](#renaming-and-updating-scenes)
  - [Trying a scene, and its own fade](#trying-a-scene-and-its-own-fade)
  - [Scene morph](#scene-morph)
  - [Switching scenes automatically](#switching-scenes-automatically)
  - [Updates](#updates)
  - [Startup](#startup)
- [Reporting a problem](#reporting-a-problem)

## Using the mixer

| Do this | To |
| --- | --- |
| Drag a fader (hold **Shift** for fine moves) | Change level |
| Double-click a fader | Glide back to 0 dB |
| Right-click a fader (or press Enter on it) | Type an exact level, like `-10`, `-10db` or `+3 dB` |
| Scroll over a fader (**Alt** for 0.1 dB steps) | Nudge by 1 dB |
| Focus a fader, then ↑ ↓ / PgUp PgDn / 0 | Keyboard control |
| Click **A1–A3 / B1–B2** on an input | Route it to that output |
| Double-click a name (or F2) | Rename the strip or bus in Voicemeeter |
| Click a strip's icon | Open its Routing, Sound, Apps or Appearance settings |
| Right-click a channel | Rename, color, solo, copy its settings to another channel, hide it and more |
| **Ctrl+click** channels | Pick several, then change them together (**Esc** lets go) |
| **Scenes** | Save or recall your whole Voicemeeter setup |
| **Stream** menu | Go-live check, Be right back, Recorder (Banana and Potato), Soundboard, and Music off stream and Save a replay once they're set up |
| **Undo** button (or **Ctrl+Z**) | Undo a recent fader, mute, routing or channel slider change. Right-click it for the mix history |
| **Ctrl+Y** or **Ctrl+Shift+Z** (or **⋯ → Redo**) | Bring back the change you just undid |
| **⋯ → Keep on top** | Keep Sleekmeeter on top of other windows |
| Mini mode button | Switch to a small window with one row per channel |
| Gear button | Searchable Settings, with categories for appearance, mixing, microphones, streaming, connected apps (OBS, Twitch, YouTube, Discord, webhooks), remote controls and system options |
| **⋯** menu | Grouped audio tools and appearance options, including Focused mixer |
| **Ctrl+K** | Open Quick Actions and search for a channel, scene, output profile, tool or setting, or type what to do: **music -10**, **mute mic**, **unmute**, **solo**, **unsolo** |

**Settings → Appearance & layout → Mixer layout → Buttons at the top** chooses which buttons the header shows. The ones you untick move to the **⋯** menu, and one that's switched on, such as **Keep on top**, shows anyway so you can switch it off.

Use **Pin** beside an action in the Stream menu to put its button on the toolbar too. Live, recording, and BRB indicators give you shortcuts to their controls. Click the Voicemeeter status indicator to open **Check my setup**. **Settings → Streaming → Streamer mode** controls whether the Stream menu and pins appear.

**⋯ → Audio Event History** shows playback device changes, output fallbacks, app route recovery and VST3 quarantine. Filter the timeline and select an event to open the relevant controls. The latest 200 events are stored locally and can be cleared from the timeline.

Settings search looks across all categories. On narrow windows, categories move into a grid above the settings. For a clean install, Sleekmeeter opens in the foreground, offers to start Voicemeeter if needed, opens the **Setup guide** and has Theme motion Off, so themes cost the least GPU. Level history and talking-while-muted alerts are opt-in. Existing settings keep their previous choices.

**Settings → Appearance & layout → Mixer layout → Show output names on the routing buttons** labels them with your outputs' names (*Headphones*, *Stream mix*) instead of A1 or B2. Hover over one for the full name.

Channels use a consistent width to keep the mixer tidy, and the input and output sections stay centred in the window. Long names are shortened with an ellipsis; hover over a name to read it in full. Click the dB readout under a fader to type an exact level.

### Where every setting is

Open **Settings** with the gear button. Type in **Search settings…** to search every category at once.

| Settings category | Section | What's there |
| --- | --- | --- |
| **Appearance & layout** | Appearance | 21 themes (**Show all 21 themes**), **Theme motion** (Off, Subtle, Full), **Interface size** and **Theme on start** |
| | Tray volume panel | Rows or Columns, size, opacity, channel icons, the app's icon for inputs with apps assigned, level meters, mute buttons, snap to the corner by the clock |
| | Mixer layout | **Focused mixer**, show output names on the routing buttons, hide the tags that show what changes the sound, hide Solo/Mono (inputs) and Mono/EQ (outputs), show A4 and A5 (Potato), lock channel arrangement, **Keep the window in place**, **Show / hide all device names**, **Reset channel order**, **Reset the layout**, when to show the **Game / Chat** button |
| | Volume overlay | Show the overlay, which monitor, show level changes made while you're in another app, show the app's icon for inputs with apps assigned |
| **Mixing** | Linked fader groups | Groups whose main faders move together (hold **Alt** to move one) |
| | Smooth fades | Fade instead of jumping; mute fade and scene fade times |
| | Talk-over ducking | Trigger channels, Discord friends talking, how much and when to turn down, **Detect speech**, speech confidence, fade times |
| **Audio devices** | Audio devices | **Output profiles…**, **Device fallbacks…**, restart the engine when a device comes back or after sleep (and how long to wait), **Keep Windows sound on Voicemeeter**, Bluetooth call-quality warning, low headset battery warning, Gaming mode and headphone battery for a Sennheiser BTD 700 dongle |
| **Microphone** | Your mic | Which channel is your mic (Discord's mute follows it; webhooks and MQTT report it), and the warning when it's unplugged or switches itself off |
| | Talking while muted | Show “You're muted” when you talk into a muted mic, which channel, how loud, also while push-to-talk is up |
| | Clean-up and plugins (open by default) | Per mic: input format, **Noise removal engine** (NVIDIA or RNNoise on the CPU), strength, remove speaker bleed; **Hum and harsh S sounds**; **Automatic mic level riding**; VST3 plugins; **Export/Import chain…**; listen and compare |
| | Mic Chain & levels | Clip warning (over 0 dB) for a channel, **Check my mic level…**, **Mic Chain…** |
| **Streaming** | Streamer mode | Show the Stream menu and pinned tools in the header |
| | Stream mode: Be right back | What to mute, turn down and play, and the on-screen message |
| | Going live | **Stream gets** (which output is the stream), silent/clipping stream warning, **Stream loudness** (LUFS target), **Go-live check** on stream start, **After-stream report**, **Music off stream** |
| | Instant replay | Keep the last 15–120 seconds, which output, separate tracks, **Save a replay now**, **Open the folder** |
| **Connected apps** | OBS Studio | Connect, address, password, **Check audio tracks…**, OBS scene rules |
| | Chat commands and stream events | Twitch and YouTube channel, who's allowed, cooldown, commands, subs, raids and Super Chats, channel point rewards |
| | Discord | Link to the Discord app, Client ID and secret, mute in Discord with Sleekmeeter's Mute |
| | Webhooks and MQTT | Webhooks (with **Send a test**), MQTT broker, topic prefix, Home Assistant discovery, accept commands |
| **Controls & remote** | Shortcuts | Global shortcuts, including push-to-talk and push-to-mute |
| | Macros | Several actions in a row, with waits, conditions and repeats |
| | MIDI controller | Use a MIDI controller and map its controls, lights and motor faders that follow the mixer |
| | Stream Deck | **Save Stream Deck + profile…** |
| | Sleekmeeter Remote | On/off, **Who can connect**, port, address and key, **Make a new key**, **Guest address** |
| **System & backup** | Startup | Start with Windows, start in the tray, start Voicemeeter, hide Voicemeeter's window (Voicemeeter then starts hidden in the tray), what to do **If Voicemeeter crashes** |
| | Language | English, Deutsch, Français, Español, Português (Brasil), 日本語 |
| | Privacy | The optional anonymous user count |
| | Updates | Check at start, **Check for updates**, **What's new**, test versions |
| | Backups | **Save a backup…**, **Restore from a backup…**, **Export/Import complete setup…**, Voicemeeter backups |
| | Performance | **Performance…**: Sleekmeeter's own CPU and memory, and anything that ran late |
| | About | Version, **Check my setup**, **Open log file** |
| **Tools** | Microphone tools, Mixing and routing, Set up and network, Troubleshooting | Every tool, what it does and a button to open it: Mic Chain, Mic coach, Hear yourself, Apps, Audio Flow, Output profiles, Device fallbacks, Scenes, Game / Chat, Output balance, Personal / Stream mix, Listen to a mix, Setup guide, Setup templates, VBAN, Voicemeeter options, Check my setup, Crackle doctor, Driver check, Audio Event History, Spectrum analyzer, Level history, Guided audio test, OBS audio tracks, Performance, Restart audio engine |

Each channel has its own settings: click its icon.

Point at one of an input's send buttons (**A1**, **B2**…) to see which output it feeds: that output is outlined in the mixer, and its name shows under the button.

| Channel tab | What's there |
| --- | --- |
| **Routing** | Device, **Send to**, **Mute button destination**, **Private monitoring** (cue in headphones), Potato **Level on each output**; on outputs, **Inputs sent to this output**, **Bus mode** and output fallbacks |
| **Sound** | Position (pan, surround position, voice color and effects), EQ, Dynamics, **Listening EQ and volume** presets, **Steadier volume**, voice clean-up and plugins |
| **Apps** | Windows apps sent to this channel |
| **Appearance** | Colour, icon, hide from the mixer, show in the volume overlay, show in the tray volume panel, show in Mix (Potato outputs) |

The header and **⋯** menu hold the tools you open rather than set:

| Where | What's there |
| --- | --- |
| Header | **Apps** (Volumes, Saved assignments, Audio Flow), **Mix** (Potato), **Outputs** (output profiles and fallbacks), **Scenes** (and **Switch automatically** rules), Undo, **Clear all solos** (only while an input is soloed), **Stream** menu, Lock, Mini mode. You choose which of them show |
| **⋯ → Microphone & mix** | Mix history and compare, Balance my mix, Equalizer, Voice and effects, Mic Chain, Mic coach, Hear yourself, Game / Chat balance, Output balance, Line up speakers, Sleep timer |
| **⋯ → Set up** | Setup guide, Setup templates, VBAN network audio |
| **⋯ → Audio troubleshooting** | Crackle doctor, Driver check, Audio Event History, Level history (its on/off switch is at the top of its window), Spectrum analyzer, Restart audio engine |
| **⋯ → Mixer layout** | Mixer views, Show or hide all device names, Focused mixer, Reset channel order, Keep the window in place (also in Settings → Mixer layout) |
| **⋯ → Voicemeeter** | Show Voicemeeter's window, Voicemeeter options, Windows sound devices |

### Themes

Choose from twenty-one themes in **Settings → Appearance & layout → Appearance**, ordered from dark to light. Use **Show all 21 themes** to browse the full lineup. The mixer, mini mode, tray panel, and volume overlay follow your selection. **Theme motion** sets how much every theme moves: Off (the default for new installs), Subtle, or Full. Subtle only uses cheap effects, effects that redraw every frame are Full only, and every theme effect pauses while Sleekmeeter isn't the window in front, so a game or stream gets the GPU. The meters keep moving. Windows reduced motion takes priority.

**Theme on start** can give you a different theme each time Sleekmeeter starts. Choose **A random theme** to pick from all of them, or **A random one of those I tick** and untick the ones you don't want (with fewer than two ticked, it picks from all of them). It never picks the same theme twice in a row, and you can still pick one yourself at any time. **Surprise me**, beside **Show all 21 themes**, switches to a random theme right away, and the Stream Deck **Theme** key has a **Random theme** choice that does the same on each press.

Halo was retired in 0.24 because it was too close to Holo, and Overclock and Outrun because they were too close to Glitch and Neon. If you were using one of them, Sleekmeeter moves you to the closest theme (Holo, Glitch or Neon) and says so once, with a button to choose another theme. Totality took Snowfall’s place in 0.25, and moves you over in the same way. Shortcuts, macros and Stream Deck keys set to a retired theme switch to the one that took its place.

<table>
<tr>
<td align="center" valign="top"><img src="../site/img/themes/graphite.webp" alt="Graphite with flat charcoal cards, tinted icons, soft keys and pill faders" width="260"><br><sub><b>Graphite</b> (default)</sub></td>
<td align="center" valign="top"><img src="../site/img/themes/oled.webp" alt="OLED black with hairline outlines and meters lit in each channel’s colour" width="260"><br><sub><b>OLED black</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/holo.webp" alt="Holo with pearl-black cards, rainbow foil rims and pearl chrome fader caps" width="260"><br><sub><b>Holo</b></sub></td>
</tr>
<tr>
<td align="center" valign="top"><img src="../site/img/themes/abyss.webp" alt="Abyss with dark glass channels lit by bioluminescent rims, plankton meters and glowing lure faders" width="260"><br><sub><b>Abyss</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/totality.webp" alt="Totality with black moon faders ringed by a glowing corona, over a sunset horizon" width="260"><br><sub><b>Totality</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/glass.webp" alt="Glass with clear panes, prism rims and spectrum meters over bright moving light" width="260"><br><sub><b>Glass</b></sub></td>
</tr>
<tr>
<td align="center" valign="top"><img src="../site/img/themes/lacquer.webp" alt="Lacquer with candy-paint channels under a glossy clear coat, chrome keys and chrome fader caps" width="260"><br><sub><b>Lacquer</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/neon.webp" alt="The Neon theme" width="260"><br><sub><b>Neon</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/terminal.webp" alt="The Terminal theme" width="260"><br><sub><b>Terminal</b></sub></td>
</tr>
<tr>
<td align="center" valign="top"><img src="../site/img/themes/glitch.webp" alt="Glitch with scanlined black channels, magenta and cyan colour-split edges, pixel-block meters and block faders" width="260"><br><sub><b>Glitch</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/arcade.webp" alt="The Arcade theme" width="260"><br><sub><b>Arcade</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/ceramic.webp" alt="Ceramic with glossy white porcelain channels, coloured glazes and ceramic pebble fader caps" width="260"><br><sub><b>Ceramic</b></sub></td>
</tr>
<tr>
<td align="center" valign="top"><img src="../site/img/themes/block.webp" alt="The Block theme" width="260"><br><sub><b>Block</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/transit.webp" alt="Transit with line-coloured channels and interchange-marker faders" width="260"><br><sub><b>Transit</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/nordic.webp" alt="Nordic with sage felt channels, linen keys and oak fader knobs" width="260"><br><sub><b>Nordic</b></sub></td>
</tr>
<tr>
<td align="center" valign="top"><img src="../site/img/themes/sakura.webp" alt="Sakura with washi-white cards, an ink cherry branch and blossom-shaped faders" width="260"><br><sub><b>Sakura</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/aero.webp" alt="Aero with glossy glass channels over a bright sky and green hills, gel buttons and orb faders" width="260"><br><sub><b>Aero</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/riso.webp" alt="Riso with blue-ink channel cards, off-register pink, halftone meters and yellow sticker faders" width="260"><br><sub><b>Riso</b></sub></td>
</tr>
<tr>
<td align="center" valign="top"><img src="../site/img/themes/bricks.webp" alt="Bricks with glossy plastic channels in each colour, studs on top and brick faders" width="260"><br><sub><b>Bricks</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/clay.webp" alt="Clay with lumpy hand-pressed clay channels, fingerprints, rolled-clay meters and clay-ball faders" width="260"><br><sub><b>Clay</b></sub></td>
<td align="center" valign="top"><img src="../site/img/themes/bubblegum.webp" alt="The Bubblegum theme" width="260"><br><sub><b>Bubblegum</b></sub></td>
</tr>
</table>

Meters show post-fader levels on the same scale as the fader, so you can see signal and fader position together. Everything stays in sync with Voicemeeter itself, MIDI controllers and other remote apps.

### Make your own theme

**Make your own theme…**, under the themes in **Settings → Appearance & layout → Appearance**, opens the theme studio beside the mixer, which shows every change as you make it. Start from any theme or press **Surprise me**, then pick five colours, a fader, a meter and its colours, a finish, a background pattern, lettering and how round the corners are. Text stays readable whatever you pick: a colour that's too close to what's behind it is moved a little.

Your themes appear with the others, up to 40 of them, and mini mode, the tray panel, the volume overlay and the phone page follow them too. **Save as a file…** makes a small `.sleektheme` file you can give to someone, and **Open a theme file…** adds one.

### What feeds what, and why a channel is silent

Every output shows the icons of the inputs sent to it. Muted ones are dimmed. Point at them for the names, or click them to light those inputs up in the mixer; click anywhere to stop.

When an input can't be heard, it says why: it's **not sent anywhere**, its **fader is all the way down**, the output it goes to is muted or turned down, or **another input is soloed**. The button under the message puts it right. To switch the messages off, untick them in **Settings → Appearance & layout → Mixer layout**.

**Several channels at once:** hold **Ctrl** and click channels to pick them. Moving one of their faders moves them all by the same dB, and mute, solo and the send buttons act on all of them. **More…** in the bar at the top has more. **Esc** lets go of them.

**Copy settings to** in a channel's right-click menu puts its level, sends and sound on another channel. It's one step to undo.

### Signal map

**⋯ → Signal map…** draws your whole setup: apps on the left, inputs in the middle, outputs on the right, with a cable for every connection. Cables light up with the sound going through them. Pull a cable from an app to an input, or from an input to an output, to connect them, and double-click a cable to unplug it. Without a mouse, press **Enter** on one end and then on the other.

### Rearranging channels

Drag the top of any channel (its icon and name area) left or right to move it, so you can put Desktop at the end and Aux before it, or keep the channels you use most together. Inputs and outputs are ordered separately, and mini mode follows the same order. **⋯ → Reset channel order** puts everything back as Voicemeeter has it. Turn on **Settings → Appearance & layout → Channel arrangement → Lock channel arrangement** to prevent accidental reordering; faders and buttons keep working.

Click a channel's name to hide or show the device line under it (for example "CABLE-A Output"). Double-click the name to rename it.

With Voicemeeter's VAIO extension switched on for a hardware input, that input is also a virtual input. Its device line then starts with **VAIO** in the channel's colour, so you can see it without opening Voicemeeter. An input with no device that only works through VAIO shows **VAIO Virtual input**. A hardware output with VAIO switched on shows it after its name, for example **A3 VAIO**.

While a channel's settings panel is open on the right, the mixer leaves room beside it: scroll sideways to reach every channel, the last outputs too, and click another channel's icon to switch the panel to it.

### Mixer views

A view is which channels the mixer shows, and in what order. It changes nothing you hear. Hide and drag channels until the mixer looks right, then click the button beside **Outputs** in the mixer (it shows the current view's name) and choose **Make a view…**. The same button switches views, and **Everything** shows every channel.

Under **⋯ → Mixer views…** you can pick a scene that shows a view when it loads. Automatic rules have **Mixer view while it lasts**, and shortcuts, MIDI and macros have **Show a mixer view**.

### Keeping the window in place, and locking the mixer

If Sleekmeeter lives on a second monitor, two settings stop it from being changed by accident:

- **Keep the window in place** (**⋯ → Keep the window in place**, or **Settings → Appearance & layout → Mixer layout**): the window can't be dragged, resized or maximised. If Windows moves it, for example because a monitor went to sleep or was unplugged, Sleekmeeter puts it back once that monitor is there again.
- **The padlock** at the top locks the mixer: clicks, dragging, the scroll wheel and typing do nothing. **Hold it for a second** to unlock (a short click isn't enough), or press **Enter** on it.

While the mixer is locked, Stream Deck keys, shortcuts, MIDI, the phone page and automatic rules all keep working, and you can still see every level. If one of them opens a window, such as the soundboard, you can use that window. The tray panel and the separate output mix window aren't locked. Both settings are remembered when Sleekmeeter restarts.

### What changes the sound

Small tags under a channel's name show everything that changes how it sounds, so you don't have to open Voicemeeter or the channel's settings to find out:

- **Voicemeeter's own processing on inputs:** **Comp** (compressor), **Gate**, **Limiter** with its level, and **EQ** when a virtual input's bass, mid or treble knobs aren't at 0. On Potato also **Denoiser** (unless it's bypassed) and **Voice modeler**. On Potato, Comp and Gate follow the compressor's and gate's full settings, not just the knobs, and the channel's Sound tab says when those settings differ from what the knob shows.
- **Sleekmeeter's mic clean-up:** **Clean-up**, **Echo removal**, **Level rider** and **VST** (with how many plugins are on).
- **Sleekmeeter's EQ and volume, on inputs and outputs:** the **EQ preset** (for example **Footsteps**), **Steadier** or **Night mode**, and **Limit** with the volume limit's level.

A tag only shows while that setting is on. Hover over a tag for details, and click it to open where it's set: the channel's **Sound** tab, or the input's effects for mic clean-up. When there isn't room for every tag, one tag counts them (**7 effects**), and hovering over it names them. With every device name hidden, the tags move beside the channel's icon (**FX 7**) and the faders get their space. Bus modes and the output **EQ** button already show on the mixer, so they don't get a tag. Don't want the tags? Turn on **Settings → Appearance & layout → Mixer layout → Hide the tags under each channel's name**.

### Equalizer (Banana and Potato)

<img src="screenshots/equalizer.webp" alt="The equalizer: a curve with six numbered bands, their settings as numbers, and presets" width="620">

**⋯ → Equalizer…** shapes sound with Voicemeeter's own six-band parametric EQ: on every output, and on Potato's hardware inputs too. You can also open it from a channel's **Sound** tab, or by right-clicking an output's **EQ** button. The EQ runs inside Voicemeeter, so it keeps working when Sleekmeeter is closed.

- **Change a band:** drag its dot sideways for the frequency and up or down for the gain. Scroll on it for the width (Q), and double-click it to set its gain to 0. With the keyboard, use the arrow keys (hold **Shift** for fine steps), **Page Up / Page Down** for Q and **Space** to turn the band on or off. The table under the curve has the same settings as numbers.
- **Speakers:** changes go to all eight speaker channels of an output unless you pick one. If they already differ, the window says so.
- **A and B:** Voicemeeter keeps two EQs per channel. Switch between them to compare.
- **Trim and delay** (outputs): **Match the trim** turns the output down by as much as the EQ boosts, so nothing gets louder than it came in. Delay is per speaker, for one that's closer to you than the others.
- **Presets:** pick a built-in one, or **Save as a preset…** to keep your own. Shortcuts, MIDI, Twitch chat and Stream Deck keys can load your own presets.
- **Match my voice…** (Potato's hardware inputs) listens to you talk for about 15 seconds, compares your voice with how speech usually sounds and puts on an EQ. Choose **Natural**, **Radio host**, **Warm** or **Clear**, and how much of it you want. The recording stays in memory and is gone when it's done.
- **Import…** takes the parametric EQ text from [AutoEq](https://autoeq.app) or Equalizer APO. Voicemeeter has 6 bands, so a longer EQ is worked into those as closely as possible and the window says how far off it is at most. Voicemeeter's **Q** makes a wider band than the same number elsewhere, so it's converted both ways. **Copy as text** gives you the same format back.
- **Find my headphones…** searches the measured corrections of the [AutoEq](https://github.com/jaakkopasanen/AutoEq) project, puts the one you pick on this output and saves it as a preset. Sleekmeeter contacts GitHub only when you search.
- **EQ that follows your headphones** pairs a playback device with one of your presets. Whenever an output plays on that device, the preset goes on that output, and its earlier EQ comes back when the device is gone.
- **Show the live sound behind the curve** draws what's playing on that channel, when Windows has a way to listen to it.

The curve is calculated by Sleekmeeter and is a close guide, not a measurement of Voicemeeter's filters.

This isn't the same as the **EQ preset** on the **Sound** tab (below), which Sleekmeeter runs itself and which works on every edition. Using both adds them together.

### Voice and effects (Potato)

**⋯ → Voice and effects…** has the settings that Potato keeps behind its own dialogs. Pick an input, then a tab:

- **Voice effect:** changes your voice's pitch and formants, live. Start from **Deep**, **Giant**, **Lighter**, **Tiny** or **Disguise**, and use **Hear yourself…** to check it. **My own voice** turns it off.
- **Compressor**, **Gate** and **Noise:** every setting behind the three knobs. Moving a knob changes the settings under it.
- **Reverb and delay:** how much of an input goes to each effect, and how loud the effects are on each output. An effect is only heard when it's on, an input sends to it and an output has it turned up. Voicemeeter doesn't let other apps change the reverb's and delay's own settings (room size, time and so on).

### Listening EQ, Steadier volume and Volume limit

Each output's and input's **Sound** tab (click its icon) has an **EQ preset**, **Steadier volume** and a **Volume limit**:

- **EQ presets:** **Footsteps** (less rumble, more of the range footsteps and reloads are in), **Bass boost**, **Voice clarity**, **Brighter**, **Warmer** and **Late night** (less bass through the walls).
- **Steadier volume:** **Gentle** evens out big jumps; **Night mode** brings loud explosions down and quiet dialogue up so you can keep the volume low. Both have a safety limiter, and they don't lift silence or hiss.
- **Volume limit:** protects your ears. Nothing on that output goes over the level you pick (**Loud**, **Medium**, **Quiet** or **Very quiet**, from −6 to −24 dB), so a jump scare or a friend shouting into their mic can't blast your headphones. Anything quieter is left alone. It looks 1 ms ahead, so sudden peaks are turned down smoothly without crackle, at the cost of 1 ms of delay. While it's on, the tab says how far it's turning the sound down right now. If that's 10 dB or more, turn the source down instead. The **Volume limit on or off** action (shortcut, MIDI, Sleekmeeter Remote) and the **Volume limit** Stream Deck key switch it, at −12 dB the first time and at your last level after that.

They run inside Voicemeeter's audio with no added delay, on Standard, Banana and Potato, while Sleekmeeter is open. They use Voicemeeter's audio insert, like mic clean-up, so another app holding the output insert stops them on outputs until it closes.

### A different mix on each output (Potato)

Voicemeeter Potato can give every input its own level on each output (its "gain layers"), so your stream can hear less game than your headphones do, the way VB-Audio's Streamer View works. **Mix** in the header shows every input's level on every output at once, like Streamer View, with each output's on/off button under its slider. The button next to its close button pops it out into a window of its own, for example to keep it on a second screen; it reopens where you left it. You can also open an input's settings (click its icon) and use **Level on each output**, or click an output's name in the tabs above the inputs: the input faders then set that output's mix, the inputs take on its color, and **Everything** goes back to normal. Only outputs that get an input have a tab, and if the tabs don't fit they become a list. Moving an input's main fader, muting it, ducking, scenes and Be right back all keep the differences between outputs. Scenes save and restore these per-output levels too (Voicemeeter's own scene file doesn't keep them), and on a Stream Deck the **Output mix** dial, **Faders set** key and **Level step** key (with an output picked) do the same from hardware. Inputs on Banana and Potato also have Voicemeeter's **limiter** under Dynamics in their settings.

On Banana and Standard, **Mix** opens **Your mix and your stream** instead: ways to keep an input or your music off stream, turn the whole stream down, and balance game against chat, which together cover most of what a separate mix is for.

### Balance my mix

**⋯ → Balance my mix…** listens to your inputs for up to a minute while you play, talk and have music on. It then suggests fader levels that keep voices clear: games a little below voices, and music below both. Check what each channel is first (**Voices**, **Game**, **Music**, **Other sound** or **Leave alone**); Sleekmeeter guesses from the names. **Stop now** works after 10 seconds.

Nothing changes until you press **Try these levels**. Then **Keep them** or **Put it back**. Channels that were silent stay as they are.

**Keep it balanced while I play** goes on doing this by itself. It turns a loud game or a quiet friend down or up a little at a time, never further than the limit you choose (3, 6 or 9 dB). Move a fader yourself and that counts as how you like it. While it's on, a **Live balance** button above the inputs shows it's working. A shortcut, MIDI button or chat command can switch it on and off (**Live balance on or off**).

### Mix history, and comparing two mixes

**⋯ → Mix history and compare…**, or a right-click on **Undo**, lists what you changed in this window since it opened, up to 100 steps. Click a line to go back to just after it, or a later one to go forward again.

**Start comparing** keeps the current mix as **A**. Change what you like, then click **Mix B** at the top to switch between the two while you listen. When you've decided, keep the one you prefer.

### In-game mixer

Hold a shortcut and a small mixer shows over your game, with the channels you see in the mixer (up to 10). The last one is the game itself, or whichever app you're using: its own volume in Windows, once it has made sound. Set it up under **Settings → Controls & remote → In-game mixer**; **Add the shortcut** uses **Ctrl+Alt+G**.

While you hold it, the mouse wheel changes the level, left and right click choose the channel and the middle button mutes. The arrow keys work too, and so do a gamepad's D-pad and **A**. Let go and it's gone. While it's showing, the game doesn't get the mouse wheel or clicks. It shows over games in borderless or windowed mode, not in exclusive fullscreen.

After the channels come your scenes, your output profiles and the music that's playing. On a scene or output, the wheel picks another one and it switches when you let go. On music, the wheel skips and the middle button plays or pauses. Turn these cards off with **Scenes, output profiles and music under the channels**.

### Surround sound: every channel, and auto upmix

Virtual inputs and every output carry 8 channels, which the mixer shows as a left/right pair. Open a virtual input's or an output's settings (click its icon) and its **Sound** tab starts with **Channels**: a meter for each one, **L R C LFE SL SR BL BR**, like Voicemeeter's own meters. Sleekmeeter only reads them while that tab is open. A virtual input only gets 5.1 or 7.1 if its Windows playback device (for example **Voicemeeter Input**) is set to 5.1 or 7.1 speakers in Windows' sound settings; set to stereo, Windows mixes everything down to L and R first.

To see every channel without opening anything, go to **Settings → Appearance & layout → Mixer layout** and tick **Show every channel in the meters of virtual inputs and outputs**. Each virtual input's and output's meter in the mixer then shows 8 bars in the same order, L R C LFE SL SR BL BR, and gets a little wider to fit them (the strip itself stays the same width). Hardware inputs only have two channels, so they keep their left/right pair. Mini mode and the tray panel also keep left and right. Sleekmeeter only reads the extra channels while this is on.

On Banana and Potato, an output can also switch its **Bus mode** by itself. In the output's **Sound** tab, under **Bus mode**, tick **Switch automatically**, pick the up mix for stereo (**Up mix 4.1 (no center)** by default, or 2.1 or 6.1) and the virtual input to watch. While that input plays stereo or 2.1, the output uses the up mix, so music fills your speakers. As soon as the center or a surround channel carries sound, as in a 5.1 or 7.1 film, it goes back to **Normal** and plays the channels as they are. It stays on **Normal** until the input stops playing for a few seconds (you pause or the film ends), then returns to the up mix after 8 seconds of stereo alone, so a quiet stretch of a film doesn't flip it back and forth. That includes 4.1 films, which have no center and can go minutes with silent rear speakers. If stereo plays for 10 minutes without a pause, the up mix comes back anyway. If you pick another mode yourself (Composite, TV mix and so on), it's left alone until you pick **Normal** again. One output at a time can switch automatically, and it works while Sleekmeeter is in the tray. The output's strip in the mixer shows its mode under **Mono** and **EQ** whenever it isn't **Normal**, and always while it switches automatically (**Auto: Up mix 4.1**, **Auto: Normal**), so you can see what it's doing with Voicemeeter's window closed. Click it to open the **Sound** tab.

You can do both without opening the mixer. The **Auto upmix on or off** action (shortcut, MIDI, Twitch chat, Sleekmeeter Remote) switches auto upmix for the output you pick, and moves it there if it's on for another output. **Switch an output's bus mode** puts an output in one mode, such as **Up mix 4.1** or **TV mix**, and back to **Normal** with the next press. The **Bus mode** Stream Deck key does either one and shows what the output is playing, and on the Sleekmeeter Remote page each output has a bus mode picker. Scenes save each output's bus mode and auto upmix and put them back, so one scene can set up your speakers for a film and another for music. A partial scene saves them when you tick **Bus modes and auto upmix**.

### Line up speakers (Banana and Potato)

When two outputs play the same thing, such as desk speakers and a TV or a Bluetooth speaker, one is often late and you hear an echo. **⋯ → Line up speakers…** works out by how much. Put your mic where you listen, turn the speakers to a normal level, keep the room quiet and press **Start the test**. Sleekmeeter plays short sweeps from each output in turn, hears them with your mic, and shows the delay each one needs. **Set these delays** puts them on, and **Put the old delays back** undoes that while the window is open.

- It takes about 20 seconds. Your outputs play nothing else meanwhile.
- At least two outputs need a device and must not be muted. The test won't start while OBS says you're live.
- Your mic can't hear headphones, so their delay stays as it is.
- Voicemeeter's delay goes up to 500 ms. You can also set it by hand in **⋯ → Voicemeeter options…**.

### Smooth fades

Use **Undo mixer change** in the toolbar or **Ctrl+Z** to reverse recent mixer fader, mute, and routing edits made in that window, and changes to the sliders in a channel's settings. **Redo** (**Ctrl+Y**) brings an undone change back until you make a new one. A linked fader move or drag counts as one change. Loading a scene is one change too: **Undo** in its message, or **Ctrl+Z**, puts back the mix from before it, also when a rule loaded the scene for you. Undo skips an action if its affected controls have since changed.

In **Settings → Mixing → Linked fader groups**, add a group and choose its channels. Main faders in a group move by the same dB until one reaches its limit. Per-output input mixes are independent. Hold **Alt** when you start dragging or when using the wheel or fader keys to adjust just one member.

Open **Game / Chat** beside the mixer inputs or in Potato's **Mix** window. Choose separate inputs and use **Set up game and chat apps** to assign the Windows apps and verify their playback paths. On Potato, send both inputs to the selected hardware listening output in Normal mode. The slider changes only that output's gain layers and shows the levels Voicemeeter reports. Standard and Banana use the main input faders, which affect all routes. The end stops put the opposite fader at minimum. **Restore centre** keeps independent fader edits and remembers the centre across restarts. On Potato, **Copy main levels to listening output** can recover levels left low by an older build. Save the assignments to use the optional pinned slider and shortcuts in **Controls & remote**.

**Output balance** (**⋯ → Output balance…**, on Voicemeeter Banana and Potato) is the same idea for two outputs, such as headphones on A1 and speakers on A2. Pick a left and a right output, then move the slider: the output you move away from gets quieter, and nothing gets louder. At either end only one output plays. **Restore centre** puts both back to the volume they had. If you, a scene or a rule moves the output that's turned down, its new volume counts and the slider goes back to the centre, so an old volume never comes back. **Pin the slider above the outputs** keeps it in the mixer, and there are shortcuts for it in **Controls & remote** and a dial for the Stream Deck. Voicemeeter Standard has one volume for A1 and A2 together, so it can't be used there.

Use **Listen to a mix** from **Outputs** or the Potato **Mix** window to hear a virtual output live. Pick a separate physical playback device. Monitoring plays at reduced volume, leaves your routes alone and stops when you close the monitor.

To mute an input on some outputs only, right-click its **Mute** (in the mixer or the tray panel) and pick the outputs, for example **Mute on B1** to mute your mic in Discord while your stream still hears you. The Mute button gets a red outline listing those outputs, and unmuting turns back on exactly the ones it turned off. On Potato it fades the input's level on that output first (with the mute fade time), and that level comes back as it was; on Standard and Banana the switch is instant.

To make one of those destinations the normal left-click action, open the input’s **Routing → Mute button destination** and choose Everyone, Audience, Headphones, or Voice chat. For Voice chat, select its virtual output.

Use **Cue in headphones** from the input’s **Sound** tab to hear the input before its fader and effects. Cue uses the Windows endpoint and plays to a physical device without changing the Voicemeeter sends. Select headphones outside your streaming app’s desktop capture. **Listen to a mix** has Personal and Stream buttons. For an isolated comparison, select a separate playback device and use the personal output’s recording mirror if available.

**Settings → Connected apps → OBS Studio → Check audio tracks** reads the current OBS profile and shows which audio sources share the live, VOD and recording tracks. It flags overlapping capture paths for review.

Mute fades out before it mutes, and unmute fades back in, so nothing clicks or jumps. Typed levels, double-click to 0 dB, volume shortcuts and scene changes glide too. Set the mute and scene fade times in **Settings → Mixing → Smooth fades**, or turn fades off there. Dragging a fader is always direct.

A scene fades its levels first and then loads everything else (routing, devices, EQ, and each channel's **Sound** tab: EQ preset, Steadier volume and Volume limit). Scenes saved before 0.6 load straight away the first time; after that they fade as well.

### Talk-over ducking

Turn other audio down while you talk, like a radio DJ. In **Settings → Mixing → Talk-over ducking**, pick the channel that talks (usually your mic), the channels to turn down (music, game, desktop audio) and by how much. Under **Or when these talk** you can add more channels, such as Discord, so the game also turns down when a friend speaks. The **Starts at** slider lights up with your voice; put the knob just under your speaking level. When you stop talking, the channels fade back after the **Back after** time. Turn on **Detect speech before turning audio down** so only speech ducks, not a cough or your keyboard; set **Speech confidence**, and the attack, hold and release times. It needs Voicemeeter running at 48 kHz.

A ducked channel shows **Ducking** on its meter. Its fader stays at your level, so you can still move it while ducked, and moving it anywhere else (Voicemeeter's own window, a MIDI controller) takes it out of ducking. You can also add a shortcut that turns ducking on or off.

### Recorder

On Banana and Potato, **Stream → Recorder** opens Voicemeeter's built-in recorder: record, play, pause, stop, rewind and fast forward, with a running clock. A **Recording** badge shows in the header while you record; click it to get back to the recorder. Choose whether to record inputs or outputs and which ones, the file format and, for WAV, AIFF and BWF, the bit depth (MP3 always records at 16-bit, because Voicemeeter's MP3 encoder distorts at higher bit depths). A meter shows how loud the recording is; if it goes over 0 dB the file will distort, so the recorder warns you to turn down what you're recording (channels you record together are added up). To play a file, click **Open a file…** or drop an audio file on the window, then pick which outputs it plays into and its level. Recordings go to the folder set in Voicemeeter's own recorder menu. A shortcut can start and stop recording from any app.

### Devices that come back

Unplug USB headphones or let Bluetooth disconnect, and Voicemeeter often stays silent on that device after it comes back until you restart its audio engine. Sleekmeeter watches the devices Voicemeeter uses. When one of them comes back, it waits a couple of seconds for Windows to set it up, restarts the engine for you and shows a short message. Turn this off in **Settings → Audio devices**.

If the device is your own mic (**Settings → Microphone → Your mic**), you also get a warning on the overlay when it's unplugged or switches itself off, and a message when it's back. You can switch that off there.

### If Voicemeeter crashes

When Voicemeeter disappears without being closed, Sleekmeeter starts it again and puts your levels and mutes back. In **Settings → System & backup → Startup → If Voicemeeter crashes** you can have it tell you and wait for your click instead, or do nothing. If it keeps crashing, Sleekmeeter stops restarting it and tells you.

### Fix my audio

Plug devices in, especially in a different order, and Windows may start playing sound straight to one of them instead of to Voicemeeter. Apps then skip the mixer and its channels go quiet. Sleekmeeter notices when Windows' sound output isn't one of Voicemeeter's inputs and shows a red **Fix my audio** button in the header and in **Check my setup**. One click switches Windows back to the Voicemeeter input it was using and restarts the audio engine. Turn on **Settings → Audio devices → Keep Windows sound on Voicemeeter** to have this happen by itself. Windows' device for calls is checked and switched too, so apps like Discord also go through the mixer. If you picked [default devices](#windows-sound-devices) for Sleekmeeter to set, both use those instead, and **Fix my audio** puts your mics back too.

### Windows sound devices

Windows has its own default devices, and keeps its own volume and sample rate for every audio device, separate from Voicemeeter's, and Voicemeeter Potato alone adds 16 devices. **⋯ → Windows sound devices…** shows them all in one list and sets them together, instead of one **Properties** window at a time.

**Default devices**, at the top, are the ones Windows uses when an app doesn't pick its own: the default output, the output for calls, the default mic and the mic for calls. The lists start with what Windows uses now. After an update, Sleekmeeter asks once whether you want to check them, and changes nothing until you choose.

- **Set now** makes Windows use the four you picked. Choose **Don't change** for one Sleekmeeter should leave alone.
- **Keep them there** puts them back when Sleekmeeter starts, after sleep, and a few seconds after an update or another app changes one, while Voicemeeter is running. To change one yourself, change it in this window. If something keeps changing one back, Sleekmeeter stops after three tries in five minutes, so turn off other apps that switch devices, such as SoundSwitch.
- If an update gives a device a new identity in Windows, Sleekmeeter finds it again by its name.

**Volumes and sample rates** work on the ticked devices in the list:

- **Set volume** gives every ticked device the same Windows volume, usually 100, and unmutes it.
- **Set sample rate** switches every ticked device, and Voicemeeter itself, to the same rate. The bit depth stays as it is where the device allows it. A device that can't run at that rate is left alone and the list says so. Sound cuts out for a moment, and some apps need a restart to be heard again. Mic clean-up only works at 48 kHz.
- **Keep the volume there** puts a volume back within a few seconds when an app changes it. **Keep the sample rate** puts the rate back after a Voicemeeter or Windows update resets it. **Audio Event History** shows which device changed and when. If something keeps changing a device's rate back, Sleekmeeter stops after three tries in five minutes.

Voicemeeter's own devices are ticked to start with. Your headphones, speakers and mics aren't: tick them if you want them included, but take care, 100 can be very loud. While a volume is kept, keyboard volume keys that change Windows' volume won't work on that device.

### Crackle doctor

Crackles, pops and dropouts in Voicemeeter usually come from a handful of settings. **⋯ → Crackle doctor…** checks them on your PC and explains each one in plain words, with a button where there's a fix:

- **Sample rates:** a device Windows runs at a different rate than Voicemeeter (44.1 kHz against 48 kHz, say), so Voicemeeter has to convert its sound on the fly. **Set sample rates…** opens [Windows sound devices](#windows-sound-devices) with those devices ticked.
- **Audio buffer:** Voicemeeter's buffer set very small. **Use 512 samples** (1024 for MME) sets a safer size (Voicemeeter restarts its audio for a moment).
- **Power plan:** Windows' Power saver plan, which slows the processor down between bursts of work. **Open Power options** takes you there.
- **Bluetooth:** outputs that play over Bluetooth, and a Bluetooth headset that's been dropped to call quality (see below).
- **Mic clean-up and plugins** falling behind.

Nothing changes until you press a button. **Check my setup** shows the crackle doctor's verdict on one line, with a button that opens it.

If the sound is distorted right now, **Capture report and restart** copies your active routes, device formats, buffer settings, and recent events before restarting Voicemeeter. The report stays in Crackle Doctor if the clipboard is unavailable. Manual restarts appear in **Audio Event History**.

In **Compare with healthy audio**, save a baseline while the same apps are playing normally. When the sound changes, compare current audio or capture before restarting. The baseline stays on this PC and can be cleared from the same panel.

### Driver check

Voicemeeter needs its own driver so apps can send sound to it, and VB-Cables add drivers of their own. **⋯ → Driver check…** lists every VB-Audio driver on your PC, the same ones VB-Audio's Devices Checker looks at, in plain words:

- **Version and date** of each driver, as Windows reports them.
- **Working or not:** a driver turned off in Device Manager (with an **Open Device Manager** button), one Windows reports a problem with, or one that's installed but not running until Windows restarts.
- **Its sound devices:** how many playback and recording devices each driver gives Windows. A working driver with none usually means they were turned off in Windows' Sound settings.
- **Out of date:** Voicemeeter's drivers are compared with the ones its installer put in its folder. If Windows runs an older one, run Voicemeeter's installer again and restart Windows. VB-Cables come with their own installers, so only their version is shown; vb-audio.com has the newest.
- **Missing:** no VB-Audio driver at all, or Voicemeeter's own driver missing while a cable is installed.

**Copy report** copies the list as plain English text, ready to paste into a support thread. Sleekmeeter only reads what Windows reports and never installs or changes a driver. **Check my setup** shows the verdict on a **VB-Audio drivers** line, with a button that opens the Driver check.

### Bluetooth headset warning

A Bluetooth headset can't play stereo and use its mic at the same time. As soon as an app opens the headset's mic (Discord, a game's voice chat, a browser tab, even a Voicemeeter input), Windows switches the headset to its hands-free call mode, which sounds mono and muffled. Sleekmeeter notices, and says which app did it on the overlay, in the mixer and in **Audio Event History**. The crackle doctor then explains how to fix it: choose another mic in that app, or switch off the headset's Hands-Free service in Windows' Bluetooth settings. Sleekmeeter only watches; it never closes the app or changes the device. Turn the warning off in **Settings → Audio devices**. Headsets with their own USB dongle look like any USB headset to Windows, so they aren't covered.

**Battery:** a Bluetooth headset that tells Windows how full its battery is shows it beside the output it plays through. Sleekmeeter warns you on the overlay at 20% and again at 10%. Many headsets don't report it, and ones on their own USB dongle can't, so nothing shows for those. The battery stays visible when you hide the line with device names; with all of them hidden, it stands beside the output's icon. Turn the warning off in **Settings → Audio devices**.

**Headphones on a Sennheiser BTD 700:** the dongle doesn't know their battery, but some Sennheiser headphones tell anyone who asks over Bluetooth. Tick **Show the battery of the headphones on my BTD 700 dongle** in **Settings → Audio devices** and this PC's own Bluetooth asks them about every 10 minutes, without pairing. The PC needs Bluetooth switched on with its aerial connected, and the headphones in the same room. Some models only answer just after you switch them on, so the level can be up to an hour old. With several Sennheiser headphones nearby, it reads the nearest pair.

### Sennheiser BTD 700: Gaming mode by itself

The Sennheiser BTD 700 is a USB dongle that plays to Bluetooth headphones. Its **Gaming** mode has less delay, but normally you have to pick it in Sennheiser Dongle Control again after your headphones connect. Turn on **Settings → Audio devices → Switch a Sennheiser BTD 700 dongle to Gaming mode** and Sleekmeeter does it for you, about a second after they connect. It's off until you turn it on.

- **While the headphones are off,** the dongle waits in Standard mode. If they connect while it's in Gaming, it only gets the basic SBC codec and refuses Gaming until they reconnect.
- **If that happened anyway,** for example because the headphones connected before Sleekmeeter started, Sleekmeeter reconnects them once, which cuts the sound for a few seconds.
- **A mode you pick yourself** in Sennheiser's app stays until the headphones disconnect. The two can be open at the same time.

Gaming over BT Classic needs headphones with aptX Adaptive. Sleekmeeter only uses the commands Sennheiser's app sends for these buttons and never touches the dongle's firmware. Sleekmeeter isn't made or endorsed by Sennheiser.

### Privacy and the user count

Sleekmeeter asks once whether you'd like to be counted as a user. If you say yes, it sends sleekmeeter.app one small message a day: a random ID made on your PC, the Sleekmeeter version and your Voicemeeter edition (Standard, Banana or Potato). That's all: no names, devices, settings, audio or anything about your PC. The server keeps one line per ID per day, doesn't store IP addresses, and deletes lines after 400 days. Turn it on or off any time in **Settings → System & backup → Privacy**; turning it off deletes the ID. The totals are public at [sleekmeeter.app/api/stats](https://sleekmeeter.app/api/stats), and the server code is in [`server/usage`](../server/usage).

### Output profiles

Open **Outputs → Device fallback chains** to rank WDM, KS, or MME playback devices for a hardware output. The chain switches to its first available device and returns to higher-priority devices after they settle. Choosing a device outside the list suspends the chain for that output.

**Outputs → Current devices** shows what each hardware bus uses and the reason for its fallback selection. **Fallbacks…** opens the policy for that bus.

Copy a policy to give another output its own list, or link it to share future changes. Unlinking keeps a copy. The editor shows the preferred available device and why the output is using it or waiting to switch.

Switching between headphones and speakers usually means picking the device on each output by hand. In **Outputs** (header), name the devices your outputs are using now, like *Headphones* or *Speakers*, and click a setup to switch to it. Only the output devices change; levels, routing and the rest stay as they are. Turn on **Auto** for a setup and Sleekmeeter switches to it when one of its devices connects, then restarts the audio engine so the device is picked up. Unplug that device again and Sleekmeeter goes back to the setup you had before, unless you changed outputs in the meantime. Shortcuts can switch to a chosen setup or step to the next one. **Rename** changes a setup's name in your shortcuts, rules, macros and Stream Deck keys too.

![The Outputs window: saved device setups like Speakers and Headphones, with Auto switching](screenshots/outputs.png)

### Push to talk and push to mute

In **Settings → Controls & remote → Shortcuts**, set an action to **Push to talk (hold)** or **Push to mute (hold)**. These act only while you hold the keys. With push to talk, the mic starts out muted, opens when you press the keys and closes shortly after you let go; **Mic stays open** sets that delay so the end of a word isn't cut off. Push to mute does the opposite, and a channel you had already muted stays muted. If you remove a push-to-talk shortcut, unmute the mic yourself once.

### App volumes

**New apps:** the first time an app makes sound, a card asks which channel it should play through, with the likeliest one first. **Leave it where it is** changes nothing, and Sleekmeeter doesn't ask about that app again. Untick it in **Settings → Appearance & layout → Mixer layout** to never be asked.

**Apps → Volumes** lists programs with Windows audio sessions. A green dot means the app is playing right now. Double-click a slider to put it back to 100%. An app that names its own sound is listed by that name. Apps built on WebView2 that don't, share the row **Msedgewebview2**. Volume and mute are separate for each named app, but Windows keeps one output device for all WebView2 apps, so sending one to another device can move the others too. When you put two of them on different channels, Sleekmeeter says so and offers to move them together. If you had set up **Msedgewebview2** in an earlier version, Sleekmeeter offers to move that to the first app it recognizes.

**Background** next to an app says what it does while you use another window, for example a game you Alt+Tab out of. **Muted** silences it, and 10% to 50% turns it down to that volume, so you still hear a queue or a lobby. It goes back to its own volume when you return. An app you muted yourself stays muted, and if you unmute an app or change its volume while it's in the background, that stays too. Sleekmeeter's own windows don't count as another window. Everything is put back when you quit Sleekmeeter.

**From a shortcut, macro, MIDI button or chat command:** the **App volume** actions turn one app up or down, set its volume or mute it. Pick **The app in front** to control whichever app you're using, so one pair of keys works in every game. The app has to have made sound already. A MIDI knob or fader can move an app's volume with **App volume: move with a knob or fader**, and a button's light shows whether the app is muted. On a Stream Deck, the **App volume** dial can control the app in front too.

**Keep apps at a similar loudness** turns loud apps down so they match the others. Set how loud they should be, and press **Level** next to an app to leave it out. The volume you set stays the most an app gets, and it comes back when you switch this off or quit Sleekmeeter. Windows can't make a quiet app louder than 100%, so if a quiet one still stands out, lower the loudness.

**In your Discord call** lists the people you're talking to, with a volume and mute for each, up to 200%. It's the same setting as Discord's own user volume, so only you hear the difference. It needs Discord linked in **Settings → Connected apps**.

**Send an app to another output.** The box on the right of each app changes its Windows playback device. Sleekmeeter checks where the app is playing and offers **Undo**. If Windows still plays it on another device, choose **Retry now** in the message or under **Saved assignments** to reopen the stream. Retrying can briefly interrupt other apps that use the Windows default output.

### Apps tray: drag an app onto a channel

Select **Apps → Volumes → Show apps tray** to open the tray along the bottom. Drag an app chip onto a channel to play that app through its fader, or click the chip and pick the channel. Each chip says where its app plays: the channel you gave it, or **Default →** and the channel Windows' default output leads to. Apps you gave a channel that aren't running wait behind **Saved**, where you can move them too. Hover over an input to see its apps. The channel’s **Apps** tab also lists its assignments. Use **×** in the popover, **Remove** in the drawer, drag the chip back to the tray, or pick **Windows default** in the chip's menu to restore the Windows default. **Volumes…** on the tray reopens the Apps workspace. Apps show their own icon here and in the **Apps** window. Sleekmeeter keeps an app's icon (in the `icons` folder next to your settings) once it has seen it running, and many installed programs, like VLC, have theirs before they run. A Store app such as Photos shows a coloured letter until it has run once.

Which channels accept apps: Voicemeeter's own virtual inputs (VAIO, AUX and, on Potato, VAIO3), and any hardware input that listens to a virtual cable such as VB-Cable. For a cable channel Sleekmeeter sends the app to the other end of that cable (CABLE-A Input for a channel listening to CABLE-A Output). You hear it the usual way: with the channel's A1 (or A2…) button on. Channels with a real microphone or other hardware, and outputs, can't take apps.

In **Apps → Audio Flow → Audio route inspector**, choose an app to compare its saved route with its live Windows playback device, Voicemeeter input, and enabled outputs. The trace shows the exact endpoint name, so you can distinguish **CABLE-A Input** from **CABLE-A In 16ch**, even when both feed the same mixer input. It also flags mute, minimum levels, missing devices, and inputs without enabled routes.

**Audio Flow** shows those paths together. Select an app, input, or output to highlight its connections. Dotted lines mark estimated or interrupted routes. **Apps → Saved assignments** accepts an executable name or a browsed `.exe`. The assignment takes effect when the app opens a Windows audio session. When several apps are assigned to playback devices this PC no longer has, for example after reinstalling a virtual cable, **Remove old entries** clears them all at once, with **Undo**.

Open **Guided audio test** there to play distinct tones through your game and chat inputs, or send a tone through an input and hear the recording from your stream bus. Choose a physical playback device for stream and mic playback. The mic comparison captures the same four-second take before and after an active Sleekmeeter chain, matches the playback levels, and keeps the take in memory while the test is open.

In **Scenes**, choose a saved scene to preview differences in levels, mutes, routing, and mic-chain controls before pressing **Apply scene**. Older scenes may only have level data. Save them again to capture routing for future previews.

Some programs only move when their sound restarts, so pause and play once if one doesn't switch straight away. Windows has no public setting for this, so Sleekmeeter uses the same call Windows' own "App volume and device preferences" page uses, run in a separate helper so a problem can't crash Sleekmeeter.

### Stream mode: Be right back

**Stream → Be right back** fades the channels you pick, such as muting your mic and turning down your game. Use **Back live** or click **BRB** in the header to restore the mix, also if Sleekmeeter restarted while you were away. Configure it in **Settings → Streaming → Stream mode: Be right back**. A shortcut or an OBS scene can toggle it too.

### OBS Studio

In **Settings → Connected apps → OBS Studio**, connect Sleekmeeter to OBS (in OBS turn on **Tools → WebSocket Server Settings → Enable WebSocket server**; add the password there if you set one). Then you can pick what happens when OBS switches to a scene, like loading a Voicemeeter scene, or starting or ending Be right back when you switch to your BRB scene. You can also choose what happens when you go live and when the stream ends, and a red **LIVE** tag shows in the header while OBS is streaming. Twitch streams are covered because OBS tells Sleekmeeter when it goes live. If the link to OBS drops during a stream, Sleekmeeter waits a minute for it to come back before it treats the stream as ended. This needs OBS Studio 28 or newer.

<img src="screenshots/obs-controls.webp" alt="OBS controls: go live, start recording and switch between scenes" width="460">

**Stream → OBS controls…** switches scenes, starts and ends your stream and recording, and saves OBS's replay buffer. Shortcuts, MIDI buttons, macros, the Stream Deck and the phone page can do the same. Twitch chat can switch scenes and save the replay, but has no action to start or end your stream or OBS's recording. Sleekmeeter changes nothing in OBS unless you ask it to or set up something that does.

### Going live

**Settings → Streaming → Going live** has the things that catch stream mistakes before chat does. They all use the output your stream gets (**Stream gets**: B2 unless you change it). The **"You're muted"** warning is in **Settings → Microphone → Talking while muted**, since it helps in calls too.

- **"You're muted":** talk into a muted mic and the overlay says so, even with Sleekmeeter in the tray, and the mic's strip flashes red. It stays quiet while Be right back is on and while a push-to-talk key is up (tick the box to be told then too). It's off until you turn it on. If it pops up when you're not talking, raise **Louder than**.
- **Go-live check:** open it from **Stream** to check your mic, stream output, OBS link, Windows audio routing, Twitch chat, and Instant replay. The OBS link can also run it automatically when you start streaming.
- **Silent stream warning:** a warning on the overlay when the stream output has had no sound for 5 to 60 seconds, and if you like when it clips. By default only while OBS says you're live.
- **Stream loudness:** a badge next to the Live tag shows how loud your stream is in LUFS, the way YouTube and Twitch measure it. Choose a target under **Aim for** (−14 LUFS for most streaming). Click the badge for the last 3 seconds, the whole stream, the peak and how your voice sits against the game, with a button that turns the stream output up or down to reach your target.
- **After-stream report:** when your stream ends, a message says how it sounded and opens a report: how long it was, its loudness against your target, clipping, silence, how long you talked while muted and how far your voice was above the rest, with up to three things to change. **Stream → After-stream reports…** has the last 10. It needs the OBS link, and streams shorter than a minute are left out. Only these totals are kept, on your PC. Turn it off under **After-stream report**.
- **Music off stream:** keeps your music out of the stream (and your VODs) while you still hear it. Play your music app into one channel (drag it there under **Apps**), choose that channel, and choose when: while you're live, while OBS records, either, or only when you press its key. Sleekmeeter switches that channel's button for the stream output off (with a fade on Potato) and back on afterwards. **Stream → Music off stream**, a shortcut, a Twitch command, a Stream Deck key or Sleekmeeter Remote switches it by hand until OBS next starts or stops. Turning the button back on yourself also ends it.

### Show runner

**Stream → Show runner…** is a list of cues for a stream: an intro, the game, a break, the end. Each cue has a name, a note to yourself, a length if you like, and steps such as loading a scene, playing a sound, switching OBS or muting your mic. **Start with an example** fills in a list to change.

One button takes you to the next cue. While a show is on, a bar above the inputs has that button and the time left. The time turns red when a cue runs over, or tick **Then go on by itself** and the next one starts when the time is up. The phone page's **Scenes** tab and the **Show runner** key on the Stream Deck have the button too, and the action **Show: go to a cue** works from shortcuts, MIDI buttons and chat commands.

### Instant replay

Turn on **Settings → Streaming → Instant replay** and Sleekmeeter keeps the last 15 to 120 seconds of your stream output in memory. Choose **Stream → Save a replay** (or use a shortcut, a Twitch command such as `!clip`, a Stream Deck key or Sleekmeeter Remote) and they're saved as a WAV file in **Music\Sleekmeeter replays**, for clipping a funny moment without OBS's replay buffer. Nothing is written to disk until you save, and nothing leaves your PC. It listens to the stream output through Windows (**Voicemeeter Out B2**); pick another of Voicemeeter's outputs under **Of**.

**Listen back first:** right-click **Save a replay**, or choose **Listen back and trim…** in the message after saving. Drag the ends of the waveform to the part you want, press **Listen**, give it a name and save. **Take the last seconds again** starts over with what just played.

**Make a sound button** in the same window turns the part you kept into a button on the soundboard.

### Mic level

**Settings → Microphone → Mic Chain & levels → Check my mic level** listens while you talk for 8 seconds and tells you whether your mic is too quiet, about right or too loud, and can set the fader for you. It aims to keep your voice peaking around −10 dB with room for a laugh or a jump scare. You can also turn on a warning when a channel goes over 0 dB, where audio distorts.

**Guided tune-up** is inside **⋯ → Mic Chain**, also accessible from **Settings → Microphone → Mic Chain & levels**. It measures room tone, normal speech and a loud phrase using meter readings. Choose which suggestions to apply, or preview them for eight seconds. Preview changes are heard on the input’s existing routes, including stream sends. Sleekmeeter restores the previous values unless you keep the preview.

### Mic clean-up

**Settings → Microphone → Clean-up and plugins** has two **Noise removal engine** choices. **CPU · RNNoise** works on any PC, uses very little, and is the better pick while you play. **NVIDIA** is stronger and can also remove room echo, but runs on the graphics card, so it takes some GPU from your games.

**Automatic mic level riding**, in the same place, keeps your speaking level steady as you lean in or away. It only moves while you talk, stays within limits you set, and works before your plugins, without moving the fader.

**Hum and harsh S sounds** has two small fixes that run on the CPU and add no delay. **Take out mains hum** removes the low buzz from power cables: pick **50 Hz** or **60 Hz** to match your country's power. **Soften harsh S sounds** turns down only the hiss of an S when it's too loud. Around 5 to 6 kHz suits most voices.

#### NVIDIA

With an NVIDIA RTX graphics card, **Settings → Microphone → Clean-up and plugins** removes background noise (keyboard, fans, the dog), room echo, or both from your mic using NVIDIA's AI on the graphics card. It's much stronger than Voicemeeter's own denoiser. Pick the mic (one of Voicemeeter's hardware inputs) and how strong it should be; Settings shows whether it's running and how much delay it adds (about 25 ms).

If a game uses nearly all of the graphics card, NVIDIA's clean-up can fall behind and your voice can sound robotic or choppy. Sleekmeeter warns you when that happens. The volume overlay says so over your game, the mic's channel shows a warning badge, a message pops up in Sleekmeeter, and the mic's status in Settings explains what to do. If the graphics card just stays at 95% use or more, the mic's status in Settings warns ahead, without the badge. **Check my setup** says if it fell behind in the last 24 hours. Cap the game's frame rate or lower its graphics settings, or switch the noise removal engine to **CPU · RNNoise**.

By default, noise removal also moves to **CPU · RNNoise** by itself while NVIDIA's clean-up is falling behind. It goes back once the graphics card has been under 85% use for 30 seconds. If frames are still late after that, speaker echo removal moves to the CPU too, and room echo removal, which has no CPU version, pauses until the graphics card has room. A mic with only echo removal eases off straight away. Your saved choice under **Noise removal engine** doesn't change; a note under it says what's running right now. Switch this off with the option under **Noise removal engine**. **Performance** shows the graphics card's use and how many of the mic's frames came back late, and the **Go-live check** warns when the graphics card is full or the clean-up fell behind recently, with a button to switch to the CPU.

For a game you know is heavy, add a **Scenes → Switch automatically** rule for it and choose **Mic clean-up: keep it off the GPU**: while that game runs, everything moves to the CPU from the start, and goes back to NVIDIA when it closes. A shortcut, MIDI, Sleekmeeter Remote or the **Noise removal engine** Stream Deck key can also swap the engine between NVIDIA and the CPU at any time.

It runs inside Voicemeeter, before the fader, gate and compressor, so every output gets the clean voice. Sleekmeeter does the work, so it only runs while Sleekmeeter is open; if Sleekmeeter closes, your mic carries on without it. It needs:

- NVIDIA's free **Audio Effects SDK** runtime for your card, from NVIDIA's Maxine developer site. Sleekmeeter doesn't include or download it, and only loads it while mic clean-up is on (it uses some memory on the graphics card).
- Voicemeeter running at 48 kHz (**Menu → System Settings → Preferred Main SampleRate**).
- No other app using Voicemeeter's audio insert at the same time.

**Speakers instead of headphones?** Tick **Remove my speakers from this mic** and pick the output your speakers are on (A1 unless you change it). Echo removal hears what the speakers play and takes it out of the mic, so your game and friends don't echo back to your stream or Discord. It can run with or without the noise removal. Under **Echo removal engine**, choose **NVIDIA RTX** or **CPU · WebRTC**, which works on any PC with no graphics card needed. **Check my setup** says where it runs, or warns if it's set up but not running.

**More than one mic:** **+ Add a mic** gives another of Voicemeeter's hardware inputs its own clean-up and plugins, for example a guest mic. Each mic has its own tab; a green dot means it's running.

**Your friends' voices too:** **+ Chat or app input** cleans up a virtual input, such as the one Discord plays into, so you don't hear your friends' keyboards and fans. Choose **Voices** for voice chat (left and right are cleaned as one voice) or **Stereo** for music and games, where you can use VST3 plugins. Up to five mics, inputs and outputs can have clean-up or plugins at once.

**Hear the difference:** **Listen to this mic** sends the mic to A1 (usually your headphones) while you set it up, and switches A1 back off when you stop. Hold **Hold to hear it without** to hear the mic raw, with the same delay, and let go to hear the clean-up again. **How do I sound?** records four seconds of you talking, then plays the same take without clean-up and with it, at the same loudness, on the headphones or speakers you pick. The recording stays in memory and is never saved. It needs mic clean-up running on that mic, because the take with clean-up comes from it. If Voicemeeter keeps those headphones to itself (an A output in WDM or KS mode), pick other headphones or speakers, or set that output to MME in Voicemeeter.

**Switch it from anywhere:** a shortcut, the **Mic clean-up** Stream Deck key, Sleekmeeter Remote or a Twitch command (**Mic clean-up on or off**) switches one mic's clean-up and plugins off and back on, or every mic at once. Scenes remember which mics have it on and how strong NVIDIA's clean-up is, so a podcast scene can use a lighter touch than a loud game.

### VST3 plugins on your mic

**On an output:** **+ An output** in **Settings → Microphone → Clean-up and plugins** (or **Add VST3 plugins to this output…** in an output's **Sound** tab) runs your own VST3 plugins on that output, for example a spatial audio or headphone EQ plugin on A1. Outputs are always stereo, and plugins there add a little delay, so leave the outputs your stream or recording uses alone unless you want the effect there too.


For a capture card or another stereo hardware source, add its input in **Settings → Microphone → Clean-up and plugins**, choose **Stereo hardware input**, then add a VST3 effect with stereo input and output. This mode keeps left and right separate. NVIDIA mic processing is available in the mono microphone mode.

If the helper crashes during a tracked plugin load or audio call, Sleekmeeter bypasses the plugin involved and restarts the remaining chain. Quarantine is saved across restarts. Use the recovery panel in **Settings → Microphone → Clean-up and plugins** to bypass a plugin manually or retry a bypassed plugin.

In **Portable chain preset**, export the selected mic's NVIDIA effect settings, ordered VST3 list and plugin state as JSON. On the destination PC, select the mic and preview the import. Sleekmeeter matches VST3 effects by identity against local installations, flags missing or quarantined plugins, and shows whether the NVIDIA runtime is installed before you apply the chain.

**Settings → Microphone → Clean-up and plugins** can also run your own VST3 effects on the mic, like an EQ, a de-esser, a compressor or a limiter, with no separate plugin host and no ASIO insert setup. **Add a plugin…** lists the effects installed in the usual VST3 folders (`C:\Program Files\Common Files\VST3`, and `%LOCALAPPDATA%\Programs\Common\VST3` for plugins installed just for you). If you keep plugins somewhere else, add that folder under **Plugin folders → Add a folder…** and Add a plugin… searches it too, including the folders inside it. **Browse for a .vst3 file…** picks a single plugin from anywhere. Only VST3 plugins (`.vst3`) work, not older VST2 ones (`.dll`).

- Opening **Add a plugin…** starts a fresh search. Choose **Rescan plugins** under **Plugin folders** to repeat it while the list is open. There is no periodic background scan. The log lists the folders searched and the number of plugins found.
- Plugins run top to bottom, after NVIDIA's clean-up if that's on. Use the arrows to reorder them, the tick to switch one off, and **Edit** to open its own window.
- Each plugin's settings are saved as you change them and come back after a restart.
- **Presets:** a plugin's **Presets** menu saves its current settings under a name, and loads them again, on any mic that has the same plugin.
- They get your mic in mono (or the same signal on both sides, for stereo-only plugins), and work at whatever rate Voicemeeter runs.
- Like the NVIDIA clean-up, they run inside Voicemeeter before its fader, and only while Sleekmeeter is open.
- **Crash-safe:** plugins run in a separate helper (a second `sleekmeeter.exe`), so a plugin that crashes doesn't take Sleekmeeter or your mic with it. Your mic carries on without plugins, Settings says what happened, and the plugins start again. After three crashes in two minutes they stay off for a while, so you can switch off or remove the one that crashes. A plugin that stops answering is skipped rather than allowed to hold up your mic.
- VST3 only: older VST2 plugins (`.dll` files) aren't supported.

### Per-game profiles

**Scenes → Switch automatically** rules can do more than load a scene. Under each rule, pick an **output profile** and a **theme** to use while the app runs: for example, when `valorant.exe` starts, load *Gaming*, switch to *Headphones* and use the Neon theme. When the last app with a rule closes, your scene, outputs and theme go back.

### Backup, layout and the setup check

**Voicemeeter backups:** once a day, and before loading a scene, running the setup assistant or restoring a backup, Sleekmeeter saves a copy of Voicemeeter's whole setup (the last 14 daily copies and 10 others are kept). **Settings → System & backup → Backups** lists them; **Restore** puts one back after saving your current setup, so you can undo it.

**Settings → System & backup → Backups** saves your settings, scenes and soundboard sounds to one file and restores them (restoring replaces scenes with the same name and keeps the others; passwords and sign-ins are never in the file, and the ones this PC already has are kept), and **Reset the layout** brings the window back to its default size and unhides every channel. **Export complete setup…** goes further: one file with settings, scenes, plugin state and presets, Voicemeeter's current setup and soundboard clips (up to 16 MB each). **Import complete setup…** shows what's compatible and lets you map devices before anything changes, and keeps a backup to go back to. Passwords, sign-ins and the Windows devices Sleekmeeter keeps stay as they are on this PC. **Settings → System & backup → About → Check my setup** (also on the "Voicemeeter isn't running" screen) checks the things that usually go wrong: Voicemeeter and its remote library (it shows your Voicemeeter edition and version, and says when that version is newer than the one Sleekmeeter was tested with), audio devices Windows doesn't list, shortcuts that couldn't be registered, the OBS link, and whether settings can be saved.

### Soundboard

Open **Stream → Soundboard** to play short clips into your stream: an airhorn, a sad trombone, a bit of music. **Add sounds…** takes one or several wav, mp3, ogg or flac files (hold Ctrl or Shift to pick more than one) and turns each into a button, and **Add a folder…** adds every sound inside a folder and its subfolders in one go. Sounds are copied into a `sounds` folder next to Sleekmeeter's settings, so you can move or delete the originals afterwards. Sounds you already added are skipped. Sounds play to the output device you pick under **Play to**. Choose one of Voicemeeter's virtual inputs (like *Voicemeeter Aux Input*) and each sound shows up in the mixer as a channel of its own, so you decide where it goes (stream, headphones or both) and turn it up or down with its fader. **Automatic** picks a Voicemeeter virtual input for you when there is one. **Edit** renames or removes sounds.

![The soundboard: a button for each sound, a device to play to and a volume](screenshots/soundboard.png)

In **Edit** mode every sound also gets a **Group** box and a **Key** button. Type a group name (Memes, Alerts, Music) and a tab bar appears above the buttons so a big board stays easy to scan, and press **Key** to give that one sound its own shortcut that works from any app. **Random pack…** turns a whole folder into a single button (marked with a dice) that plays a different sound from the folder each press and never repeats the one before: handy for ten different cheers or fail sounds.

**Sound…**, also in **Edit** mode, sets that sound's volume, trims it on its waveform, fades it in and out, loops it until you stop it, and decides what pressing it again does: play again on top, start over or stop. A sound that's playing lights up. Trimming doesn't change the file.

**Match loudness** measures every sound and plays quiet and loud ones equally loud, without letting any of them clip. Each sound's own volume still counts on top.

Sounds can also be played from a **shortcut** or a **Twitch chat command** (the action *Play a sound*), and **Stop one sound** stops just that one.

**Record…** makes a new sound from your mic, or from one of Voicemeeter's outputs, up to a minute long. Trim it and give it a name afterwards. **From a replay…** does the same with what was just heard on your stream.

**Give it a look…**, in a sound's **Sound…** window, sets the button's colour and puts an emoji, a few letters or a picture on it. You can paste a picture with **Ctrl+V**. The phone page shows the same looks.

### Music controls and the sleep timer

**Music: play or pause**, **play**, **pause**, **next track** and **previous track** are actions for shortcuts, macros, MIDI and Sleekmeeter Remote, and most of them for chat commands. They control whatever Windows shows as playing, such as Spotify or a browser. For a break, make a macro with **Be right back** and **Music: pause**.

**⋯ → Sleep timer…** fades your sound out after 1 to 600 minutes, mutes it and pauses the music. Pick one output or all of them, and how long the fade takes. Your levels stay as they are, so the next day you only unmute. **Sleep timer on or off** is an action too, and your phone can start and stop it.

### Mic coach

**⋯ → Mic coach…** listens to your mic while you talk normally for half a minute, the way you do on stream or in a call, and tells you what would make it sound better:

- **P's and B's pop:** aim the mic slightly past your mouth or use a pop filter; **Use the Fewer pops EQ** takes out the rumble they leave.
- **S sounds are harsh:** turn the mic a little off-axis; **Use the Softer S EQ** tames them.
- **Your voice is boomy:** you're very close to the mic; back off a little.
- **You're quiet, or far from the mic:** move closer, then **Open Mic tune-up** to set the fader.
- **The room is loud next to your voice:** get closer, or **Open mic clean-up**.
- **Your mic is too hot:** turn the gain down on the mic or interface, before it distorts.

It hears the mic as it arrives in Voicemeeter, before the fader and any clean-up, and nothing is recorded. The EQ presets it uses (**Mic: fewer pops**, **Mic: softer S**, and both together) are also in each input's **Sound** tab. Like the other EQ presets, they only run while Sleekmeeter is open.

### Mic chain, Setup guide and hear-yourself test

The **⋯** menu in the header has three helpers for a good stream voice:

- **Mic chain…** has sliders for the noise gate, compressor and denoiser on your microphone, with one-click presets (**Streamer voice**, **Gentle**, **Noisy room**, **All off**) and a live meter so you can watch the effect. Only the controls your Voicemeeter edition has are shown, and Potato also gets threshold and ratio sliders. Compressor threshold runs from −40 to −3 dB; gate threshold runs from −60 to −10 dB.
- **Setup guide…** gets your sound working in about a minute. Pick your headphones or speakers and your mic, then choose **Just gaming + chat** (you hear everything, friends hear only your mic) or **Streamer + Discord** (the same, plus a second mix for OBS with your mic, game, Discord and music). The last step lists everything that will change; nothing changes until you press **Apply**, and your Voicemeeter setup is backed up first. It then tells you what to pick in Discord and OBS. It opens by itself on a fresh install.
- **Hear yourself…** records 5 seconds of your stream mix (one of Voicemeeter's virtual outputs, B2 by default) and plays it back on your headphones, so you hear exactly what your viewers hear.

### Recorder and Voicemeeter options

**Stream → Recorder** has transport buttons, which channels to record, the file format and bit depth, **Channels** (mono up to 7.1), **Sample rate**, **MP3 quality**, and **One file per channel** for multitrack. Under **Play a file** you can repeat the file, start it as soon as it loads, and **Jump to** a time like `1:30`.

**⋯ → Voicemeeter options…** shows the settings from Voicemeeter's System Settings window: sample rate, buffer sizes, exclusive and swift modes, monitor-on-select and the delay for each output. Changing the sample rate or a buffer restarts Voicemeeter's audio engine, so sound cuts out for a moment.

On Banana and Potato it also has **Limiters** (Voicemeeter's yellow or green limiter for each channel) and **ASIO patching and inserts…**: which ASIO channels your inputs take, spare ASIO channels for A2 to A5, what the Composite bus mode plays, and the virtual insert for sending channels through another app. Most setups never need these.

### OBS overlay

Under **Settings → Controls & remote → Sleekmeeter Remote** there is a second address for OBS. Add a **Browser** source in OBS, paste the address and you get a see-through overlay with a red **MUTED** or amber **BRB** badge, a meter for your mic and the name of the sound that just played. It works while Sleekmeeter is in the tray. If your mic isn't the first channel, add `&mic=1` (second channel), `&mic=2` and so on to the address, and use `&show=badge,meter` to pick which parts appear. It uses the same secret key as Sleekmeeter Remote, so keep the address private.

**Show the song that's playing on the overlay** adds the title and artist from Spotify and other apps that tell Windows what they play. Browsers are left out unless you also tick **Also what a web browser plays**, because then your viewers see the titles of videos you watch too.

**Design the overlay…**, beside the address, lets you arrange it yourself. Drag the parts where you want them on a preview and set the size of each: the muted and BRB badge, the mic meter, who's talking in Discord, the song with its album art, the last sound, channel levels and a clock. Its colours can match the mixer or be any theme. Changes show in OBS right away. Make the Browser source as big as your canvas, for example 1920 × 1080. Who's talking needs Discord connected in **Settings → Connected apps**.

### Chat commands and stream events

Let chat, or just your mods, run things while you stream. In **Settings → Connected apps → Chat commands and stream events**, enter your channel name and add commands such as `!brb` (Be right back), `!scene` (load a scene) or `!sound` (play a sound). Leave the last box empty and the command uses what's typed after it, so `!sound airhorn` plays *airhorn* and `!scene Gaming` loads *Gaming*. Other actions include muting a channel, changing one app's volume, switching output profiles, ducking and recording.

Sleekmeeter joins your chat as a silent, anonymous viewer: **no sign-in, nothing is ever posted**, and it only reacts to the exact commands you add. Choose who may use them: only you, you and your mods (the default), or everyone. A wait time stops a command from being spammed.

**Channel point rewards** can play a sound or run any other action too. Press **Add a reward…**, then redeem the reward once in your chat, and Sleekmeeter adds it to the list. Twitch only shows a redemption in chat when the reward asks the viewer to type something, so tick **Require viewer to enter text** for it on Twitch. What the viewer types can pick the sound. Anyone who redeems a reward can run it, with the same wait time as commands.

**Stream events** run an action when someone subscribes, gifts subs, raids you, cheers bits or sends a Super Chat. Give the same event twice with different numbers to celebrate bigger ones: only the biggest one reached runs.

**YouTube chat** works too, for commands and events, but YouTube asks for a free API key of your own:
1. Open **YouTube Data API v3** in Google Cloud (the link in Settings goes there), and turn it on for a project.
2. Under **Credentials**, create an **API key**.
3. Paste the key in Settings with your channel's name, such as `@yourname`.

The key stays on this PC and is left out of backups. Sleekmeeter reads the chat every 8 seconds, which is about four hours of streaming a day on the free key. Only public streams work, and Sleekmeeter contacts YouTube only while this is on.

### Sleekmeeter Remote

<img src="screenshots/phone.webp" alt="The phone page's Mixer tab, with a fader, meter, mute and outputs for each input" width="280">

**Sleekmeeter Remote** connects Sleekmeeter to other things on your own network: a phone or tablet and the Stream Deck plugin control it, and the OBS overlay shows its status. Turn it on under **Settings → Controls & remote → Sleekmeeter Remote**, and choose **Who can connect**: phones and tablets on this network, this PC only, or the network but only this PC while Windows calls the network Public. Connections from outside your own network are always refused.

**On a phone or tablet:** scan the QR code with the camera of a device on the same Wi-Fi, or open the address it shows. To keep it as an app, choose **Add to Home Screen** in the browser's share or menu button. **Be right back** is always at the top, and the rest is in tabs: **Mixer** (faders, meters, mute, solo and where each input goes), **Scenes** (also macros, sounds and output profiles), **Apps** (each app's volume), **EQ** (on or off, A or B, and your presets) and **Stream** (the go-live check, OBS, **Music off stream**, **Save replay** and more, once they're set up). Ending the stream or a recording asks you to tap twice. The page speaks the same language as Sleekmeeter. The long code in the address is the password, so don't share it, and **Make a new key** signs out every phone and the Stream Deck plugin. It never leaves your home network and nothing is sent to the internet. The first time, Windows asks to allow Sleekmeeter on private networks.

The page uses your mixer's theme, or plain dark if you prefer (**Phone colours**). Turn the phone sideways for upright faders. On Potato, **Whose mix the faders set** gives the faders to one output, so you can change what your headphones or your stream get from your phone.

**Guest address:** tick **A second address for someone else, with only what I allow** and choose what they may do: play sounds from the soundboard, control the music, and set the level and mute of one channel. Their page shows only that, and Sleekmeeter refuses anything else from it. **Make a new guest key** shuts them out without signing out your own devices. The guest key isn't in the setups you export.

### Stream Deck

![Four Stream Deck + dials: Now Playing with a channel level, Now Playing with track controls, a channel level and an app's volume](screenshots/streamdeck-dials.png)

There's a plugin for the Elgato Stream Deck in the [`streamdeck`](../streamdeck) folder, built for the **Stream Deck +**: each of the four dials becomes the level control for a channel (turn to change the level, press or tap to mute), and the keys can mute channels (or mute an input on some outputs only, like right-clicking Mute), switch routes, load scenes, play sounds, save a replay, switch output profiles, balance Game / Chat, and turn Be right back, recording, Music off stream, ducking and mic clean-up on or off, with the keys lighting up to match. If Sleekmeeter finds the Stream Deck app it offers to install the plugin (also in Settings → Controls & remote → Stream Deck), or double-click `Sleekmeeter-Studio.streamDeckPlugin` yourself. Then paste the Sleekmeeter Remote address once. The [plugin's readme](../streamdeck/README.md) has the steps.

The dials also show what's playing, with album art, and can control one app's volume, an input's level on one output (**Output mix (Potato)**), the Game / Chat balance, the balance between two outputs or how far talk-over ducking turns things down. Hold a channel dial down while you turn it for fine 0.1 dB steps. Plugin 0.22 adds keys for **Discord mute** and deafen, the **Go-live check** (it says ON AIR while OBS streams), **Stream loudness** in LUFS, **Theme**, **Fix my audio**, and **Next scene** / **Previous scene**; the mic key flashes while you talk into it muted. Plugin 0.24.0.2 adds a **Bus mode** key for auto upmix or an output's bus mode (Banana and Potato). Plugin 0.25 adds **Equalizer** (on or off, A or B, or one of your presets), **Voice effect** (Potato), **Macro Button**, **Run a macro**, **Solo** and **OBS** keys (ending the stream needs a one second hold), and keys follow a scene, output profile, macro or sound you rename. For your other keys, the [icon pack](../streamdeck/Sleekmeeter-Studio-Icons.streamDeckIconPack) adds 425 icons in the same style to the Stream Deck icon library.

**Settings → Controls & remote → Stream Deck → Save Stream Deck + profile** gives you an editable starting layout with mic, game, chat and music dials, four mute keys and keys for scenes, BRB and output switching. Import it in the Stream Deck app after installing the Sleekmeeter plugin and confirm the channels and scenes in the action settings.

<img src="screenshots/streamdeck-icons.png" alt="A sample of the Studio icon pack: Discord, Spotify, Twitch, OBS and Philips Hue keys" width="480">

### MIDI controller

Turn on **Settings → Controls & remote → MIDI controller**, press **Add a control**, then move a fader or knob or press a button on your controller. Faders and knobs move a channel's level; buttons can do anything a shortcut can. A fader that's far from the current level waits until you move it past that level, so nothing jumps. Sleekmeeter only opens the controllers you've mapped. If another app is already using one (often Voicemeeter's own MIDI mapping), Sleekmeeter tells you.

If a knob turns without end, choose one of the three **Endless knob** types for it. When the level jumps or goes the wrong way, it's another type.

**Light the controller's buttons and move its motor faders to match the mixer** sends the mixer's state back to the controller, using the same control numbers it sends. Most controllers with lit buttons or motor faders follow it. Some need their own software set to let other apps control the lights.

### Level history

**⋯ → Level history** shows how loud each channel was over the last 5 minutes to 3 hours, with a red line at 0 dB where audio distorts, plus the loudest level, the seconds spent over 0 dB and how long each channel had sound. It's the quick way to check after a stream if your mic clipped or your game drowned out your voice. It's kept in memory only while Sleekmeeter runs. Switch it on or off with **Remember how loud each channel was** at the top of the window, and clear it with **Clear**.

Under it, the **Listening summary** shows, for each output, how long it played sound today and how long it was loud (above −10 dB on its meter, or the level you pick in **Count as loud above**), plus totals for the last 7 days. If an output has been loud for over an hour today, it suggests a break or a **Volume limit**. It counts while Sleekmeeter is open and Level history is on, is saved on this PC only, and has its own switch and **Clear summary** button.

![Level history: a line for each channel and a summary table](screenshots/history.png)

### Your year in sound

**⋯ → Your year in sound…** looks back at the year: how long you listened, the apps, scenes, sounds and artists that came up most, and the time of day you're at your loudest. The last card is a picture you can copy and share. Sleekmeeter counts while it's open. It's all kept on this PC only and never sent anywhere. Switch counting off, or delete what was counted, in the same window.

### Tray volume panel

Double-click the tray icon to open a small volume panel: one fader and mute button per visible channel. By default it is **docked**: it snaps to the corner of the screen where the taskbar and clock are, flush against both, and opens in exactly the same place every time (it works with the taskbar on any edge). Click the pin button in its header, or untick **Snap the panel to the corner** in Settings, to undock it; an undocked panel can be dragged by its header and remembers where you left it. Double-click the tray icon again or click **×** to close it, or **Open mixer** for the full window. A single click on the tray icon still shows or hides the mixer, and the tray menu has **Open volume panel** too.

**Settings → Appearance & layout → Tray volume panel** changes how it looks: **Rows** (sliders across) or **Columns** (sliders up and down, like the mixer), a size from 60% to 100% (handy on a small second screen), an opacity, and whether it shows channel icons, level meters and mute buttons. To leave a channel out of the panel but keep it in the mixer, untick **Show in the tray volume panel** in that channel's settings (click its icon). The panel follows a new theme straight away, even while it's open. With mic clean-up set up, the panel also has a **Mic clean-up** row that says whether it's on and whether it runs on NVIDIA or the CPU, with buttons to switch it off and on and to swap the engine. Untick **Show mic clean-up in the panel** to hide it.

### Shortcuts and the volume overlay

Global shortcuts work in any app. The defaults are **Ctrl+Alt+M** (mute input 1), **Ctrl+Alt+Up / Down** (A1 volume) and **Ctrl+Alt+S** (show or hide Sleekmeeter); change or add them in Settings, including hold-to-talk, setting an exact level, one app's volume (**App volume**), turning up or down by a number of dB, solo, sending an input to an output, switching output profiles, talk-over ducking, OBS and recording. When a level changes while Sleekmeeter isn't in front — from a shortcut, a MIDI controller or a Stream Deck — a small overlay shows which channel changed and its new level. Choose which screen it appears on in **Settings → Appearance & layout → Volume overlay**, and untick **Show in the volume overlay** in a channel's settings to leave that channel out. To get rid of the overlay completely, including messages like Be right back and warnings like "You're muted", untick **Show the volume overlay** there.

For an input you've assigned apps to (in **Apps**), the overlay shows the app's own icon instead of the channel's, for example Spotify on Music or Discord on your chat input. If several apps are assigned, the one playing on that input comes first, then one that's running. If none of them is running, the channel keeps its own icon. To always use the channel icons, untick **Show the app's icon for an input you've assigned apps to**.

**Mouse and gamepad:** a shortcut can also be a side or middle mouse button, with or without **Ctrl**, **Alt** or **Shift**, or one or two buttons on an Xbox gamepad. The game or app you're in still gets the button too.

### Macros

<img src="screenshots/macros.webp" alt="A macro that loads a scene, starts streaming, waits and unmutes the mic" width="560">

A macro runs several actions in a row. In **Settings → Controls & remote → Macros**, press **Add a macro**, name it and add steps: anything a shortcut can do, plus **Wait** for up to 10 minutes in between. **Run** tries it out. For example, *Start show* could load a scene, start streaming in OBS, wait 5 seconds, play your intro and unmute your mic.

Then give a shortcut, MIDI button, Stream Deck key, chat command or automatic rule the action **Run a macro**. Running it again while it's going stops it. If a step fails, Sleekmeeter tells you which one and why.

- **Repeat** a macro a number of times, or until you stop it.
- **Only if…** runs the steps after it only when something is true, such as a muted mic, an app that's running, a loaded scene or being live. **From here, always** ends that.
- **Duplicate** copies a macro to change.
- **Share:** in **Scenes** and in **Macros**, **Share…** saves scenes, macros and EQ presets to one file, with the sounds they use. **Import shared…** adds them to someone else's Sleekmeeter without replacing anything. Network addresses, passwords and plugin folders are left out, and imported macros don't run until you run them.

### Renaming and updating scenes

Tick **Include app volumes, and which channel each app plays on** before saving to keep each app's Windows volume, mute and channel in the scene too. It works for a whole scene, and with **Save selected controls only**, where you can leave every channel unticked to save only the apps. Loading it changes only the apps in it. One that isn't open gets its channel when it starts, but keeps the volume it had. App volumes stay out of scenes you share.

In **Scenes**, **Update** saves the mix as it is now over a scene (press it twice). A scene that only covers some channels or controls keeps covering the same ones. **Rename** also changes the name in your rules, shortcuts, MIDI buttons, Twitch commands and OBS settings. Stream Deck keys follow too (plugin 0.25). Keys on a page you don't have open keep working, and change their name when you open it.

### Trying a scene, and its own fade

**Listen first** on a scene loads it and lets you switch back and forth between it and what you had. Then **Keep it** or **Go back**. Beside it you can give the scene a fade of its own, from no fade to 20 seconds, instead of the one all scenes use.

### Scene morph

Under **Scenes → Scene morph**, choose two scenes and a slider glides between them: levels move together, muted channels fade, and sends switch halfway. **Glide →** moves it by itself over the time you choose. **Pin the slider above the inputs** keeps it in the mixer. A MIDI knob or fader, a shortcut or the **Scene morph dial** on the Stream Deck can move it too. Load each scene once first, so Sleekmeeter knows its levels.

### Switching scenes automatically

In **Scenes → Switch automatically**, add a rule such as: when `obs64.exe` starts, load **Streaming**; when it closes, load **Default**. Sleekmeeter checks running apps every couple of seconds. If several rule apps are open, closing one goes back to the scene of the one started before it. Apps that are already running when Sleekmeeter starts don't trigger a switch.

A rule can wait for other things too: **A device connects**, **At a time of day** (on the days you pick, also past midnight), **I join a Discord call**, **I go live** or **OBS is recording**. The last three need Discord or OBS linked in **Settings → Connected apps**. Besides a scene, a rule can run a macro when it starts and another when it ends.

**What has to be true** adds more conditions to a rule with **and**, **or** and **and not**. When several rules apply at once, **Which rule wins** decides which scene stays.

 A rule can also switch your outputs and theme while the app runs (see Per-game profiles above).

![A rule that loads a scene, switches outputs and changes the theme while an app runs](screenshots/scenes-rules.png)

### Updates

When Sleekmeeter starts it checks this repository's latest release. If there's a newer version, an **Update to …** button appears in the header. Choose **Update now and restart** and Sleekmeeter downloads the new version, checks it against GitHub's checksum, installs it and opens again by itself, with progress shown on the button.

After an update, Sleekmeeter shows **What's new** once: the changes since the version you had, from this changelog (built in, so nothing is downloaded). **Settings → System & backup → Updates → What's new** shows them again.

Ticking **Settings → System & backup → Updates → Also offer test versions** also offers test versions from the [beta page](https://github.com/Nimloft/SleekMeeter-beta/releases); nobody else is offered them. **Check for updates** in the same place looks straight away.

- **Installed with the installer:** installs silently in the background with no Windows prompt. If you chose a folder that needs administrator rights, such as `C:\Program Files`, Windows asks once for permission while it installs.
- **Installed with the MSI:** Windows asks once for permission (the usual yes/no prompt) while it installs.
- **Portable:** it replaces its own `Sleekmeeter.exe` in place, with no prompt. In a folder that needs administrator rights, Windows asks once for permission first.

You can also skip a version or turn the check off in Settings. Versions before 0.10.1 only open the release page, so update those by hand once.

### Startup

In Settings you can start Sleekmeeter with Windows (optionally straight to the tray), start Voicemeeter automatically, and hide Voicemeeter's own window when it starts. The **Setup guide** offers to hide it too, so Sleekmeeter is the only mixer you see while Voicemeeter keeps doing the audio in the background. **⋯ → Show Voicemeeter window** always brings it back. To keep Voicemeeter's window but stop anything being changed there by accident, tick **Lock Voicemeeter's own window while Sleekmeeter runs**. Sleekmeeter unlocks it again when it quits.

On Voicemeeter Potato 3.1.2.9 or newer, Sleekmeeter puts a **Sleekmeeter** button on Voicemeeter's own window, under **Menu**. Click it to bring the mixer forward. Turn it off in **Settings → System & backup → Startup**.

**Interface size** in **Settings → Appearance & layout** makes everything in the window bigger or smaller, from 80% to 150%. **Ctrl +** and **Ctrl −** do the same, and **Ctrl 0** goes back to 100%.

**⋯ → Focused mixer** (or **Settings → Appearance & layout → Mixer layout**) puts faders, meters, Mute, and active sends up front. **All routes** on an input opens its full A/B grid, including A4 and A5 on Potato. The strip’s **Routing** tab also has the full grid. Turn Focused mixer off to restore your previous layout. **Settings → Appearance & layout → Channel buttons** controls whether inactive Solo, Mono and EQ buttons appear in the full mixer, and on Potato **Extra outputs** adds the A4 and A5 buttons to each input.

All of this is saved in `settings.json`, in `%APPDATA%\Sleekmeeter` when installed or next to the exe for the portable version.

## Reporting a problem

In **Check my setup**, choose **Copy audio report** to collect your Windows playback devices, mixer and app routes, and recent audio events for a bug report. If only one app sounds wrong, compare its route with a working app in **Audio Flow** while both are playing.

Click the Sleekmeeter logo in the top left for a quick **About** card with the Sleekmeeter version, your Voicemeeter edition and version, the build ID (click it to copy) and a link to the website. Its **What's new** button shows this version's release notes, and **Check for updates** checks straight away, even with automatic checks turned off. **Settings → System & backup → About** shows the version and build ID too. The **Performance** tool shows how often Sleekmeeter enumerates Windows audio sessions and how long those lookups take. Sleekmeeter also keeps an event log. Click **Open log file** and attach `sleekmeeter.log` to your [issue](https://github.com/Nimloft/SleekMeeter/issues). The log lives in a `logs` folder next to the exe (or in `%LOCALAPPDATA%\Sleekmeeter\logs` if that folder can't be written to) and never grows past about 2 MB.
