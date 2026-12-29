//! Sennheiser BTD 700: Gaming mode whenever the headphones connect.
//!
//! The BTD 700 is a USB dongle that plays to Bluetooth headphones. Its Gaming mode (low latency)
//! has to be picked in Sennheiser Dongle Control after every connect. With this on (Settings →
//! Audio devices, "btd700Gaming", off by default) Sleekmeeter does that.
//!
//! The dongle keeps its mode when the headphones disconnect. If they connect while it's still in
//! Gaming, it only gets the basic SBC codec, drops to Standard after 2 seconds and refuses
//! Gaming. Connecting in Standard gives it every codec, and Gaming then works. So while the
//! headphones are off, the dongle goes back to Standard, and to Gaming once they've connected.
//! A mode picked in Sennheiser's app stays until the headphones disconnect.
//!
//! It talks to the dongle over HID, with only the commands Sennheiser Dongle Control 1.0.5 sends
//! itself. Firmware updates use another report, which is never written here. Report 0x34, 64 bytes:
//!   PC → dongle   34 FE <command> <length> <arguments>
//!   dongle → PC   34 FF <command> <length> <data>       the answer to a command
//!   dongle → PC   34 FC <event> <length> <data>         something changed
//! Nothing is polled: the dongle says so itself when something changes.

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::time::{Duration, Instant};

const REPORT: u8 = 0x34;
const COMMAND: u8 = 0xFE;
const ANSWER: u8 = 0xFF;
const EVENT: u8 = 0xFC;

const GET_MODE: u8 = 0x01;
const SET_MODE: u8 = 0x02;
const GET_CODECS: u8 = 0x03;
const GET_LINK: u8 = 0x06;
const SET_CONNECTED: u8 = 0x14;

const MODE_CHANGED: u8 = 0x02;
const CODECS_CHANGED: u8 = 0x03;
const LINK_CHANGED: u8 = 0x0F;

const STANDARD: u8 = 0;
const GAMING: u8 = 1;
const BROADCAST: u8 = 2;

/// Link states: 0 in between (while the mode changes), 1 disconnected, 2 connected, 3 playing, 4 in a call.
const DISCONNECTED: u8 = 1;
const BT_CLASSIC: u8 = 1;
const APTX_ADAPTIVE: u8 = 1 << 2;

/// Headphones off this long before the dongle goes back to Standard.
const PARK: Duration = Duration::from_millis(1500);
/// A link that comes back this soon after a mode was picked by hand belongs to that choice.
const BY_HAND: Duration = Duration::from_secs(10);
/// The longest wait for the codec list after connecting, and the pause once it's there.
const CODECS: Duration = Duration::from_secs(3);
const SETTLE: Duration = Duration::from_secs(1);
/// How long the dongle gets to switch, and how long it then has to stay in Gaming.
const SWITCH: Duration = Duration::from_millis(2500);
const STAY: Duration = Duration::from_secs(6);
const TRIES: u32 = 3;
/// Reconnecting: the link goes down, up and down again before it settles.
const LINK_DOWN: Duration = Duration::from_millis(1500);
const LINK_UP: Duration = Duration::from_secs(20);
const RECONNECT_EVERY: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    /// Nothing to do until the dongle says something.
    Idle,
    /// Headphones off with the dongle in Gaming: back to Standard at this time.
    Park(Instant),
    /// Just connected: waiting for the codec list (`seen` once it's there).
    Settle { until: Instant, seen: bool },
    /// Asked for Gaming.
    Asked(Instant),
    /// In Gaming: making sure it stays.
    Stay(Instant),
    /// Reconnecting the headphones to get the full codec list.
    LinkDown(Instant),
    LinkUp { check: Instant, until: Instant },
}

/// Decides what to send, from what the dongle says and the time. Does no input or output itself.
#[derive(Debug)]
struct Machine {
    link: u8,
    mode: u8,
    transport: u8,
    connected_transport: u8,
    codecs: u8,
    was_up: bool,
    phase: Phase,
    tries: u32,
    /// Already asked for Standard since the headphones went off.
    parked: bool,
    /// Our own mode commands that weren't answered yet.
    ours: Vec<Instant>,
    by_hand: Option<Instant>,
    reconnected: Option<Instant>,
    send: Vec<(u8, Vec<u8>)>,
}

