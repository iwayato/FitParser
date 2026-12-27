// Prevents an additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{Runtime, plugin::TauriPlugin};

/// Opens web links (e.g. the map's attribution) in the system browser.
/// The webview would otherwise navigate away from the app, with no way back.
fn external_links<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("external-links")
        .on_navigation(|_, url| {
            let is_web = matches!(url.scheme(), "http" | "https");
            let is_app = matches!(url.host_str(), Some("localhost" | "tauri.localhost"));
            if !is_web || is_app {
                return true;
            }
            if let Err(error) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
                eprintln!("could not open {url}: {error}");
            }
            false
        })
        .build()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(external_links())
        .run(tauri::generate_context!())
        .expect("error while running the app");
}
