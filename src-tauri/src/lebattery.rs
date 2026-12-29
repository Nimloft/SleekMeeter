//! The battery of Sennheiser headphones that play through a BTD 700 dongle.
//!
//! The dongle doesn't say it, but the headphones offer Bluetooth's standard Battery Service over
//! LE, which this PC's own Bluetooth can read without pairing. Some only say they're there from
//! when they're switched on until sound plays, so listening starts before that. Off unless ticked
//! in Settings → Audio devices ("btd700Battery").

use crate::{btbattery, btd700, LockExt, Settings};
use std::collections::HashMap;
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use windows::core::{Result, GUID};
use windows::Devices::Bluetooth::Advertisement::{
    BluetoothLEAdvertisementReceivedEventArgs, BluetoothLEAdvertisementWatcher,
    BluetoothLEScanningMode,
};
use windows::Devices::Bluetooth::GenericAttributeProfile::GattCommunicationStatus;
use windows::Devices::Bluetooth::{BluetoothAddressType, BluetoothCacheMode, BluetoothLEDevice};
use windows::Foundation::TypedEventHandler;
use windows::Storage::Streams::{DataReader, IBuffer};

/// Bluetooth's short service numbers as full ids.
const fn uuid(short: u16) -> GUID {
    GUID::from_u128(((short as u128) << 96) | 0x0000_0000_0000_1000_8000_0080_5f9b_34fb)
}
/// What Sennheiser (Sonova) headphones advertise.
const SENNHEISER: u16 = 0xFCFE;
const BATTERY_SERVICE: GUID = uuid(0x180F);
const BATTERY_LEVEL: GUID = uuid(0x2A19);

/// Headphones that were heard.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Heard {
    pub address: u64,
    pub kind: BluetoothAddressType,
    pub signal: i16,
}

/// Weaker than this is someone else's, in another room or next door: never connected to.
const NEAR: i16 = -80;

impl Heard {
    pub fn near(&self) -> bool {
        self.signal >= NEAR
    }
}

fn bytes(b: &IBuffer) -> Result<Vec<u8>> {
    let mut out = vec![0; b.Length()? as usize];
    DataReader::FromBuffer(b)?.ReadBytes(&mut out)?;
    Ok(out)
}

