//! Windows' internal audio policy calls, made directly (no PowerShell helper):
//! - per-app output device, the same setting as Settings → Sound → Volume mixer
//!   (`IAudioPolicyConfigFactory`, Windows 10 21H2 and later);
//! - the default playback device, and the format (sample rate) Windows runs a device at
//!   (`IPolicyConfig`, what the Sound control panel uses).
//!
//! Neither has a public API, so both are called through their COM tables by slot number. The
//! interface ids are version-specific: on a Windows that changed them, activation fails with an
//! error instead of calling into the wrong place.

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use windows::core::GUID;

    const FACTORY_CLASS: &str = "Windows.Media.Internal.AudioPolicyConfig";
    const FACTORY_IID: GUID = GUID::from_u128(0xab3d4648_e242_459f_b02f_541c70306324);
    /// IUnknown (3) + IInspectable (3) + 19 others, then Set, then Get.
    const SLOT_SET_PERSISTED: usize = 25;
    const SLOT_GET_PERSISTED: usize = 26;

    const POLICY_CLSID: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    const POLICY_IID: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);
    /// IUnknown (3) + GetMixFormat, then GetDeviceFormat, ResetDeviceFormat, SetDeviceFormat.
    const SLOT_GET_FORMAT: usize = 4;
    const SLOT_SET_FORMAT: usize = 6;
    /// IUnknown (3) + 10 others, then SetDefaultEndpoint.
    const SLOT_SET_DEFAULT: usize = 13;

    const E_INVALIDARG: i32 = 0x8007_0057_u32 as i32;

    #[link(name = "combase", kind = "raw-dylib")]
    extern "system" {
        fn RoGetActivationFactory(
            class: *mut c_void,
            iid: *const GUID,
            out: *mut *mut c_void,
        ) -> i32;
        fn WindowsCreateString(src: *const u16, len: u32, out: *mut *mut c_void) -> i32;
        fn WindowsDeleteString(s: *mut c_void) -> i32;
        fn WindowsGetStringRawBuffer(s: *mut c_void, len: *mut u32) -> *const u16;
    }

    /// An owned COM pointer, released on drop.
    struct Com(*mut c_void);

    impl Com {
        unsafe fn slot(&self, n: usize) -> *const c_void {
            let vtable = *(self.0 as *const *const *const c_void);
            *vtable.add(n)
        }
    }

    impl Drop for Com {
        fn drop(&mut self) {
            unsafe {
                let release: extern "system" fn(*mut c_void) -> u32 =
                    std::mem::transmute(self.slot(2));
                release(self.0);
            }
        }
    }

    /// An HSTRING, deleted on drop. Null is the empty string.
    struct HString(*mut c_void);

    impl HString {
        fn new(s: &str) -> Result<Self, String> {
            if s.is_empty() {
                return Ok(HString(std::ptr::null_mut()));
            }
            let wide: Vec<u16> = s.encode_utf16().collect();
            let mut h = std::ptr::null_mut();
            let hr = unsafe { WindowsCreateString(wide.as_ptr(), wide.len() as u32, &mut h) };
            if hr != 0 {
                return Err(hresult("Couldn't prepare the change", hr));
            }
            Ok(HString(h))
        }

        fn text(&self) -> String {
            if self.0.is_null() {
                return String::new();
            }
            unsafe {
                let mut len = 0u32;
                let buf = WindowsGetStringRawBuffer(self.0, &mut len);
                if buf.is_null() {
                    return String::new();
                }
                String::from_utf16_lossy(std::slice::from_raw_parts(buf, len as usize))
            }
        }
    }

    impl Drop for HString {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { WindowsDeleteString(self.0) };
            }
        }
    }

    fn hresult(what: &str, hr: i32) -> String {
        format!("{what} (HR=0x{:08X})", hr as u32)
    }

    /// Runs `f` with COM started on this thread (multithreaded), stopping it again if we started it.
    fn with_com<T>(f: impl FnOnce() -> T) -> T {
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
        let started = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };
        let out = f();
        if started {
            unsafe { CoUninitialize() };
        }
        out
    }

    fn factory() -> Result<Com, String> {
        let class = HString::new(FACTORY_CLASS)?;
        let mut out = std::ptr::null_mut();
        let hr = unsafe { RoGetActivationFactory(class.0, &FACTORY_IID, &mut out) };
        if hr != 0 || out.is_null() {
            return Err(hresult(
                "Windows didn't accept the change on this version",
                hr,
            ));
        }
        Ok(Com(out))
    }

    /// `{0.0.0.00000000}.{guid}` → the device interface path the per-app calls use.
    fn interface_path(endpoint: &str) -> String {
        if endpoint.is_empty() {
            String::new()
        } else {
            format!(r"\\?\SWD#MMDEVAPI#{endpoint}#{{e6327cad-dcec-4949-ae8a-991e976a79d2}}")
        }
    }

    /// The device interface path back to `{0.0.0.00000000}.{guid}` ("" stays "").
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn endpoint_of(path: &str) -> String {
        let p = path.trim();
        let Some(rest) = p.strip_prefix(r"\\?\SWD#MMDEVAPI#") else {
            return p.to_string();
        };
        rest.split('#').next().unwrap_or("").to_string()
    }

    fn get_persisted(f: &Com, pid: u32, role: i32) -> Result<String, i32> {
        unsafe {
            let get: extern "system" fn(*mut c_void, u32, i32, i32, *mut *mut c_void) -> i32 =
                std::mem::transmute(f.slot(SLOT_GET_PERSISTED));
            let mut h = std::ptr::null_mut();
            let hr = get(f.0, pid, 0, role, &mut h);
            let s = HString(h);
            if hr != 0 {
                return Err(hr);
            }
            Ok(s.text())
        }
    }

    /// The output Windows keeps for this process ("" = the Windows default), or None when the
    /// process has no sound open (Windows won't say then).
    pub fn app_device(pid: u32) -> Option<String> {
        with_com(|| {
            let f = factory().ok()?;
            get_persisted(&f, pid, 1).ok().map(|p| endpoint_of(&p))
        })
    }

    /// What happened to one process.
    // `Moved::Moved` reads as what happened, like the other variants.
    #[allow(clippy::enum_variant_names)]
    #[derive(Debug, PartialEq, Eq, Clone, Copy)]
    pub enum Moved {
        Moved,
        /// Already on that device: left alone, since moving it anyway restarts its sound.
        Already,
        /// The process has no sound open right now.
        NoSound,
    }

    pub fn set_app_device(pid: u32, endpoint: &str) -> Result<Moved, String> {
        use windows::Win32::Media::Audio::{eCommunications, eConsole, eMultimedia};

        with_com(|| {
            let f = factory()?;
            let want = interface_path(endpoint);
            let roles = [eConsole.0, eMultimedia.0, eCommunications.0];
            let mut changes = roles
                .into_iter()
                .filter(|&role| {
                    !get_persisted(&f, pid, role)
                        .is_ok_and(|current| current.eq_ignore_ascii_case(&want))
                })
                .peekable();
            if changes.peek().is_none() {
                return Ok(Moved::Already);
            }
            let id = HString::new(&want)?;
            unsafe {
                let set: extern "system" fn(*mut c_void, u32, i32, i32, *mut c_void) -> i32 =
                    std::mem::transmute(f.slot(SLOT_SET_PERSISTED));
                for role in changes {
                    let hr = set(f.0, pid, 0, role, id.0);
                    if hr == E_INVALIDARG {
                        return Ok(Moved::NoSound);
                    }
                    if hr != 0 {
                        return Err(hresult(
                            "Windows didn't accept the change on this version",
                            hr,
                        ));
                    }
                }
            }
            Ok(Moved::Moved)
        })
    }

    /// Windows' default playback device for one role (0 = everything, 1 = media, 2 = calls),
    /// as `{0.0.0.00000000}.{guid}`.
    pub fn default_device(role: i32) -> Option<String> {
        default_device_of(false, role)
    }

    /// The same for recording devices with `capture`.
    pub fn default_device_of(capture: bool, role: i32) -> Option<String> {
        use windows::Win32::Media::Audio::{
            eCapture, eRender, ERole, IMMDeviceEnumerator, MMDeviceEnumerator,
        };
        use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL};
        with_com(|| unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
            let raw = enumerator
                .GetDefaultAudioEndpoint(if capture { eCapture } else { eRender }, ERole(role))
                .ok()?
                .GetId()
                .ok()?;
            let id = raw.to_string().ok();
            CoTaskMemFree(Some(raw.0 as *const _));
            id
        })
    }

    fn policy_config() -> Result<Com, String> {
        use windows_sys::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
        let mut out = std::ptr::null_mut();
        let hr = unsafe {
            CoCreateInstance(
                (&POLICY_CLSID as *const GUID).cast(),
                std::ptr::null_mut(),
                CLSCTX_ALL,
                (&POLICY_IID as *const GUID).cast(),
                &mut out,
            )
        };
        if hr != 0 || out.is_null() {
            return Err(hresult("Windows didn't accept the change", hr));
        }
        Ok(Com(out))
    }

    /// Make `endpoint` Windows' default playback or recording device for these roles only.
    pub fn set_default_roles(endpoint: &str, roles: &[i32]) -> Result<(), String> {
        with_com(|| unsafe {
            let config = policy_config()?;
            let set: extern "system" fn(*mut c_void, *const u16, i32) -> i32 =
                std::mem::transmute(config.slot(SLOT_SET_DEFAULT));
            let wide: Vec<u16> = endpoint.encode_utf16().chain(std::iter::once(0)).collect();
            for &role in roles {
                let hr = set(config.0, wide.as_ptr(), role);
                if hr != 0 {
                    return Err(hresult("Windows didn't accept the change", hr));
                }
            }
            Ok(())
        })
    }

    /// The format Windows runs a device at, as WAVEFORMATEX bytes.
    fn device_format(config: &Com, id: &[u16]) -> Result<Vec<u8>, String> {
        use windows::Win32::System::Com::CoTaskMemFree;
        unsafe {
            let get: extern "system" fn(*mut c_void, *const u16, i32, *mut *mut u8) -> i32 =
                std::mem::transmute(config.slot(SLOT_GET_FORMAT));
            let mut raw: *mut u8 = std::ptr::null_mut();
            let hr = get(config.0, id.as_ptr(), 0, &mut raw);
            if hr != 0 || raw.is_null() {
                return Err(hresult("Windows didn't say which format it uses", hr));
            }
            // WAVEFORMATEX is 18 bytes, and its last field says how many follow.
            let extra = u16::from_le_bytes([*raw.add(16), *raw.add(17)]) as usize;
            let bytes = std::slice::from_raw_parts(raw, 18 + extra).to_vec();
            CoTaskMemFree(Some(raw as *const _));
            Ok(bytes)
        }
    }

    fn audio_client(endpoint: &str) -> Option<windows::Win32::Media::Audio::IAudioClient> {
        use windows::Win32::Media::Audio::{IMMDeviceEnumerator, MMDeviceEnumerator};
        use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
        unsafe {
            let all: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
            let device = all
                .GetDevice(&windows::core::HSTRING::from(endpoint))
                .ok()?;
            device.Activate(CLSCTX_ALL, None).ok()
        }
    }

    /// Run a device at `rate` in Windows, keeping its channels, and its bit depth where the
    /// device can. Ok(false) when it already runs at that rate. Works like the list under
    /// Properties → Advanced: only formats the device itself accepts are tried, and the old one
    /// goes back if Windows can't open the device afterwards.
    pub fn set_device_rate(endpoint: &str, rate: u32) -> Result<bool, String> {
        use windows::Win32::Media::Audio::{AUDCLNT_E_UNSUPPORTED_FORMAT, AUDCLNT_SHAREMODE_EXCLUSIVE};
        with_com(|| {
            let config = policy_config()?;
            let id: Vec<u16> = endpoint.encode_utf16().chain(std::iter::once(0)).collect();
            let before = device_format(&config, &id)?;
            if super::format_rate(&before) == Some(rate) {
                return Ok(false);
            }
            let client = audio_client(endpoint).ok_or("Windows couldn't open it")?;
            let set = |format: &[u8]| -> i32 {
                let mix = super::mix_format(format);
                unsafe {
                    let set: extern "system" fn(
                        *mut c_void,
                        *const u16,
                        *const u8,
                        *const u8,
                    ) -> i32 = std::mem::transmute(config.slot(SLOT_SET_FORMAT));
                    set(config.0, id.as_ptr(), format.as_ptr(), mix.as_ptr())
                }
            };
            let mut last = None;
            for format in super::formats_at(&before, rate) {
                // Exclusive mode asks the device itself. Only a plain "no" counts: exclusive
                // mode can be switched off for a device that's fine with the format.
                let answer = unsafe {
                    client.IsFormatSupported(
                        AUDCLNT_SHAREMODE_EXCLUSIVE,
                        format.as_ptr().cast(),
                        None,
                    )
                };
                if answer == AUDCLNT_E_UNSUPPORTED_FORMAT {
                    continue;
                }
                let hr = set(&format);
                if hr != 0 {
                    last = Some(hr);
                    continue;
                }
                let took = device_format(&config, &id)
                    .is_ok_and(|now| super::format_rate(&now) == Some(rate));
                let opens = audio_client(endpoint).is_some_and(|c| unsafe {
                    c.GetMixFormat()
                        .map(|f| {
                            windows::Win32::System::Com::CoTaskMemFree(Some(f as *const _));
                        })
                        .is_ok()
                });
                if took && opens {
                    return Ok(true);
                }
                set(&before);
                last = Some(0);
            }
            Err(match last {
                None => "It doesn't support this sample rate".into(),
                Some(0) => "Windows couldn't use it at this sample rate, so it's back as it was".into(),
                Some(hr) => hresult("Windows didn't accept the change", hr),
            })
        })
    }
}

