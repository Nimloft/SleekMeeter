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

This build is for 0.25.0-beta.3. The newest parts are **⋯ → Windows sound devices…** and
**⋯ → Output balance…**:

1. **Volume.** Turn on **Keep the volume there**, then lower a Voicemeeter device in Windows. It should
   go back within about 5 seconds.
2. **Sample rate.** When you are not in a call, set 96 kHz, check you still have sound, then set 48 kHz.
3. **Default devices.** A card should ask once whether to check them. Pick your four in **Windows sound devices…**, turn on **Keep them there**,
   then change one in Windows' Sound settings. It should go back within a few seconds.
4. **Output balance.** On Banana or Potato, open **⋯ → Output balance…**, pick your headphones and
   speakers and move the slider. **Restore centre** should bring both volumes back. Then try the
   **Output balance dial** on a Stream Deck +.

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

Setting Windows default devices, volumes and sample rates on a real PC, and Output balance with a real Voicemeeter
and Stream Deck. The mixer features above were
tested against the simulator only. Not yet seen with a real Voicemeeter, a
real game or a real gamepad: the in-game mixer over a game, moving a new app to a channel, and the
levels Balance my mix suggests.

To return to the normal version, quit this beta and start your installed Sleekmeeter;
restore a Voicemeeter backup if you want to undo mixer changes.

Build from source again with npm run package:dev (output in dist\release).
