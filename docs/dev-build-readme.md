# Sleekmeeter local test build

See the changelog in the source repository for the changes in this build.

## Run safely alongside your normal installation

Quit the normal Sleekmeeter from its tray menu first (closing its window leaves it running).
Run Sleekmeeter.exe from this folder. Beta settings and scenes stay in this folder;
your normal installation's settings are separate. Both copies control the same
Voicemeeter, so audio changes still affect your current Voicemeeter setup.
This build's version ends in `-dev`. The updater can offer the corresponding
published version when it becomes available.

## What to try

This build is for 0.25.0-beta.6. The new features first, each worth a try on a real setup:

- **Theme studio:** **Settings → Appearance & layout → Make your own theme…**. Save one as a file and open it again.
- **Phone page:** turn the phone sideways, change the theme on the PC, and on Potato pick another output's mix.
- **OBS overlay designer:** **Design the overlay…** by the overlay's address. Move parts while OBS shows it. Try album art and Discord.
- **Signal map:** **⋯ → Signal map…**. Pull and unplug a few cables, and check Voicemeeter agrees.
- **Scenes:** **Listen first**, a fade of its own, and **Scene morph** with the slider and a MIDI knob.
- **Soundboard:** **Record…**, **From a replay…** and a picture on a button.
- **Live balance:** **⋯ → Balance my mix…**, tick **Keep it balanced while I play**, then play for a while.
- **In-game mixer:** the scene, output and music cards at the end of the row, in a real game.
- **Show runner:** **Stream → Show runner…**, with real scenes and OBS, also from the phone and a Stream Deck key.
- **Your year in sound:** **⋯ → Your year in sound…**. It needs half an hour of sound before it says anything.
- **Every window** got a tidy-up. Look for anything cut off or out of line in your theme.

Also new in this version:

1. **Totality.** Pick it in **Settings → Appearance & layout** and play something: the corona behind each fader cap should
   flare with that channel's sound, and go dark when you mute the channel. Try mini mode, the tray panel and the volume
   overlay too.
2. **Snowfall is retired.** If you were using it, Sleekmeeter should open in Totality and say so once. A shortcut, macro
   or Stream Deck key set to Snowfall should switch to Totality.
3. **Remove old entries.** With two or more apps assigned to playback devices this PC no longer has, use the button in
   **Apps → Saved assignments**, then **Undo**.
4. **Languages.** Right-click a channel in another language: every entry should be fully translated.
5. **Stream Deck** (plugin 0.25.0.6): install the new plugin from **Settings → Controls & remote → Stream Deck** and set
   a **Theme** key to Totality.

From 0.25.0-beta.5, better app volumes:

1. **WebView2 apps.** Play something in Furrow. It should have its own row in **Apps → Volumes**. If you had set
   **Msedgewebview2** to a channel, Sleekmeeter should offer to move that to Furrow. Put a second WebView2 app on
   another channel: it should say they share one output and offer to move them together.
2. **App volume shortcuts.** In **Settings → Controls & remote → Shortcuts**, add **App volume: turn down** with
   **The app in front**. Use it in a game and in a browser. The overlay should show the app and its new volume.
3. **Background.** In **Apps → Volumes**, set it to muted or 20% next to a game, then Alt+Tab out and back. Quit
   Sleekmeeter from the tray while you're out of the game: the game should get its own volume back.
4. **App volumes in scenes.** Tick **Include app volumes, and which channel each app plays on**, save a scene, change some
   volumes and channels, load the scene, then undo it.
5. **Headset battery.** With a Bluetooth headset connected straight to the PC, look beside its output's name. Many
   headsets don't report it. For headphones on a BTD 700, tick **Show the battery of the headphones on my BTD 700
   dongle** in **Settings → Audio devices**.
6. **Stream Deck:** set an **App volume** dial to **The app in front** and switch between apps.
7. **MIDI.** Give a knob **App volume: move with a knob or fader**, and a button **App volume: mute or unmute** with
   feedback on.
8. **In-game mixer.** Open it over a game that has made sound: the game should be the last one, with its volume in %.
9. **Taller faders.** With all device names hidden (**⋯ → Mixer layout**), there should be no gap under the channel
   names, with the battery and sound tags beside the icons.

From the earlier 0.25 test versions, the mixer that explains itself:

1. **In-game mixer.** In **Settings → Controls & remote → In-game mixer**, add the shortcut and
   hold **Ctrl+Alt+G** in a borderless game. The wheel, clicks, arrow keys and a gamepad should
   change levels, and the game should get the mouse back as soon as you let go.
2. **New apps.** Start an app Sleekmeeter hasn't seen. The card should offer a sensible channel, and
   the app should move there.
3. **Balance my mix** (**⋯** menu) with a game, music and voice chat running.
4. **Silent channels.** Send an input nowhere, turn it all the way down or mute its output: it should
   say why, and its button should fix it.
5. **Mixer views** with a scene and an automatic rule, **mix tabs** (Potato), **Ctrl+click** and
   right-click on channels, **mix history** and **Compare two mixes**.

## What still needs hands-on testing

Everything in the first two lists above, setting Windows default devices, volumes and sample rates on a real PC, and
Output balance with a real Voicemeeter and Stream Deck. The mixer features above were
tested against the simulator only. Not yet seen with a real Voicemeeter, a
real game or a real gamepad: the in-game mixer over a game, moving a new app to a channel, and the
levels Balance my mix suggests.

To return to the normal version, quit this beta and start your installed Sleekmeeter;
restore a Voicemeeter backup if you want to undo mixer changes.

Build from source again with npm run package:dev (output in dist\release).