impl Machine {
    fn new() -> Self {
        Machine {
            link: 0,
            mode: STANDARD,
            transport: 0,
            connected_transport: 0,
            codecs: 0,
            was_up: false,
            phase: Phase::Idle,
            tries: 0,
            parked: false,
            ours: Vec::new(),
            by_hand: None,
            reconnected: None,
            // The link last: by the time it's known, so are the mode and codecs. Headphones that
            // are connected already count as just connected.
            send: vec![(GET_MODE, vec![]), (GET_CODECS, vec![]), (GET_LINK, vec![])],
        }
    }

    fn up(&self) -> bool {
        (2..=4).contains(&self.link)
    }

    /// When `tick` has something to do.
    fn deadline(&self) -> Option<Instant> {
        match self.phase {
            Phase::Idle => None,
            Phase::Park(t) | Phase::Asked(t) | Phase::Stay(t) | Phase::LinkDown(t) => Some(t),
            Phase::Settle { until, .. } => Some(until),
            Phase::LinkUp { check, .. } => Some(check),
        }
    }

    fn report(&mut self, r: &[u8], now: Instant) {
        if r.len() < 7 || r[0] != REPORT {
            return;
        }
        match (r[1], r[2]) {
            (ANSWER, GET_LINK) | (EVENT, LINK_CHANGED) => self.link = r[4],
            (ANSWER, GET_MODE) | (EVENT, MODE_CHANGED) => {
                self.mode = r[4];
                self.transport = r[5];
                if r[3] > 2 {
                    self.connected_transport = r[6];
                }
            }
            (ANSWER, GET_CODECS) | (EVENT, CODECS_CHANGED) => self.codecs = r[4],
            (ANSWER, SET_MODE) => {
                // Every program that has the dongle open gets every answer. One to a command we
                // didn't send is a click in Sennheiser's app.
                self.ours.retain(|t| now.duration_since(*t) < Duration::from_secs(3));
                if self.ours.is_empty() {
                    self.by_hand = Some(now);
                    self.parked = false;
                    self.phase = Phase::Idle;
                } else {
                    self.ours.remove(0);
                }
            }
            _ => return,
        }
        self.react(now);
    }

    fn react(&mut self, now: Instant) {
        let up = self.up();
        if up != self.was_up {
            self.was_up = up;
            if up {
                self.parked = false;
            } else {
                self.codecs = 0;
            }
            if !matches!(self.phase, Phase::LinkDown(_) | Phase::LinkUp { .. }) {
                self.phase = Phase::Idle;
                if up {
                    self.connected(now);
                }
            }
        }
        match self.phase {
            Phase::Settle { until, seen: false } if self.codecs != 0 => {
                self.phase = Phase::Settle { until: until.min(now + SETTLE), seen: true };
            }
            Phase::Asked(_) if self.mode == GAMING => self.phase = Phase::Stay(now + STAY),
            Phase::Stay(_) if self.mode != GAMING => self.decide(now),
            Phase::Idle if self.should_park() => {
                let at = now + PARK;
                self.phase = Phase::Park(self.by_hand.map_or(at, |t| at.max(t + BY_HAND)));
            }
            Phase::Park(_) if !self.should_park() => self.phase = Phase::Idle,
            _ => {}
        }
    }

    fn should_park(&self) -> bool {
        self.link == DISCONNECTED && self.mode == GAMING && !self.parked
    }

    fn connected(&mut self, now: Instant) {
        if self.by_hand.is_some_and(|t| now.duration_since(t) < BY_HAND) {
            log_info!("BTD 700: mode changed by hand, left alone");
            return;
        }
        self.settle(now);
    }

    fn settle(&mut self, now: Instant) {
        self.tries = 0;
        self.phase = Phase::Settle { until: now + CODECS, seen: false };
    }

