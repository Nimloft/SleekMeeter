# <img src="site/assets/mark.svg" width="38" height="38" align="absmiddle" alt=""> Sleekmeeter

A modern face for Voicemeeter Standard, Banana and Potato. Voicemeeter keeps doing the audio; Sleekmeeter gives it a mixer that's pleasant to use, cleans up your mic, and fixes the things that usually go wrong, through the official Voicemeeter Remote API.

**[sleekmeeter.app](https://sleekmeeter.app)** · try the mixer in your browser, browse the themes and every feature, and download it.

![Sleekmeeter in the Graphite theme: input and output channels with meters, faders and routing buttons](docs/screenshots/theme-graphite.webp)

## What makes it different

- **A mixer you'll actually enjoy:** 21 themes, a slim mini mode and a tray volume panel, smooth fades instead of clicks, undo, and output names on the routing buttons instead of A1 and B2. It adapts to the Voicemeeter edition you run.
- **Mic clean-up inside Voicemeeter:** noise removal (NVIDIA RTX or RNNoise on the CPU), room echo removal, speaker echo removal that works on any PC, and automatic level riding. It runs before the fader, so every output gets the clean voice. **How do I sound?** plays a take back without and with it.
- **Your VST3 plugins on any mic or output,** with no plugin host or ASIO setup. They run in a separate helper, so a plugin that crashes can't take your mic down with it.
- **Drag an app onto a channel** to play it through that fader. **Audio Flow** shows where every app really plays.
- **It fixes Voicemeeter's usual problems:** the audio engine restarts when a device comes back or the PC wakes, **Fix my audio** puts Windows' sound back on Voicemeeter, and the **Crackle doctor** finds what's causing crackles and dropouts.
- **Made for streaming:** a **Go-live check**, a silent-stream warning, stream loudness in LUFS, **Be right back**, **Music off stream**, an instant replay, a soundboard, and links to OBS, Twitch chat, Discord, webhooks and MQTT.
- **Easy on your ears:** listening EQ presets (Footsteps, Late night), **Steadier volume**, a **Volume limit**, and a listening summary of how long you listened loud.
- **Control it from anywhere:** global shortcuts, push to talk, MIDI controllers, a phone or tablet on your network, and the Stream Deck.
- **Setup made simple:** a **Setup guide** that gets your sound working in about a minute, setup templates for common rigs, scenes that switch by themselves when a game starts, and backups of your whole setup.

**Mini mode and the tray volume panel:** one slim row per channel, with a meter, a fader and a mute button. Double-click the tray icon to open it right above the tray.

<img src="docs/screenshots/mini-themes.png" alt="The tray volume panel in the Neon, Bubblegum and Holo themes, side by side, with the mic clean-up status at the bottom" width="100%">

## New in 0.25 (beta)

- **Voicemeeter's equalizer, in Sleekmeeter:** six bands you drag on a curve, presets, and corrections for thousands of headphones. **Match my voice** makes one for your mic.
- **Macros and automatic rules:** run several actions in a row from a shortcut, your phone, the Stream Deck or chat, or when a game starts, a device connects or you go live.
- **OBS, Twitch and YouTube:** switch scenes, go live and record from the mixer, let subs, raids and Super Chats play a sound, and get a report on how your stream sounded.
- **Make it yours:** build your own theme and share it, and design your OBS overlay by dragging its parts into place.
- **Run the whole show:** plan your stream as cues and go through them with one button, or glide between two scenes with a slider.
- **The whole mixer on your phone:** scan a code to open it, and give a friend a guest address that only does what you allow.
- **It has your back:** undo a whole scene, get your mix back by itself if Voicemeeter crashes, and hear about it when your mic drops out.
- **Windows stays the way you set it:** pick Windows' default devices, and set the volume and sample rate of every device at once. Sleekmeeter can put them back when an update or another app changes them.
- **Every app at its own volume:** from a shortcut, MIDI, the Stream Deck or the in-game mixer, also for whichever app you're using. Apps can go quiet while you use another window, and scenes can remember their volumes.
- **Speakers in time:** Sleekmeeter listens with your mic and sets the delays that make two outputs play together.

See the [changelog](https://sleekmeeter.app/changelog/) for everything in each version.

## Stream Deck

[![Watch the Sleekmeeter demo on Stream Deck +](docs/screenshots/stream-deck-play.webp)](https://sleekmeeter.app/assets/showcase.mp4?v=riot-act)

[▶ Watch the full demo with sound · 1:10](https://sleekmeeter.app/assets/showcase.mp4?v=riot-act)

<sub>Music and cover art from [Last Refuge](https://archive.org/details/nihilore-last-refuge) by Nihilore · “The Riot Act” (excerpt mixed, cover resized) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)</sub>

The Sleekmeeter plugin turns the **Stream Deck +** dials into channel faders (turn for the level, press to mute) that also show what's playing, with album art. Its keys mute channels, switch routes, load scenes, play sounds, start Be right back, save a replay and more, and light up to match. Sleekmeeter offers to install the plugin when it finds the Stream Deck app (**Settings → Controls & remote → Stream Deck**), along with a ready-made Stream Deck + profile. An icon pack adds 425 matching icons for your other keys. The [plugin's readme](streamdeck/README.md) has the steps.

## Install

You need Windows 10 or 11 and Voicemeeter Standard, Banana or Potato. Voicemeeter is made by VB-Audio and isn't included. The installer links you to vb-audio.com, and Windows needs a restart after you install Voicemeeter.

Pick one from the [Releases](../../releases) page:

| File | What it is |
| --- | --- |
| **Sleekmeeter-*version*-setup.exe** | The easy way: installs just for you, with no administrator rights. |
| **Sleekmeeter-*version*.msi** | Installs for all users in Program Files (asks for administrator rights). |
| **Sleekmeeter-*version*-portable.zip** | No install: unzip anywhere and run `Sleekmeeter.exe`. Settings are kept next to the exe. |

Installed copies keep settings, scenes and logs in `%APPDATA%\Sleekmeeter`, so updates never touch them. Sleekmeeter updates itself from the header once a new version is out. If it lives in a folder that needs administrator rights, such as `C:\Program Files`, Windows asks for permission while the update installs.

## Learn more

- **[sleekmeeter.app](https://sleekmeeter.app):** the website, with a mixer you can try in your browser, the themes and a searchable feature list.
- **[The full guide](https://github.com/Nimloft/SleekMeeter/blob/main/docs/GUIDE.md):** every feature and where to find it.
- **[Changelog](https://sleekmeeter.app/changelog/):** what changed in each version (also in [CHANGELOG.md](CHANGELOG.md)).
- **[Test versions](https://github.com/Nimloft/SleekMeeter-beta/releases):** tick **Settings → System & backup → Updates → Also offer test versions** to get them through the update button.
- **[Developing](docs/DEVELOPING.md):** build it, test it, and how it works.

## Privacy

Sleekmeeter asks once whether you'd like to be counted as a user. If you say yes, it sends one small message a day with a random ID, the Sleekmeeter version and your Voicemeeter edition, and nothing else. Turn it off any time in **Settings → System & backup → Privacy**. The totals are public at [sleekmeeter.app/api/stats](https://sleekmeeter.app/api/stats). Everything else, including your settings, recordings and the listening summary, stays on your PC.

The [privacy policy](https://nimloft.com/privacy#sleekmeeter) lists everything Sleekmeeter connects to.

## Reporting a problem

For setup help, ask in the [Nimloft Discord](https://discord.gg/9C76hdZ5qu).

In **Check my setup**, choose **Copy audio report**, then open an [issue](https://github.com/Nimloft/SleekMeeter/issues) with the report and `sleekmeeter.log` (**Settings → System & backup → About → Open log file**).

## How it's made

AI tools write most of Nimloft's code. We decide what each app should do and test it by hand on real PCs, which has taken hundreds of hours across our apps so far. If something doesn't work as it should, open an [issue](https://github.com/Nimloft/SleekMeeter/issues).

## Support Sleekmeeter

Sleekmeeter is free. If it's useful to you, you can support it on [Ko-fi](https://ko-fi.com/nimloft).

## License and credits

Sleekmeeter is released under the MIT License (see [LICENSE](LICENSE)). It uses the [Voicemeeter Remote API](https://github.com/vburel2018/Voicemeeter-SDK) by Vincent Burel / VB-Audio, free to use in projects that interact with Voicemeeter. Voicemeeter itself is donationware from VB-Audio. Font: Saira Semi Condensed (SIL Open Font License, see `src/fonts/OFL.txt`).

Sleekmeeter is an independent project and isn't affiliated with or endorsed by VB-Audio. Voicemeeter is a trademark of VB-Audio Software.
