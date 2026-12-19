#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};
use tauri::Manager;

const MAX_INSTALLER_BYTES: u64 = 16 * 1024 * 1024 * 1024;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    games: Vec<Game>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Game {
    id: String,
    title: String,
    genre: String,
    version: String,
    description: String,
    installer_url: String,
    installer_type: String,
    sha256: String,
    #[serde(default)]
    glyph: Option<String>,
    #[serde(default)]
    accent: Option<String>,
}

fn https_url(value: &str) -> Result<(), String> {
    if !value.starts_with("https://") {
        return Err("Only HTTPS URLs are allowed.".into());
    }
    Ok(())
}

fn client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|error| format!("Could not create download client: {error}"))
}

#[tauri::command]
fn fetch_catalog(feed_url: String) -> Result<Catalog, String> {
    https_url(&feed_url)?;
    let response = client()?
        .get(feed_url)
        .send()
        .map_err(|error| format!("Catalog request failed: {error}"))?
        .error_for_status()
        .map_err(|error| format!("Catalog request failed: {error}"))?;
    let mut catalog: Catalog = response
        .json()
        .map_err(|error| format!("Catalog JSON is invalid: {error}"))?;
    for game in &mut catalog.games {
        if game.id.is_empty()
            || !game
                .id
                .chars()
                .all(|character| character.is_ascii_alphanumeric() || character == '-')
        {
            return Err("Catalog contains an invalid game id.".into());
        }
        https_url(&game.installer_url)?;
        if !matches!(game.installer_type.as_str(), "exe" | "msi") {
            return Err(format!("{} must use an exe or msi installer.", game.title));
        }
        if game.sha256.len() != 64
            || !game
                .sha256
                .chars()
                .all(|character| character.is_ascii_hexdigit())
        {
            return Err(format!("{} has an invalid SHA-256 checksum.", game.title));
        }
        game.sha256.make_ascii_lowercase();
    }
    Ok(catalog)
}

#[tauri::command]
fn download_and_install(
    app: tauri::AppHandle,
    game_id: String,
    url: String,
    sha256: String,
    installer_type: String,
) -> Result<i32, String> {
    https_url(&url)?;
    if game_id.is_empty()
        || !game_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("Invalid game id.".into());
    }
    if !matches!(installer_type.as_str(), "exe" | "msi") {
        return Err("Unsupported installer type.".into());
    }
    if sha256.len() != 64
        || !sha256
            .chars()
            .all(|character| character.is_ascii_hexdigit())
    {
        return Err("A valid SHA-256 checksum is required.".into());
    }

    let mut response = client()?
        .get(url)
        .send()
        .map_err(|error| format!("Installer download failed: {error}"))?
        .error_for_status()
        .map_err(|error| format!("Installer download failed: {error}"))?;
    if response
        .content_length()
        .is_some_and(|length| length > MAX_INSTALLER_BYTES)
    {
        return Err("Installer is larger than the 16 GiB download limit.".into());
    }

    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not locate app data folder: {error}"))?;
    let downloads = app_dir.join("downloads");
    fs::create_dir_all(&downloads)
        .map_err(|error| format!("Could not create downloads folder: {error}"))?;
    let digest = sha256.to_ascii_lowercase();
    let installer = downloads.join(format!("{game_id}-{digest}.{installer_type}"));
    let partial = downloads.join(format!("{game_id}-{digest}.{installer_type}.part"));
    let mut file = File::create(&partial)
        .map_err(|error| format!("Could not create installer file: {error}"))?;
    let mut hasher = Sha256::new();
    let mut total = 0_u64;
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let length = match response.read(&mut buffer) {
            Ok(length) => length,
            Err(error) => {
                let _ = fs::remove_file(&partial);
                return Err(format!("Installer download failed: {error}"));
            }
        };
        if length == 0 {
            break;
        }
        total += length as u64;
        if total > MAX_INSTALLER_BYTES {
            let _ = fs::remove_file(&partial);
            return Err("Installer is larger than the 16 GiB download limit.".into());
        }
        if let Err(error) = file.write_all(&buffer[..length]) {
            let _ = fs::remove_file(&partial);
            return Err(format!("Could not save installer: {error}"));
        }
        hasher.update(&buffer[..length]);
    }
    if let Err(error) = file.sync_all() {
        let _ = fs::remove_file(&partial);
        return Err(format!("Could not finish saving installer: {error}"));
    }

    if format!("{:x}", hasher.finalize()) != digest {
        let _ = fs::remove_file(&partial);
        return Err("Installer checksum did not match the catalog; it was not run.".into());
    }
    if installer.exists() {
        fs::remove_file(&installer)
            .map_err(|error| format!("Could not replace the cached installer: {error}"))?;
    }
    fs::rename(&partial, &installer)
        .map_err(|error| format!("Could not finalize installer download: {error}"))?;
    run_installer(&installer, &installer_type)
}

#[cfg(target_os = "windows")]
fn run_installer(installer: &Path, installer_type: &str) -> Result<i32, String> {
    let mut command = if installer_type == "msi" {
        let mut process = Command::new("msiexec.exe");
        process.arg("/i").arg(installer);
        process
    } else {
        Command::new(installer)
    };
    let status = command
        .status()
        .map_err(|error| format!("Could not start installer: {error}"))?;
    Ok(status.code().unwrap_or(-1))
}

#[cfg(not(target_os = "windows"))]
fn run_installer(_installer: &Path, _installer_type: &str) -> Result<i32, String> {
    Err("Windows game installers can only be run from the Windows desktop app.".into())
}

#[tauri::command]
fn launch_game(executable_path: String) -> Result<(), String> {
    let path = PathBuf::from(executable_path);
    if !path.is_absolute()
        || !path
            .extension()
            .and_then(|value| value.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
    {
        return Err("Choose the full path to the installed game's .exe file.".into());
    }
    if !path.is_file() {
        return Err("The selected game executable does not exist.".into());
    }
    #[cfg(target_os = "windows")]
    {
        Command::new(&path)
            .spawn()
            .map_err(|error| format!("Could not launch game: {error}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("Windows games can only be launched from the Windows desktop app.".into())
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            fetch_catalog,
            download_and_install,
            launch_game
        ])
        .run(tauri::generate_context!())
        .expect("error while running DJ Labs Launcher");
}