    /// Something was due.
    fn tick(&mut self, now: Instant) {
        if !self.deadline().is_some_and(|t| t <= now) {
            return;
        }
        match self.phase {
            Phase::Idle => {}
            Phase::Park(_) => {
                self.parked = true;
                self.phase = Phase::Idle;
                self.set_mode(STANDARD, now);
                log_info!("BTD 700: headphones off, back to Standard until they connect");
            }
            Phase::Settle { .. } => self.decide(now),
            Phase::Asked(_) => {
                let recently = self
                    .reconnected
                    .is_some_and(|t| now.duration_since(t) < RECONNECT_EVERY);
                if self.gaming_possible() || recently {
                    self.decide(now);
                } else {
                    log_info!("BTD 700: connected without aptX Adaptive, reconnecting once");
                    self.reconnected = Some(now);
                    self.send.push((SET_CONNECTED, vec![0]));
                    self.phase = Phase::LinkDown(now + LINK_DOWN);
                }
            }
            Phase::Stay(_) => {
                log_info!("BTD 700: headphones connected, in Gaming mode");
                self.phase = Phase::Idle;
            }
            Phase::LinkDown(_) => {
                self.send.push((SET_CONNECTED, vec![1]));
                self.phase = Phase::LinkUp { check: now + SETTLE, until: now + LINK_UP };
            }
            Phase::LinkUp { until, .. } => {
                if self.up() {
                    self.settle(now);
                    self.react(now);
                } else if now >= until {
                    log_warn!("BTD 700: the headphones didn't come back after reconnecting");
                    self.phase = Phase::Idle;
                } else {
                    self.phase = Phase::LinkUp { check: now + SETTLE, until };
                }
            }
        }
    }

    fn decide(&mut self, now: Instant) {
        self.phase = match self.mode {
            GAMING => Phase::Stay(now + STAY),
            BROADCAST => Phase::Idle,
            _ if self.tries < TRIES => {
                self.tries += 1;
                self.set_mode(GAMING, now);
                Phase::Asked(now + SWITCH)
            }
            _ => {
                log_warn!("BTD 700: Gaming mode refused (codecs {:02X})", self.codecs);
                Phase::Idle
            }
        };
    }

    /// Keeps the transport (BT Classic, LE Audio or both), like Sennheiser's app.
    fn set_mode(&mut self, mode: u8, now: Instant) {
        self.ours.push(now);
        self.send.push((SET_MODE, vec![mode, self.transport]));
    }

    /// Sennheiser's own rule: over BT Classic, Gaming needs aptX Adaptive.
    fn gaming_possible(&self) -> bool {
        self.connected_transport != BT_CLASSIC || self.codecs & APTX_ADAPTIVE != 0
    }
}

/// What the dongle said last about its link, 0 without a dongle or while nothing watches it.
static LINK: AtomicU8 = AtomicU8::new(0);

static PLUGGED_IN: AtomicBool = AtomicBool::new(false);

/// Is there a dongle? Known while Gaming mode or the battery is on, as below.
pub fn plugged_in() -> bool {
    PLUGGED_IN.load(Ordering::Relaxed)
}

/// Are headphones connected to the dongle? Known while Gaming mode or their battery is on.
pub fn connected() -> bool {
    (2..=4).contains(&LINK.load(Ordering::Relaxed))
}

/// What the dongle is watched for.
#[derive(Clone, Copy, PartialEq)]
enum Job {
    Nothing,
    /// Only whether headphones are connected, for their battery. Nothing is changed.
    Link,
    Gaming,
}

/// Settings were saved: look whether this was switched on or off (called by `settings::changed`).
pub fn wake() {
    #[cfg(windows)]
    hid::wake();
}

