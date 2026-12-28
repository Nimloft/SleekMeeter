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

This build is for 0.25.0-beta.4: fixes from a full review of beta.3. Worth trying on a real setup:

1. **Mute everywhere.** Set an input's **Routing → Mute button destination** to **Headphones**, then right-click its
   **Mute** and pick **Mute everywhere**. It should be muted on every output.
2. **Be right back.** Start it, quit Sleekmeeter from the tray, start it again and press **Back live**. Your mix should return.
3. **OBS.** While recording or live with a rule, webhook or Music off stream set up, turn OBS's WebSocket server off and
   on again. Nothing should change. Then stop: it should react straight away.
4. **Fix my audio** with Voicemeeter running, and with it closed (it should then say so and change nothing).
5. **Hold to talk** on a Stream Deck (plugin 0.25.0.3): hold, change page, tap quickly. The mic should always end up muted.
6. **Backups.** Save one and restore it: your YouTube key, webhooks and MQTT password should still be there.
7. **Updating** from a folder with an accent in its name, once a newer version is out.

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

Everything in the first list above, setting Windows default devices, volumes and sample rates on a real PC, and
Output balance with a real Voicemeeter and Stream Deck. The mixer features above were
tested against the simulator only. Not yet seen with a real Voicemeeter, a
real game or a real gamepad: the in-game mixer over a game, moving a new app to a channel, and the
levels Balance my mix suggests.

To return to the normal version, quit this beta and start your installed Sleekmeeter;
restore a Voicemeeter backup if you want to undo mixer changes.

Build from source again with npm run package:dev (output in dist\release).