/// The sample rate in WAVEFORMATEX bytes.
#[cfg_attr(not(windows), allow(dead_code))]
fn format_rate(f: &[u8]) -> Option<u32> {
    Some(u32::from_le_bytes(f.get(4..8)?.try_into().ok()?))
}

const PCM: u8 = 1;
const FLOAT: u8 = 3;

/// `f` (WAVEFORMATEX bytes) at another rate, and as `kind` (PCM or float) with `container` bits
/// per sample of which `valid` are used, when given.
fn format_with(f: &[u8], rate: u32, depth: Option<(u8, u16, u16)>) -> Vec<u8> {
    let mut out = f.to_vec();
    let channels = u16::from_le_bytes([f[2], f[3]]);
    if let Some((kind, container, valid)) = depth {
        out[12..14].copy_from_slice(&(channels * container / 8).to_le_bytes());
        out[14..16].copy_from_slice(&container.to_le_bytes());
        out[18..20].copy_from_slice(&valid.to_le_bytes());
        out[24] = kind; // the subformat id's first byte is the only one that differs
    }
    let align = u16::from_le_bytes([out[12], out[13]]) as u32;
    out[4..8].copy_from_slice(&rate.to_le_bytes());
    out[8..12].copy_from_slice(&(rate * align).to_le_bytes());
    out
}

