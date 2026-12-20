/// Nimloft publishes Sleekmeeter, and the exe's CompanyName comes from `bundle.publisher`.
/// tauri.conf.json keeps that at "Sleekmeeter" because the per-user installer also uses it as the
/// registry key (Software\Sleekmeeter\Sleekmeeter) where an update finds the installed copy, and
/// changing that key would break updates. So only this build step sees "Nimloft". The installer
/// shows it as the publisher through installer-hooks.nsh, the MSI through tauri.msi.conf.json.
const PUBLISHER: &str = "Nimloft";

fn main() {
    println!("cargo:rerun-if-env-changed=SLEEKMEETER_BUILD_ID");
    let id = std::env::var("SLEEKMEETER_BUILD_ID").unwrap_or_else(|_| {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        format!("{:x}", now.as_nanos())
    });
    println!("cargo:rustc-env=SLEEKMEETER_BUILD_ID={id}");
    set_publisher();
    tauri_build::build()
}

/// Adds the publisher to the config tauri-build merges in (TAURI_CONFIG), keeping anything already there.
fn set_publisher() {
    let mut config: serde_json::Value = std::env::var("TAURI_CONFIG")
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}));
    let bundle = config
        .as_object_mut()
        .unwrap()
        .entry("bundle")
        .or_insert_with(|| serde_json::json!({}));
    if let Some(bundle) = bundle.as_object_mut() {
        bundle.insert("publisher".into(), PUBLISHER.into());
    }
    std::env::set_var("TAURI_CONFIG", config.to_string());
}
