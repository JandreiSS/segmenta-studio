//! Segmenta Studio para desktop: o mesmo app da web (build do Expo) numa janela nativa
//! leve (WebView do sistema), mais a IA local, que só é baixada quando alguém pede.

mod ai;
mod update;

use tauri::Manager;

#[tauri::command]
fn desktop_info() -> serde_json::Value {
    serde_json::json!({
        "platform": std::env::consts::OS,
        "version": env!("CARGO_PKG_VERSION"),
        "aiPackVersion": ai::PACK_VERSION,
    })
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ai::SharedAi::default())
        .invoke_handler(tauri::generate_handler![
            desktop_info,
            ai::ai_info,
            ai::ai_install,
            ai::ai_start,
            ai::ai_uninstall,
            update::update_check,
            update::update_install
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Segmenta Studio")
        .run(|app, event| {
            // Ao fechar o app, o serviço de IA fecha junto.
            if let tauri::RunEvent::Exit = event {
                let state = app.state::<ai::SharedAi>();
                tauri::async_runtime::block_on(ai::stop(&state));
            }
        });
}