fn is_extensible(f: &[u8]) -> bool {
    f.len() >= 40 && f[0..2] == [0xFE, 0xFF]
}

/// `f` at `rate`, best first: the bit depth it has now, then 24 bits (in 32 or packed), then 16.
#[cfg_attr(not(windows), allow(dead_code))]
fn formats_at(f: &[u8], rate: u32) -> Vec<Vec<u8>> {
    if f.len() < 18 {
        return Vec::new();
    }
    let mut out = vec![format_with(f, rate, None)];
    if is_extensible(f) {
        for depth in [(PCM, 32, 24), (PCM, 24, 24), (PCM, 16, 16)] {
            let next = format_with(f, rate, Some(depth));
            if !out.contains(&next) {
                out.push(next);
            }
        }
    }
    out
}

/// What Windows mixes in for a device format: 32-bit float, same rate and channels.
#[cfg_attr(not(windows), allow(dead_code))]
fn mix_format(f: &[u8]) -> Vec<u8> {
    let rate = format_rate(f).unwrap_or(48_000);
    if is_extensible(f) {
        return format_with(f, rate, Some((FLOAT, 32, 32)));
    }
    let mask: u32 = match f[2] {
        1 => 4, // centre
        2 => 3, // left and right
        _ => 0,
    };
    let mut ext = vec![0u8; 40];
    ext[..2].copy_from_slice(&[0xFE, 0xFF]);
    ext[2..4].copy_from_slice(&f[2..4]);
    ext[16] = 22;
    ext[20..24].copy_from_slice(&mask.to_le_bytes());
    // KSDATAFORMAT_SUBTYPE_*: 0000000x-0000-0010-8000-00aa00389b71
    ext[24..].copy_from_slice(&[
        0, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71,
    ]);
    format_with(&ext, rate, Some((FLOAT, 32, 32)))
}

