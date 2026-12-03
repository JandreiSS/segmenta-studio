//! Pacote de IA sob demanda.
//!
//! O instalador do app não traz a IA. Quando a pessoa pede, o app baixa o pacote
//! (Python portátil + torch + ultralytics + transformers + o serviço segmenta_vlm, gerado
//! por services/vlm/build_pack.py), confere o SHA-256, descompacta na pasta de dados do
//! usuário e sobe o serviço em 127.0.0.1 numa porta livre, com um token sorteado a cada
//! abertura. Os pesos dos modelos (YOLOE, DINO, SAM) são baixados depois, pelo próprio
//! serviço, só quando cada modelo é escolhido.

use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

/// Versão do pacote de IA que esta versão do app espera (services/vlm/pyproject.toml).
pub const PACK_VERSION: &str = "0.2.0";

/// De onde baixar o pacote. Ordem: variável de ambiente na execução, variável na
/// compilação e, por fim, as releases do repositório. Aceita também uma pasta local.
fn pack_base() -> String {
    std::env::var("SEGMENTA_AI_PACK_URL")
        .ok()
        .or_else(|| option_env!("SEGMENTA_AI_PACK_URL").map(str::to_owned))
        .unwrap_or_else(|| {
            format!("https://github.com/JandreiSS/segmenta-studio/releases/download/ai-v{PACK_VERSION}")
        })
}

fn os_name() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

fn pack_file() -> String {
    let arch = if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" };
    let ext = if cfg!(windows) { "zip" } else { "tar.gz" };
    format!("segmenta-ai-{PACK_VERSION}-{}-{arch}.{ext}", os_name())
}

#[derive(Default)]
pub struct AiState {
    child: Option<Child>,
    url: Option<String>,
    token: Option<String>,
    installing: bool,
}

pub type SharedAi = Mutex<AiState>;

#[derive(Serialize)]
pub struct AiInfo {
    installed: bool,
    running: bool,
    installing: bool,
    version: &'static str,
    source: String,
    data_dir: String,
}

#[derive(Serialize, Clone)]
pub struct AiConfig {
    url: String,
    token: String,
}

#[derive(Serialize, Clone)]
struct Progress {
    phase: &'static str, // "baixando" | "conferindo" | "descompactando" | "iniciando"
    done: u64,
    total: u64,
}

#[derive(Deserialize)]
struct Manifest {
    entry: Vec<String>,
}

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|e| e.to_string())
}

fn pack_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(root(app)?.join("ai").join(PACK_VERSION))
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(root(app)?.join("models"))
}

fn installed(app: &AppHandle) -> bool {
    pack_dir(app).map(|d| d.join("manifest.json").exists()).unwrap_or(false)
}

#[tauri::command]
pub async fn ai_info(app: AppHandle, state: State<'_, SharedAi>) -> Result<AiInfo, String> {
    let s = state.lock().await;
    Ok(AiInfo {
        installed: installed(&app),
        running: s.url.is_some(),
        installing: s.installing,
        version: PACK_VERSION,
        source: format!("{}/{}", pack_base(), pack_file()),
        data_dir: root(&app)?.display().to_string(),
    })
}

/// Lê o arquivo do pacote (ou o .sha256) de uma URL https ou de uma pasta local.
async fn fetch_text(base: &str, name: &str) -> Result<String, String> {
    if base.starts_with("http") {
        let r = reqwest::get(format!("{base}/{name}")).await.map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            return Err(format!("{name}: HTTP {}", r.status()));
        }
        r.text().await.map_err(|e| e.to_string())
    } else {
        tokio::fs::read_to_string(Path::new(base).join(name)).await.map_err(|e| format!("{name}: {e}"))
    }
}

