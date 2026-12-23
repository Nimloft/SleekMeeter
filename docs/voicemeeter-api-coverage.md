# Voicemeeter API coverage

This compares what Voicemeeter's Remote API offers with what Sleekmeeter uses, so we can see which of Voicemeeter's own controls Sleekmeeter could still take over. It's checked against VB-Audio's **Voicemeeter Remote API documentation, version X.1.2.9 (September 2026)** from [vburel2018/Voicemeeter-SDK](https://github.com/vburel2018/Voicemeeter-SDK).

Key: **Yes** Sleekmeeter uses it · **Part** some of it · **No** not used yet. Editions: S Standard, B Banana, P Potato.

## Input strips

| Parameters | Ed. | Sleekmeeter | Notes |
| --- | --- | --- | --- |
| `Mute`, `Solo`, `Mono`, `MC`, `Gain`, `Label`, `A1`–`A5`, `B1`–`B3`, `FadeTo` | S B P | Yes | |
| `GainLayer[j]` | P | Yes | Drawer → Level on each output |
| `Pan_x` | S B P | Yes | Drawer → Position |
| `Pan_y`, `Color_x/y`, `fx_x/y` | S B P | Yes | Drawer → Position |
| `Comp`, `Gate`, `Denoiser` knobs | B P | Yes | |
| `Comp.Ratio`, `Comp.Threshold`, `Gate.Threshold` | P | Yes | Mic Chain |
| `Comp.GainIn/GainOut/Attack/Release/Knee/MakeUp` | P | Yes | Voice and effects → Compressor |
| `Gate.Damping/BPSidechain/Attack/Hold/Release` | P | Yes | Voice and effects → Gate |
| `Denoiser.Threshold/Bypass/Leanr` | P | Part | `Threshold` and `Bypass` are in Voice and effects → Noise. Not `Leanr` |
| `Pitch.On/DryWet/PitchValue/LoFormant/MedFormant/HiFormant/RecallPreset` | P | Yes | Voice and effects → Voice effect. `RecallPreset` isn't used: Sleekmeeter has its own voices |
| `Karaoke` | B P | No | Tried and removed: it sounds poor, and only the second virtual input (AUX) has it (checked on Potato 3.1.3.4) |
| `Limit` | B P | Yes | |
| `EQGain1–3` | S B P | Yes | Bass/Mid/Treble on virtual inputs |
| `EQ.on`, `EQ.AB` | P | Yes | Equalizer window |
| `EQ.channel[j].cell[k].on/type/f/gain/q` | P | Yes | Equalizer window |
| `Reverb`, `Delay`, `Fx1`, `Fx2`, `PostReverb/PostDelay/PostFx1/PostFx2` | P | Yes | Voice and effects → Reverb and delay |
| `App[k].Gain/Mute`, `AppGain`, `AppMute` | P | No | Sleekmeeter does app volumes through Windows instead, which works on every edition |
| `VAIO` | S B P | Read | Hardware inputs only: the mixer tags an input with VAIO when the VAIO extension is on. Not switched from Sleekmeeter |
| `Mode` | S B P | No | Virtual-strip mode. Rarely touched |
| `FadeBy` | S B P | No | `FadeTo` covers it |
| `device.name/sr/wdm/ks/mme/asio` | S B P | Yes | |

## Outputs (buses)

| Parameters | Ed. | Sleekmeeter | Notes |
| --- | --- | --- | --- |
| `Mute`, `Mono`, `Gain`, `Label`, `FadeTo`, `Sel`, `Monitor`, `Limit` | S B P | Yes | |
| `mode.*` | B P | Yes | `LeftOnly` and `RightOnly` were missing and have been added |
| `EQ.on` | B P | Yes | |
| `EQ.AB` | B P | Yes | Equalizer window |
| `EQ.channel[j].cell[k].*`, `EQ.channel[j].Trim`, `EQ.channel[j].Delay` | B P | Yes | Equalizer window |
| `ReturnReverb/ReturnDelay/ReturnFx1/ReturnFx2` | P | Yes | Voice and effects → Reverb and delay |
| `VAIO` | S B P | Read | Hardware outputs only: the mixer shows VAIO after the output's name (A3 VAIO) when it's on. Not switched from Sleekmeeter |
| `device.*` | S B P | Yes | |

## Effects, patching, options

| Parameters | Ed. | Sleekmeeter | Notes |
| --- | --- | --- | --- |
| `Fx.Reverb.On/AB`, `Fx.Delay.On/AB` | P | Yes | Voice and effects → Reverb and delay |
| `patch.asio[i]`, `patch.OutA2–A5[i]`, `Patch.composite[j]`, `Patch.insert[k]`, `Patch.PostFaderComposite`, `Patch.PostFxInsert` | B P | Yes | Voicemeeter options → ASIO patching and inserts |
| `Option.sr`, `Option.ASIOsr`, `Option.delay[i]`, `Option.buffer.*`, `Option.mode.exclusif/swift`, `Option.MonitorOnSEL`, `Option.SliderMode` | S B P | Yes | |
| `Option.LimTypeIn[i]`, `Option.LimTypeOut[i]` | B P | Yes | Voicemeeter options → Limiters |

## Commands

| Command | Ed. | Sleekmeeter | Notes |
| --- | --- | --- | --- |
| `Shutdown`, `Show`, `Restart`, `Save`, `Load` | S B P | Yes | |
| `Lock` | S B P | Yes | Settings → Startup → Lock Voicemeeter's own window. Unlocked again when Sleekmeeter quits |
| `Eject`, `Reset` | S B P | No | `Reset` wipes the whole setup, so leave it out |
| `Button[i].State/StateOnly/Trigger/Color` | S B P | No | Macro Buttons are pressed through the API functions below: `State` can't be read back |
| `SaveBUSEQ[j]`, `LoadBUSEQ[j]`, `SaveStripEQ[j]`, `LoadStripEQ[j]` | B P | No | Sleekmeeter keeps its own EQ presets |
| `Preset[k].Recall/Store`, `RecallPreset`, `UpdatePreset` | S B P | No | Voicemeeter's own presets. Sleekmeeter scenes do the same job |
| `DialogShow.VBANCHAT` | S B P | No | |

## Recorder and VBAN

The recorder (`recorder.*`) and VBAN streams (`vban.*`) are covered by the Recorder and VBAN windows. Still missing: the video options on VBAN out streams (`vfps`, `vFormat`, `vQuality`, `vCursor`), which hardly anyone uses.

## API functions

| Function | Sleekmeeter | Notes |
| --- | --- | --- |
| Login, parameters, levels, device lists | Yes | |
| `VBVMR_AudioCallbackRegister` and the rest of the audio callback | Yes | Mic clean-up, VST3 plugins, listening EQ |
| `VBVMR_GetMidiMessage` | No | Sleekmeeter reads MIDI controllers itself |
| Macro Button functions | Yes | Shortcuts, MIDI, Twitch and Stream Deck can press a button (`sound.rs`) |
| `VBVMR_SetCustomButton` (Voicemeeter 3.1.2.9, Potato) | Yes | The **Sleekmeeter** button (`vmbutton.rs`) uses button 0. Button 1 is still free. Labels fit about 11 characters |

## Not in the API at all

These need Voicemeeter's own window, or an API addition from VB-Audio. They come from Voicemeeter's menus and dialogs, so check the list on the newest Potato beta before asking VB-Audio for them.

- **Hiding Voicemeeter's window.** There's `Command.Show` but no `Command.Hide` and no way to start hidden. Sleekmeeter hides the window from outside with the Windows `ShowWindow` call and keeps hiding it for the first ten seconds while Voicemeeter starts up.
- **The Reverb and Delay settings** (room size, time, feedback and so on). The API can only turn them on and off and switch between A and B.
- **Voicemeeter's own settings menu:** run at Windows startup, systray mode, and similar.
- **MIDI mapping and keyboard shortcuts** set up inside Voicemeeter. They can be read through `GetMidiMessage` but not changed.
- **Reading write-only values:** `App[k].Gain` and `AppGain`, and which device is chosen per driver type (`device.wdm` and the others can be set but not read).
- **Change notifications.** Apps have to poll `IsParametersDirty` many times a second. A callback when something changes would be lighter for every app that uses the API.

## Order of work

1. ~~**Parametric EQ** for outputs and Potato's hardware inputs, with `EQ.AB`.~~ Done in 0.25.
2. ~~**`VBVMR_SetCustomButton`:** an "Open Sleekmeeter" button on Potato's window.~~ Done.
3. ~~**`Command.Lock`** offered together with hiding the window.~~ Done.
4. ~~**Potato Pitch effect**.~~ Done in 0.25.
5. ~~**Full compressor, gate and denoiser settings** on Potato.~~ Done in 0.25.
6. ~~**Potato effect sends and returns** (`Reverb`, `Delay`, `Fx1/2`, `Return*`, `Fx.*.On`).~~ Done in 0.25.
7. ~~**Macro Buttons** for Stream Deck and shortcuts.~~ Done in 0.25.
8. ~~**Patching, the limiter type, `Pan_y` and the colour panel.**~~ Done in 0.25.