#[cfg(windows)]
#[allow(unused_imports)]
pub use imp::{
    app_device, default_device, default_device_of, endpoint_of, set_app_device,
    set_default_roles, set_device_rate, Moved,
};

#[cfg(not(windows))]
pub fn set_device_rate(_endpoint: &str, _rate: u32) -> Result<bool, String> {
    Err("Only available on Windows".into())
}

#[cfg(not(windows))]
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Moved {
    Moved,
    Already,
    NoSound,
}

#[cfg(not(windows))]
pub fn app_device(_pid: u32) -> Option<String> {
    None
}

#[cfg(not(windows))]
pub fn set_app_device(_pid: u32, _endpoint: &str) -> Result<Moved, String> {
    Err("Only available on Windows".into())
}

#[cfg(not(windows))]
pub fn default_device_of(_capture: bool, _role: i32) -> Option<String> {
    None
}

#[cfg(not(windows))]
pub fn default_device(_role: i32) -> Option<String> {
    None
}

#[cfg(not(windows))]
pub fn set_default_roles(_endpoint: &str, _roles: &[i32]) -> Result<(), String> {
    Err("Only available on Windows".into())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn interface_paths_turn_back_into_endpoint_ids() {
        assert_eq!(
            endpoint_of(
                r"\\?\SWD#MMDEVAPI#{0.0.0.00000000}.{3766a8f4-391c-471e-87d1-0f41626dac51}#{e6327cad-dcec-4949-ae8a-991e976a79d2}"
            ),
            "{0.0.0.00000000}.{3766a8f4-391c-471e-87d1-0f41626dac51}"
        );
        assert_eq!(endpoint_of(""), "");
    }

    #[test]
    fn a_process_without_sound_is_reported_not_failed() {
        // This test's own process has no audio session.
        assert_eq!(
            set_app_device(std::process::id(), "").unwrap(),
            Moved::NoSound
        );
        assert_eq!(app_device(std::process::id()), None);
    }

    /// Plays silence for the test below.
    #[test]
    #[ignore = "started by programs_share_their_device"]
    fn plays_silence() {
        use rodio::Source;
        let (_stream, out) = rodio::OutputStream::try_default().unwrap();
        out.play_raw(rodio::source::SineWave::new(440.0).amplify(0.0)).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(12));
    }

    /// Windows keeps one device per program file, so two WebView2 apps can't be sent apart.
    /// `cargo test programs_share -- --ignored --nocapture`
    #[test]
    #[ignore = "opens (silent) sound on two devices"]
    fn programs_share_their_device() {
        let play = || {
            std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--ignored", "--exact", "policy::tests::plays_silence"])
                .stdout(std::process::Stdio::null())
                .spawn()
                .unwrap()
        };
        let (mut a, mut b) = (play(), play());
        std::thread::sleep(std::time::Duration::from_secs(3));
        let default = default_device(1).unwrap_or_default();
        let other = crate::routing::devices()
            .iter()
            .filter_map(|d| d["id"].as_str().map(str::to_string))
            .find(|id| !id.eq_ignore_ascii_case(&default))
            .expect("two playback devices");
        let before = app_device(b.id());
        let moved = set_app_device(a.id(), &other);
        let after = app_device(b.id());
        let _ = set_app_device(a.id(), "");
        let _ = (a.kill(), b.kill(), a.wait(), b.wait());
        println!("moved {moved:?}, the other one: {before:?} -> {after:?}");
        assert_eq!(moved, Ok(Moved::Moved));
        assert_eq!(after.as_deref(), Some(other.as_str()));
    }

    /// Against a real app: SM_TEST_PID=<pid with sound open> cargo test live_app -- --ignored
    #[test]
    #[ignore]
    fn live_app_route_is_idempotent_across_roles() {
        let pid: u32 = std::env::var("SM_TEST_PID").unwrap().parse().unwrap();
        let now = app_device(pid).expect("that process has no sound open");
        println!("{pid} plays to {now:?}");
        set_app_device(pid, &now).unwrap();
        assert_eq!(set_app_device(pid, &now).unwrap(), Moved::Already);
    }
}

