//! Atualização automática pelo GitHub Releases (tauri-plugin-updater).
//!
//! O app consulta o `latest.json` da release mais recente publicada. O instalador novo só
//! é aceito se vier assinado com a chave do projeto (a pública fica no tauri.conf.json;
//! a privada é o segredo TAURI_SIGNING_PRIVATE_KEY do GitHub Actions).

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    current: String,
    notes: Option<String>,
}

/// Há versão nova? `None` quando o app já está na mais recente.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    Ok(update.map(|u| UpdateInfo {
        version: u.version.clone(),
        current: u.current_version.clone(),
        notes: u.body.clone(),
    }))
}

/// Baixa, confere a assinatura, instala e reinicia o app.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Não há versão nova.".to_string())?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}