async fn download(app: &AppHandle, base: &str, name: &str, to: &Path) -> Result<String, String> {
    let mut hasher = Sha256::new();
    let mut out = tokio::fs::File::create(to).await.map_err(|e| e.to_string())?;
    if base.starts_with("http") {
        let r = reqwest::get(format!("{base}/{name}")).await.map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            return Err(format!("Não foi possível baixar o pacote de IA (HTTP {}).", r.status()));
        }
        let total = r.content_length().unwrap_or(0);
        let mut done = 0u64;
        let mut last = 0u64;
        let mut stream = r.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("Download interrompido: {e}"))?;
            hasher.update(&chunk);
            out.write_all(&chunk).await.map_err(|e| e.to_string())?;
            done += chunk.len() as u64;
            if done - last > 2 * 1024 * 1024 || done == total {
                last = done;
                let _ = app.emit("ai-progress", Progress { phase: "baixando", done, total });
            }
        }
    } else {
        let bytes = tokio::fs::read(Path::new(base).join(name)).await.map_err(|e| e.to_string())?;
        hasher.update(&bytes);
        out.write_all(&bytes).await.map_err(|e| e.to_string())?;
        let n = bytes.len() as u64;
        let _ = app.emit("ai-progress", Progress { phase: "baixando", done: n, total: n });
    }
    out.flush().await.map_err(|e| e.to_string())?;
    Ok(hex::encode(hasher.finalize()))
}

fn extract(archive: &Path, dest: &Path) -> Result<(), String> {
    let file = std::fs::File::open(archive).map_err(|e| e.to_string())?;
    if archive.extension().and_then(|e| e.to_str()) == Some("zip") {
        let mut zip = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        // extract() recusa caminhos que saem da pasta de destino (../).
        zip.extract(dest).map_err(|e| e.to_string())
    } else {
        let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
        tar.set_preserve_permissions(true);
        // unpack() também recusa entradas fora do destino.
        tar.unpack(dest).map_err(|e| e.to_string())
    }
}

/// Baixa, confere e instala o pacote de IA (uma vez por versão).
#[tauri::command]
pub async fn ai_install(app: AppHandle, state: State<'_, SharedAi>) -> Result<(), String> {
    {
        let mut s = state.lock().await;
        if s.installing {
            return Err("O pacote de IA já está sendo instalado.".into());
        }
        if installed(&app) {
            return Ok(());
        }
        s.installing = true;
    }
    let result = install_inner(&app).await;
    state.lock().await.installing = false;
    result
}

async fn install_inner(app: &AppHandle) -> Result<(), String> {
    let base = pack_base();
    let name = pack_file();
    let ai_root = root(app)?.join("ai");
    tokio::fs::create_dir_all(&ai_root).await.map_err(|e| e.to_string())?;

    let expected = fetch_text(&base, &format!("{name}.sha256"))
        .await?
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .to_lowercase();
    if expected.len() != 64 {
        return Err("Arquivo de conferência (.sha256) do pacote de IA inválido.".into());
    }

    let archive = ai_root.join(format!("{name}.part"));
    let got = download(app, &base, &name, &archive).await?;
    let _ = app.emit("ai-progress", Progress { phase: "conferindo", done: 0, total: 0 });
    if got != expected {
        let _ = tokio::fs::remove_file(&archive).await;
        return Err("O pacote baixado não confere (SHA-256 diferente). Tente de novo.".into());
    }

    let _ = app.emit("ai-progress", Progress { phase: "descompactando", done: 0, total: 0 });
    let final_dir = pack_dir(app)?;
    let tmp = ai_root.join(format!("{PACK_VERSION}.tmp"));
    let _ = tokio::fs::remove_dir_all(&tmp).await;
    let ext = if name.ends_with(".zip") { "zip" } else { "tar.gz" };
    let renamed = ai_root.join(format!("pack.{ext}"));
    tokio::fs::rename(&archive, &renamed).await.map_err(|e| e.to_string())?;
    let (src, dst) = (renamed.clone(), tmp.clone());
    tauri::async_runtime::spawn_blocking(move || extract(&src, &dst))
        .await
        .map_err(|e| e.to_string())??;
    let _ = tokio::fs::remove_file(&renamed).await;
    if !tmp.join("manifest.json").exists() {
        return Err("Pacote de IA sem manifest.json.".into());
    }
    let _ = tokio::fs::remove_dir_all(&final_dir).await;
    tokio::fs::rename(&tmp, &final_dir).await.map_err(|e| e.to_string())?;
    Ok(())
}

fn free_port() -> Result<u16, String> {
    let l = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    Ok(l.local_addr().map_err(|e| e.to_string())?.port())
}

fn new_token() -> Result<String, String> {
    let mut buf = [0u8; 32];
    getrandom::fill(&mut buf).map_err(|e| e.to_string())?;
    Ok(hex::encode(buf))
}