/// Is this an advertisement of Sennheiser headphones?
fn sennheiser(e: &BluetoothLEAdvertisementReceivedEventArgs) -> Result<bool> {
    let ad = e.Advertisement()?;
    if ad.ServiceUuids()?.into_iter().any(|u| u == uuid(SENNHEISER)) {
        return Ok(true);
    }
    // Or as service data (type 0x16), which starts with the service's number.
    for s in ad.DataSections()? {
        if s.DataType()? == 0x16 && bytes(&s.Data()?)?.starts_with(&SENNHEISER.to_le_bytes()) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Listens until dropped.
pub struct Ears(BluetoothLEAdvertisementWatcher);

impl Ears {
    pub fn open() -> Result<(Ears, Receiver<Heard>)> {
        let (tx, rx) = channel();
        let w = BluetoothLEAdvertisementWatcher::new()?;
        w.SetScanningMode(BluetoothLEScanningMode::Passive)?;
        w.Received(&TypedEventHandler::new(
            move |_, e: &Option<BluetoothLEAdvertisementReceivedEventArgs>| {
                if let Some(e) = e {
                    if sennheiser(e).unwrap_or(false) {
                        let _ = tx.send(Heard {
                            address: e.BluetoothAddress()?,
                            kind: e.BluetoothAddressType()?,
                            signal: e.RawSignalStrengthInDBm()?,
                        });
                    }
                }
                Ok(())
            },
        ))?;
        w.Start()?;
        Ok((Ears(w), rx))
    }
}

impl Drop for Ears {
    fn drop(&mut self) {
        let _ = self.0.Stop();
    }
}

/// Connect for a moment and read the battery, 0 to 100. Can take several seconds.
pub fn read(h: &Heard) -> std::result::Result<u8, String> {
    let text = |e: windows::core::Error| e.message();
    let device = BluetoothLEDevice::FromBluetoothAddressWithBluetoothAddressTypeAsync(h.address, h.kind)
        .and_then(|o| o.get())
        .map_err(text)?;
    let level = (|| {
        let found = device
            .GetGattServicesForUuidWithCacheModeAsync(BATTERY_SERVICE, BluetoothCacheMode::Uncached)?
            .get()?;
        if found.Status()? != GattCommunicationStatus::Success {
            return Ok(Err(format!("no answer ({:?})", found.Status()?)));
        }
        for service in found.Services()? {
            let list = service
                .GetCharacteristicsForUuidWithCacheModeAsync(BATTERY_LEVEL, BluetoothCacheMode::Uncached)?
                .get()?;
            let mut level = None;
            if list.Status()? == GattCommunicationStatus::Success {
                for c in list.Characteristics()? {
                    let r = c.ReadValueWithCacheModeAsync(BluetoothCacheMode::Uncached)?.get()?;
                    if r.Status()? == GattCommunicationStatus::Success {
                        level = bytes(&r.Value()?)?.first().copied().filter(|p| *p <= 100);
                    }
                }
            }
            let _ = service.Close();
            if let Some(p) = level {
                return Ok(Ok(p));
            }
        }
        Ok(Err("it didn't say".to_string()))
    })()
    .map_err(text);
    let _ = device.Close(); // ends the connection
    level?
}

/// Read again this long after it worked.
const AGAIN: Duration = Duration::from_secs(600);
/// Headphones that stopped answering: their last level goes after this.
const STALE: Duration = Duration::from_secs(3600);
/// How long to listen at a time, and how long after the first are heard for nearer ones.
const LISTEN: Duration = Duration::from_secs(15);
const NEARER: Duration = Duration::from_millis(1500);

/// The wait after `failed` tries in a row.
fn pause(failed: u32) -> Duration {
    Duration::from_secs((5 << failed.min(6)).min(300))
}

/// The nearest headphones, by how strongly they're heard. None that are in another room.
fn nearest(heard: impl IntoIterator<Item = Heard>) -> Option<Heard> {
    let mut best: HashMap<u64, Heard> = HashMap::new();
    for h in heard.into_iter().filter(|h| h.near()) {
        let b = best.entry(h.address).or_insert(h);
        if h.signal > b.signal {
            *b = h;
        }
    }
    best.into_values().max_by_key(|h| h.signal)
}

/// Listen for headphones nearby and read them.
fn look() -> std::result::Result<Option<u8>, String> {
    let (_ears, heard) = Ears::open().map_err(|e| e.message())?;
    let end = Instant::now() + LISTEN;
    while let Some(left) = end.checked_duration_since(Instant::now()) {
        let Ok(first) = heard.recv_timeout(left) else { break };
        if !first.near() {
            continue;
        }
        std::thread::sleep(NEARER);
        if let Some(h) = nearest(std::iter::once(first).chain(heard.try_iter())) {
            return read(&h).map(Some);
        }
    }
    Ok(None)
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last: Option<(u8, Instant)> = None;
        let (mut was_up, mut failed, mut warned) = (false, 0, 0);
        let mut next = Instant::now();
        let mut said = String::new();
        loop {
            let mut gen = crate::settings::generation();
            if !crate::settings::flag(&app.state::<Settings>().0.locked(), "btd700Battery") {
                last = None;
                btbattery::dongle(&app, None, &mut warned);
                crate::settings::wait_changed(&mut gen, Duration::from_secs(600));
                (next, failed) = (Instant::now(), 0);
                continue;
            }
            let up = btd700::connected();
            if up != was_up {
                was_up = up;
                if !up {
                    last = None;
                }
                (next, failed) = (Instant::now(), 0);
            }
            last = last.filter(|(_, at)| at.elapsed() < STALE);
            btbattery::dongle(&app, last.map(|l| l.0).filter(|_| up), &mut warned);
            if Instant::now() < next || !btd700::plugged_in() {
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
            match look() {
                Ok(Some(p)) => {
                    last = Some((p, Instant::now()));
                    (next, failed) = (Instant::now() + AGAIN, 0);
                    said.clear();
                }
                // Switched off, and some are only there for a moment after that: keep listening.
                Ok(None) if !up => std::thread::sleep(Duration::from_millis(200)),
                other => {
                    let e = other.err().unwrap_or_else(|| "no headphones heard nearby".into());
                    if e != said {
                        log_info!("BTD 700: headphones' battery not read: {e}");
                    }
                    said = e;
                    failed += 1;
                    next = Instant::now() + pause(failed);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_nearest_headphones_are_read_and_never_a_neighbours() {
        let h = |address, signal| Heard { address, kind: BluetoothAddressType::Random, signal };
        assert_eq!(nearest([h(1, -70), h(2, -60), h(1, -50), h(3, -97)]).map(|h| h.address), Some(1));
        assert_eq!(nearest([h(3, -97), h(4, -127)]), None);
        assert_eq!([1, 3, 9].map(|n| pause(n).as_secs()), [10, 40, 300]);
    }

    /// How well this PC hears Bluetooth LE at all: `cargo test signals_here -- --ignored --nocapture`.
    /// Something in the same room is around -40 to -75 dBm. Nothing above -85 means no aerial.
    #[test]
    #[ignore]
    fn signals_here() {
        let (tx, rx) = channel();
        let w = BluetoothLEAdvertisementWatcher::new().unwrap();
        w.Received(&TypedEventHandler::new(
            move |_, e: &Option<BluetoothLEAdvertisementReceivedEventArgs>| {
                if let Some(e) = e {
                    let _ = tx.send((e.BluetoothAddress()?, e.RawSignalStrengthInDBm()?));
                }
                Ok(())
            },
        ))
        .unwrap();
        w.Start().unwrap();
        std::thread::sleep(Duration::from_secs(20));
        w.Stop().unwrap();
        let mut best = HashMap::new();
        for (a, dbm) in rx.try_iter() {
            let b = best.entry(a).or_insert(dbm);
            *b = dbm.max(*b);
        }
        let mut all: Vec<i16> = best.into_values().collect();
        all.sort_unstable_by(|a, b| b.cmp(a));
        println!("{} devices, strongest first: {all:?}", all.len());
    }
}