#[cfg(test)]
mod format_tests {
    use super::*;

    /// 24 bits in 32, 2 channels, 48 kHz, as Windows keeps it for Voicemeeter's devices.
    fn stereo() -> Vec<u8> {
        let mut f = vec![0xFE, 0xFF, 2, 0];
        f.extend(48_000u32.to_le_bytes());
        f.extend(384_000u32.to_le_bytes());
        f.extend([8, 0, 32, 0, 22, 0, 24, 0, 3, 0, 0, 0]);
        f.extend([1, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71]);
        f
    }

    #[test]
    fn a_new_rate_keeps_the_rest() {
        let all = formats_at(&stereo(), 96_000);
        assert_eq!(all.len(), 3, "32/24 is what it has already");
        assert_eq!(format_rate(&all[0]), Some(96_000));
        assert_eq!(all[0][8..12], 768_000u32.to_le_bytes());
        assert_eq!(all[0][12..], stereo()[12..]);
        // Packed 24 bits: 6 bytes a frame.
        assert_eq!(all[1][12..16], [6, 0, 24, 0]);
        assert_eq!(all[1][8..12], 576_000u32.to_le_bytes());
        assert_eq!(all[2][12..16], [4, 0, 16, 0]);
    }

    #[test]
    fn windows_mixes_in_float() {
        let m = mix_format(&stereo());
        assert_eq!(m[24], FLOAT);
        assert_eq!(m[14..16], [32, 0]);
        assert_eq!(m[18..20], [32, 0]);
        // Plain 16-bit mono at 16 kHz, a hands-free mic.
        let plain = [1, 0, 1, 0, 0x80, 0x3e, 0, 0, 0, 0x7d, 0, 0, 2, 0, 16, 0, 0, 0];
        let m = mix_format(&plain);
        assert_eq!(m.len(), 40);
        assert_eq!(format_rate(&m), Some(16_000));
        assert_eq!(m[8..14], [0, 0xfa, 0, 0, 4, 0]);
        assert_eq!(m[20], 4);
        assert_eq!(formats_at(&plain, 48_000).len(), 1);
        assert!(formats_at(&[], 48_000).is_empty());
    }
}