#[cfg(windows)]
pub fn spawn(app: tauri::AppHandle) {
    use crate::LockExt;
    use tauri::Manager;
    std::thread::spawn(move || {
        let job = || {
            let state = app.state::<crate::Settings>();
            let s = state.0.locked();
            match (crate::settings::flag(&s, "btd700Gaming"), crate::settings::flag(&s, "btd700Battery")) {
                (true, _) => Job::Gaming,
                (_, true) => Job::Link,
                _ => Job::Nothing,
            }
        };
        let mut devices = crate::devnotify::now();
        loop {
            if job() == Job::Nothing {
                hid::sleep();
                continue;
            }
            if let Some(port) = hid::Port::open() {
                log_info!("BTD 700: dongle found");
                PLUGGED_IN.store(true, Ordering::Relaxed);
                watch(port, &job);
                PLUGGED_IN.store(false, Ordering::Relaxed);
                LINK.store(0, Ordering::Relaxed);
            } else {
                // Plugging the dongle in adds a sound device, which wakes this.
                crate::devnotify::wait(&mut devices, Duration::from_secs(30), Duration::from_secs(10));
            }
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}

#[cfg(not(windows))]
pub fn spawn(_: tauri::AppHandle) {}

/// Runs until the dongle is unplugged or `job` changes.
#[cfg(windows)]
fn watch(mut port: hid::Port, job: &dyn Fn() -> Job) {
    let mut m = Machine::new();
    let doing = job();
    if doing == Job::Link {
        m.send = vec![(GET_LINK, vec![])];
    }
    loop {
        for (command, args) in std::mem::take(&mut m.send) {
            if !port.write(command, &args) {
                return;
            }
        }
        let left = m.deadline().map(|t| t.saturating_duration_since(Instant::now()));
        match port.wait(left) {
            hid::Got::Report(r) => {
                m.report(&r, Instant::now());
                LINK.store(m.link, Ordering::Relaxed);
            }
            hid::Got::Woken if job() != doing => return,
            hid::Got::Woken | hid::Got::Nothing => {}
            hid::Got::Gone => {
                log_info!("BTD 700: dongle unplugged");
                return;
            }
        }
        if doing == Job::Link {
            m.phase = Phase::Idle; // only listening: it never gets to change the mode
        }
        m.tick(Instant::now());
    }
}

#[cfg(windows)]
mod hid {
    use super::{COMMAND, REPORT};
    use std::sync::OnceLock;
    use std::time::Duration;
    use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
        SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW,
        SetupDiGetDeviceInterfaceDetailW, DIGCF_DEVICEINTERFACE, DIGCF_PRESENT,
        SP_DEVICE_INTERFACE_DATA, SP_DEVICE_INTERFACE_DETAIL_DATA_W,
    };
    use windows_sys::Win32::Devices::HumanInterfaceDevice::{
        HidD_FreePreparsedData, HidD_GetHidGuid, HidD_GetPreparsedData, HidP_GetCaps, HIDP_CAPS,
        HIDP_STATUS_SUCCESS,
    };
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_IO_PENDING, GENERIC_READ, GENERIC_WRITE, HANDLE,
        INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, ReadFile, WriteFile, FILE_FLAG_OVERLAPPED, FILE_SHARE_READ, FILE_SHARE_WRITE,
        OPEN_EXISTING,
    };
    use windows_sys::Win32::System::Threading::{
        CreateEventW, SetEvent, WaitForMultipleObjects, WaitForSingleObject, INFINITE,
    };
    use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};

    const IDS: &str = "vid_3542&pid_3001";
    const USAGE_PAGE: u16 = 0xFFA2;

    fn event(manual: bool) -> HANDLE {
        unsafe { CreateEventW(std::ptr::null(), manual as i32, 0, std::ptr::null()) }
    }

    fn bell() -> HANDLE {
        static BELL: OnceLock<usize> = OnceLock::new();
        *BELL.get_or_init(|| event(false) as usize) as HANDLE
    }

    pub fn wake() {
        unsafe { SetEvent(bell()) };
    }

    /// Until the next `wake`.
    pub fn sleep() {
        unsafe { WaitForSingleObject(bell(), INFINITE) };
    }

    pub enum Got {
        Report(Vec<u8>),
        Woken,
        Nothing,
        Gone,
    }

    /// The dongle's command channel. Shared, so Sennheiser's app works at the same time.
    pub struct Port {
        file: HANDLE,
        // Windows writes to these while a read is pending, so they have a fixed address.
        read: Box<OVERLAPPED>,
        buffer: Box<[u8]>,
        pending: bool,
        output: usize,
    }

    impl Port {
        pub fn open() -> Option<Port> {
            paths().into_iter().find_map(|p| Port::at(&p))
        }

        fn at(path: &[u16]) -> Option<Port> {
            unsafe {
                let file = CreateFileW(
                    path.as_ptr(),
                    GENERIC_READ | GENERIC_WRITE,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    FILE_FLAG_OVERLAPPED,
                    std::ptr::null_mut(),
                );
                if file == INVALID_HANDLE_VALUE {
                    return None;
                }
                let mut caps: HIDP_CAPS = std::mem::zeroed();
                let mut data = std::mem::zeroed();
                let known = HidD_GetPreparsedData(file, &mut data) != 0 && {
                    let ok = HidP_GetCaps(data, &mut caps) == HIDP_STATUS_SUCCESS;
                    HidD_FreePreparsedData(data);
                    ok
                };
                // The dongle has several HID collections; this is the one for commands.
                if !known
                    || caps.UsagePage != USAGE_PAGE
                    || caps.Usage != 1
                    || caps.OutputReportByteLength < 8
                    || caps.InputReportByteLength < 8
                {
                    CloseHandle(file);
                    return None;
                }
                let mut read: Box<OVERLAPPED> = Box::new(std::mem::zeroed());
                read.hEvent = event(true);
                Some(Port {
                    file,
                    read,
                    buffer: vec![0; caps.InputReportByteLength as usize].into(),
                    pending: false,
                    output: caps.OutputReportByteLength as usize,
                })
            }
        }

        pub fn write(&mut self, command: u8, args: &[u8]) -> bool {
            let mut r = vec![0u8; self.output];
            r[..4].copy_from_slice(&[REPORT, COMMAND, command, args.len() as u8]);
            r[4..4 + args.len()].copy_from_slice(args);
            unsafe {
                let mut o: OVERLAPPED = std::mem::zeroed();
                o.hEvent = event(true);
                let mut n = 0;
                let started = WriteFile(self.file, r.as_ptr(), r.len() as u32, std::ptr::null_mut(), &mut o) != 0
                    || GetLastError() == ERROR_IO_PENDING;
                if started && WaitForSingleObject(o.hEvent, 2000) != WAIT_OBJECT_0 {
                    CancelIoEx(self.file, &o);
                }
                // Waits for the write (or its cancelling) to finish: Windows uses `r` and `o` until then.
                let ok = started && GetOverlappedResult(self.file, &o, &mut n, 1) != 0;
                CloseHandle(o.hEvent);
                ok
            }
        }

        /// The next report, a `wake`, or nothing once `limit` has passed (None: no limit).
        pub fn wait(&mut self, limit: Option<Duration>) -> Got {
            unsafe {
                if !self.pending {
                    let (buffer, length) = (self.buffer.as_mut_ptr(), self.buffer.len() as u32);
                    if ReadFile(self.file, buffer, length, std::ptr::null_mut(), &mut *self.read) == 0
                        && GetLastError() != ERROR_IO_PENDING
                    {
                        return Got::Gone;
                    }
                    self.pending = true;
                }
                // Rounded up, so a wait never ends just before the time it was for.
                let ms = limit.map_or(INFINITE, |d| (d.as_millis() as u32).saturating_add(1));
                let handles = [self.read.hEvent, bell()];
                match WaitForMultipleObjects(2, handles.as_ptr(), 0, ms) {
                    WAIT_OBJECT_0 => {
                        self.pending = false;
                        let mut n = 0;
                        if GetOverlappedResult(self.file, &*self.read, &mut n, 0) == 0 {
                            return Got::Gone;
                        }
                        Got::Report(self.buffer[..n as usize].to_vec())
                    }
                    WAIT_TIMEOUT => Got::Nothing,
                    w if w == WAIT_OBJECT_0 + 1 => Got::Woken,
                    _ => Got::Gone,
                }
            }
        }
    }

    impl Drop for Port {
        fn drop(&mut self) {
            unsafe {
                if self.pending {
                    let mut n = 0;
                    CancelIoEx(self.file, &*self.read);
                    GetOverlappedResult(self.file, &*self.read, &mut n, 1);
                }
                CloseHandle(self.read.hEvent);
                CloseHandle(self.file);
            }
        }
    }

    /// The HID device paths that belong to a BTD 700, ending in a zero.
    fn paths() -> Vec<Vec<u16>> {
        let mut out = Vec::new();
        unsafe {
            let mut class = std::mem::zeroed();
            HidD_GetHidGuid(&mut class);
            let set = SetupDiGetClassDevsW(
                &class,
                std::ptr::null(),
                std::ptr::null_mut(),
                DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
            );
            if set as isize == -1 {
                return out;
            }
            let mut item: SP_DEVICE_INTERFACE_DATA = std::mem::zeroed();
            item.cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DATA>() as u32;
            let mut i = 0;
            while SetupDiEnumDeviceInterfaces(set, std::ptr::null(), &class, i, &mut item) != 0 {
                i += 1;
                let mut bytes = 0;
                SetupDiGetDeviceInterfaceDetailW(set, &item, std::ptr::null_mut(), 0, &mut bytes, std::ptr::null_mut());
                if bytes < 8 {
                    continue;
                }
                // u64s, so the struct at the start is aligned. The path follows its 4-byte size.
                let mut memory = vec![0u64; (bytes as usize).div_ceil(8)];
                let detail = memory.as_mut_ptr() as *mut SP_DEVICE_INTERFACE_DETAIL_DATA_W;
                (*detail).cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;
                if SetupDiGetDeviceInterfaceDetailW(set, &item, detail, bytes, std::ptr::null_mut(), std::ptr::null_mut()) == 0 {
                    continue;
                }
                let text = std::slice::from_raw_parts((memory.as_ptr() as *const u16).add(2), (bytes as usize - 4) / 2);
                let end = text.iter().position(|c| *c == 0).unwrap_or(text.len());
                if String::from_utf16_lossy(&text[..end]).to_lowercase().contains(IDS) {
                    out.push(text[..end].iter().copied().chain([0]).collect());
                }
            }
            SetupDiDestroyDeviceInfoList(set);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Plays what a dongle says to the machine, with the time in between.
    struct Desk {
        m: Machine,
        start: Instant,
        now: Instant,
    }

    impl Desk {
        fn new() -> Self {
            let now = Instant::now();
            Desk { m: Machine::new(), start: now, now }
        }

        /// Lets time pass until `ms` after the start, doing what's due on the way.
        fn until(&mut self, ms: u64) {
            let end = self.start + Duration::from_millis(ms);
            while let Some(t) = self.m.deadline().filter(|t| *t <= end) {
                self.now = self.now.max(t);
                self.m.tick(self.now);
            }
            self.now = end;
        }

        /// The dongle says this at `ms` ("FC 0F 01 01", without the report number).
        fn says(&mut self, ms: u64, hex: &str) {
            self.until(ms);
            let mut r = vec![REPORT];
            r.extend(hex.split(' ').map(|b| u8::from_str_radix(b, 16).unwrap()));
            r.resize(64, 0);
            self.m.report(&r, self.now);
        }

        /// What was sent since last asked.
        fn sent(&mut self) -> Vec<(u8, Vec<u8>)> {
            std::mem::take(&mut self.m.send)
        }
    }

    const TO_GAMING: (u8, [u8; 2]) = (SET_MODE, [GAMING, 3]);
    const TO_STANDARD: (u8, [u8; 2]) = (SET_MODE, [STANDARD, 3]);
    fn one(c: (u8, [u8; 2])) -> Vec<(u8, Vec<u8>)> {
        vec![(c.0, c.1.to_vec())]
    }

    /// Connected and in Gaming at 0 ms, settled by 10 s.
    fn in_gaming() -> Desk {
        let mut d = Desk::new();
        assert_eq!(d.sent(), vec![(GET_MODE, vec![]), (GET_CODECS, vec![]), (GET_LINK, vec![])]);
        d.says(0, "FF 01 03 01 03 01");
        d.says(0, "FF 03 01 04");
        d.says(0, "FF 06 01 03");
        d.until(10_000);
        assert_eq!(d.sent(), vec![], "already in Gaming: nothing to do");
        assert_eq!(d.m.phase, Phase::Idle);
        d
    }

    #[test]
    fn headphones_off_and_on_ends_in_gaming() {
        // As recorded from a real dongle on 2026-12-23.
        let mut d = in_gaming();
        d.says(20_000, "FC 0F 01 01");
        d.until(21_400);
        assert_eq!(d.sent(), vec![], "not at once: it may be a short dropout");
        d.until(21_600);
        assert_eq!(d.sent(), one(TO_STANDARD));
        d.says(21_602, "FF 02 01 00");
        d.says(21_612, "FC 02 03 00 03 00");
        d.says(21_618, "FC 0F 01 00");
        d.says(40_000, "FC 0F 01 01");
        d.says(42_500, "FC 0F 01 02");
        d.says(42_502, "FC 02 03 00 03 01");
        d.says(43_300, "FC 03 01 0F");
        d.says(43_500, "FC 0F 01 03");
        assert_eq!(d.sent(), vec![], "waits for the codecs");
        d.until(44_400);
        assert_eq!(d.sent(), one(TO_GAMING));
        d.says(44_402, "FF 02 01 00");
        d.says(44_430, "FC 02 03 01 03 01");
        d.until(60_000);
        assert_eq!(d.sent(), vec![], "once is enough");
        assert_eq!(d.m.phase, Phase::Idle);
    }

    #[test]
    fn a_mode_picked_by_hand_stays() {
        let mut d = in_gaming();
        // Standard clicked in Sennheiser's app: the link never goes down.
        d.says(20_000, "FF 02 01 00");
        d.says(20_010, "FC 02 03 00 03 01");
        d.says(20_030, "FC 0F 01 02");
        d.says(20_400, "FC 0F 01 03");
        d.until(60_000);
        assert_eq!(d.sent(), vec![]);
        // Broadcast and back to Standard: this time it does.
        d.says(61_000, "FF 02 01 00");
        d.says(61_010, "FC 02 03 02 02 01");
        d.says(61_020, "FC 0F 01 01");
        d.says(80_000, "FF 02 01 00");
        d.says(80_010, "FC 02 03 00 03 00");
        d.says(80_020, "FC 0F 01 00");
        d.says(80_800, "FC 0F 01 02");
        d.says(81_200, "FC 03 01 0F");
        d.until(120_000);
        assert_eq!(d.sent(), vec![]);
        // Off and on again: back to Gaming.
        d.says(121_000, "FC 0F 01 01");
        d.says(130_000, "FC 0F 01 02");
        d.says(130_800, "FC 03 01 0F");
        d.until(132_000);
        assert_eq!(d.sent(), one(TO_GAMING));
    }

    #[test]
    fn gaming_picked_after_broadcast_isnt_parked() {
        let mut d = in_gaming();
        d.says(20_000, "FF 02 01 00");
        d.says(20_010, "FC 02 03 01 03 00");
        d.says(20_020, "FC 0F 01 01");
        d.says(24_000, "FC 0F 01 02");
        d.until(60_000);
        assert_eq!(d.sent(), vec![]);
    }

    #[test]
    fn only_the_basic_codec_reconnects_once() {
        // Connected while the dongle was still in Gaming, before Sleekmeeter was there.
        let mut d = Desk::new();
        d.sent();
        d.says(0, "FF 01 03 00 03 01");
        d.says(0, "FF 03 01 01");
        d.says(0, "FF 06 01 03");
        d.until(1_100);
        assert_eq!(d.sent(), one(TO_GAMING));
        d.says(1_102, "FF 02 01 00");
        d.says(1_105, "FC 02 03 00 03 01");
        d.until(3_600);
        assert_eq!(d.sent(), vec![(SET_CONNECTED, vec![0])]);
        d.says(3_610, "FF 14 01 00");
        d.says(3_615, "FC 0F 01 01");
        // The dongle brings the link back by itself for a moment.
        d.says(3_870, "FC 0F 01 02");
        d.says(4_200, "FC 0F 01 01");
        assert_eq!(d.sent(), vec![]);
        d.until(5_200);
        assert_eq!(d.sent(), vec![(SET_CONNECTED, vec![1])]);
        d.says(6_000, "FC 0F 01 02");
        d.says(6_050, "FC 02 03 00 03 01");
        d.says(6_350, "FC 03 01 0F");
        d.until(8_000);
        assert_eq!(d.sent(), one(TO_GAMING));
        d.says(8_002, "FF 02 01 00");
        d.says(8_010, "FC 02 03 01 03 01");
        d.until(60_000);
        assert_eq!(d.sent(), vec![]);
    }

    #[test]
    fn gives_up_on_headphones_without_aptx_adaptive() {
        let mut d = Desk::new();
        d.sent();
        d.says(0, "FF 01 03 00 03 01");
        d.says(0, "FF 03 01 01");
        d.says(0, "FF 06 01 03");
        d.until(3_700);
        d.says(3_750, "FC 0F 01 01");
        d.says(6_000, "FC 0F 01 02");
        d.says(6_350, "FC 03 01 01");
        d.until(59_000);
        let sent = d.sent();
        let count = |c: u8| sent.iter().filter(|s| s.0 == c).count();
        assert_eq!(count(SET_CONNECTED), 2, "disconnected and connected once");
        assert_eq!(count(SET_MODE), 1 + TRIES as usize);
        assert_eq!(d.m.phase, Phase::Idle);
    }

    #[test]
    fn a_dongle_that_stays_in_gaming_is_asked_once() {
        let mut d = in_gaming();
        d.says(20_000, "FC 0F 01 01");
        d.until(22_000);
        d.says(22_001, "FF 02 01 00");
        d.says(30_000, "FF 01 03 01 03 00");
        d.until(60_000);
        assert_eq!(d.sent(), one(TO_STANDARD));
    }

    #[test]
    fn ignores_other_reports() {
        let mut d = Desk::new();
        d.m.report(&[], d.now);
        d.m.report(&[3, 1, 2, 3, 4, 5, 6, 7], d.now);
        d.m.report(&[REPORT, EVENT, LINK_CHANGED], d.now);
        assert_eq!(d.m.phase, Phase::Idle);
    }

    /// With a real dongle: `BTD700_SECONDS=120 cargo test --release btd700_live -- --ignored`.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn btd700_live() {
        let seconds = std::env::var("BTD700_SECONDS").ok().and_then(|s| s.parse().ok()).unwrap_or(60);
        let end = Instant::now() + Duration::from_secs(seconds);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(seconds));
            wake();
        });
        let port = hid::Port::open().expect("no BTD 700 plugged in");
        watch(port, &|| if Instant::now() < end { Job::Gaming } else { Job::Nothing });
    }

    /// The headphones' battery, with the times of everything on the way. Start it, then switch the
    /// headphones off and on: `cargo test --release btd700_battery_live -- --ignored --nocapture`
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn btd700_battery_live() {
        let seconds = std::env::var("BTD700_SECONDS").ok().and_then(|s| s.parse().ok()).unwrap_or(60);
        let start = Instant::now();
        let at = move || format!("{:7.2} s", start.elapsed().as_secs_f32());
        std::thread::spawn(move || {
            let Some(mut port) = hid::Port::open() else { return println!("no BTD 700 plugged in") };
            port.write(GET_LINK, &[]);
            loop {
                match port.wait(None) {
                    hid::Got::Report(r) if matches!((r[1], r[2]), (ANSWER, GET_LINK) | (EVENT, LINK_CHANGED)) => {
                        println!("{} link {}", at(), r[4])
                    }
                    hid::Got::Gone => return,
                    _ => {}
                }
            }
        });
        let (_ears, heard) = crate::lebattery::Ears::open().expect("Bluetooth is off or missing");
        println!("{} listening", at());
        let (mut count, mut good) = (0, 0);
        while let Some(left) = Duration::from_secs(seconds).checked_sub(start.elapsed()) {
            let Ok(h) = heard.recv_timeout(left) else { break };
            count += 1;
            // A number for the device, not its address.
            let device = h.address % 997;
            println!("{} heard device {device} {} dBm (#{count})", at(), h.signal);
            if !h.near() {
                continue;
            }
            println!("{} battery {:?}", at(), crate::lebattery::read(&h).inspect(|_| good += 1));
            if good == 3 {
                break;
            }
        }
        println!("{} done: heard {count}, read {good}", at());
    }
}