/// Sobe o serviço de IA (se ainda não estiver no ar) e devolve endereço e token.
#[tauri::command]
pub async fn ai_start(app: AppHandle, state: State<'_, SharedAi>) -> Result<AiConfig, String> {
    let mut s = state.lock().await;
    let alive = s.child.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None)));
    if alive {
        if let (Some(url), Some(token)) = (&s.url, &s.token) {
            return Ok(AiConfig { url: url.clone(), token: token.clone() });
        }
    }
    if !installed(&app) {
        return Err("O pacote de IA não está instalado.".into());
    }
    let _ = app.emit("ai-progress", Progress { phase: "iniciando", done: 0, total: 0 });

    let dir = pack_dir(&app)?;
    let manifest: Manifest = serde_json::from_str(
        &tokio::fs::read_to_string(dir.join("manifest.json")).await.map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let exe = dir.join(manifest.entry.first().ok_or("manifest sem entry")?);
    let port = free_port()?;
    let token = new_token()?;
    let models = models_dir(&app)?;
    tokio::fs::create_dir_all(&models).await.map_err(|e| e.to_string())?;

    let mut cmd = Command::new(&exe);
    cmd.args(&manifest.entry[1..])
        .arg("--port")
        .arg(port.to_string())
        .arg("--models-dir")
        .arg(&models)
        .current_dir(&dir)
        .env("SEGMENTA_VLM_TOKEN", &token)
        // Origem da página dentro do Tauri: http://tauri.localhost (Windows) ou tauri://localhost.
        .env("SEGMENTA_VLM_CORS_ORIGINS", "http://tauri.localhost,tauri://localhost,http://localhost:8081")
        .env_remove("PYTHONPATH")
        .env_remove("PYTHONHOME")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: sem janela de console
    let mut child = cmd.spawn().map_err(|e| format!("Não foi possível iniciar a IA: {e}"))?;

    // O log do serviço vai para um arquivo, para diagnóstico.
    let log_path = root(&app)?.join("ai.log");
    let mut log = tokio::fs::File::create(&log_path).await.map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or("sem stdout")?;
    let stderr = child.stderr.take().ok_or("sem stderr")?;
    let mut err_lines = BufReader::new(stderr).lines();
    let err_log = log_path.clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(mut f) = tokio::fs::OpenOptions::new().append(true).open(&err_log).await {
            while let Ok(Some(line)) = err_lines.next_line().await {
                let _ = f.write_all(format!("{line}\n").as_bytes()).await;
            }
        }
    });

    let mut lines = BufReader::new(stdout).lines();
    let ready = tokio::time::timeout(Duration::from_secs(180), async {
        while let Ok(Some(line)) = lines.next_line().await {
            let _ = log.write_all(format!("{line}\n").as_bytes()).await;
            if line.starts_with("SEGMENTA_VLM_READY") {
                return true;
            }
        }
        false
    })
    .await
    .unwrap_or(false);
    if !ready {
        let _ = child.kill().await;
        return Err(format!("A IA não iniciou. Veja o log em {}", log_path.display()));
    }
    // Continua drenando a saída para o processo não travar com o buffer cheio.
    tauri::async_runtime::spawn(async move {
        while let Ok(Some(line)) = lines.next_line().await {
            let _ = log.write_all(format!("{line}\n").as_bytes()).await;
        }
    });

    let url = format!("http://127.0.0.1:{port}");
    s.child = Some(child);
    s.url = Some(url.clone());
    s.token = Some(token.clone());
    Ok(AiConfig { url, token })
}

/// Para o serviço e apaga o pacote (os modelos baixados ficam, para não baixar de novo).
#[tauri::command]
pub async fn ai_uninstall(app: AppHandle, state: State<'_, SharedAi>) -> Result<(), String> {
    stop(&state).await;
    let dir = pack_dir(&app)?;
    tokio::fs::remove_dir_all(&dir).await.or_else(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            Ok(())
        } else {
            Err(e.to_string())
        }
    })
}

pub async fn stop(state: &SharedAi) {
    let mut s = state.lock().await;
    if let Some(mut child) = s.child.take() {
        let _ = child.kill().await;
    }
    s.url = None;
    s.token = None;
}
