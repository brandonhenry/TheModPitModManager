use super::{Result, invalid, packages};
use crate::app_runtime::AppHandle;
use serde::Serialize;
use serde_json::{Map, Value};
use std::{
  collections::BTreeSet,
  fs,
  path::{Path, PathBuf},
};
use tauri::Manager;
use tempfile::{Builder, NamedTempFile};

const LEGACY_ID: &str = "dev.stormix.deadlock-mod-manager";
const PENDING: &str = "deadlock-import.pending";
const CONFIG: &str = "local-config";
const RECORD: &str = "mod_pit_deadlock_import";
const REGISTRY: &str = "native-sources-v1.json";
const MAX_STATE: u64 = 128 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detected {
  mods: usize,
  profiles: usize,
}

fn read_json(path: &Path) -> Result<Option<Value>> {
  let Some(meta) = packages::inspect(path)? else {
    return Ok(None);
  };
  if !meta.is_file() || meta.len() > MAX_STATE {
    return Err(invalid("The Deadlock manager state file cannot be read."));
  }
  Ok(Some(serde_json::from_slice(&fs::read(path)?)?))
}

fn local_config(root: &Value) -> Result<Option<Value>> {
  let Some(entry) = root.get(CONFIG) else {
    return Ok(None);
  };
  let config = match entry {
    Value::String(json) => serde_json::from_str(json)?,
    value => value.clone(),
  };
  if !config.get("state").is_some_and(Value::is_object) {
    return Err(invalid(
      "The old manager uses an unsupported settings format.",
    ));
  }
  Ok(Some(config))
}

fn sanitized(mut config: Value) -> Result<Value> {
  let state = config
    .get_mut("state")
    .and_then(Value::as_object_mut)
    .ok_or_else(|| invalid("The legacy configuration is invalid."))?;
  for key in [
    "enabledPlugins",
    "telemetrySettings",
    "cloudBackups",
    "lastCloudBackup",
    "statsAccountId",
  ] {
    state.remove(key);
  }
  if let Some(proxy) = state.get_mut("proxyConfig").and_then(Value::as_object_mut) {
    proxy.remove("username");
    proxy.remove("password");
    if proxy.get("authEnabled") == Some(&Value::Bool(true)) {
      proxy.insert("enabled".into(), Value::Bool(false));
      proxy.insert("authEnabled".into(), Value::Bool(false));
    }
  }
  state.insert("autoUpdateEnabled".into(), Value::Bool(false));
  Ok(config)
}

fn details(config: &Value) -> Detected {
  let state = &config["state"];
  let profiles = state["profiles"].as_object();
  let mut ids = BTreeSet::new();
  let mut add = |entries: &Value| {
    if let Some(entries) = entries.as_array() {
      for entry in entries {
        if let Some(id) = entry["remoteId"].as_str() {
          ids.insert(id.to_owned());
        }
      }
    }
  };
  add(&state["localMods"]);
  if let Some(profiles) = profiles {
    for profile in profiles.values() {
      add(&profile["mods"]);
    }
  }
  Detected {
    mods: ids.len(),
    profiles: profiles.map_or(0, Map::len),
  }
}

fn has_fork_library(state: &Value) -> bool {
  let Ok(Some(config)) = local_config(state) else {
    return false;
  };
  config["state"]["hasCompletedOnboarding"] == Value::Bool(true)
    || details(&config).mods > 0
    || details(&config).profiles > 1
}

fn read_state(path: &Path) -> Result<Value> {
  Ok(read_json(path)?.unwrap_or_else(|| Value::Object(Map::new())))
}

fn legacy(parent: &Path) -> Result<PathBuf> {
  parent
    .parent()
    .map(|root| root.join(LEGACY_ID))
    .ok_or_else(|| invalid("The app data folder cannot be located."))
}

fn valid_legacy_cache(path: PathBuf) -> Option<PathBuf> {
  (path.is_absolute()
    && path
      .file_name()
      .is_some_and(|name| name == "DeadlockModManager"))
  .then_some(path)
}

fn not_empty(path: &Path) -> Result<bool> {
  if packages::inspect(path)?.is_none() {
    return Ok(false);
  }
  Ok(fs::read_dir(path)?.next().transpose()?.is_some())
}

fn detect(data: &Path, local: &Path) -> Result<Option<(Value, Value)>> {
  let current = read_state(&data.join("state.json"))?;
  if current.get(RECORD).is_some()
    || has_fork_library(&current)
    || local.join(PENDING).exists()
    || not_empty(&local.join("mods"))?
  {
    return Ok(None);
  }
  let old = read_state(&legacy(data)?.join("state.json"))?;
  Ok(local_config(&old)?.map(|config| (old, config)))
}

fn prepare(data: &Path, local: &Path) -> Result<()> {
  let (old, config) =
    detect(data, local)?.ok_or_else(|| invalid("No importable Deadlock library was found."))?;
  let old_local = legacy(local)?;
  let old_cache = old["mods_store_location"]
    .as_str()
    .map(PathBuf::from)
    .and_then(valid_legacy_cache)
    .unwrap_or_else(|| old_local.join("mods"));
  fs::create_dir_all(local)?;
  let stage = Builder::new()
    .prefix("deadlock-import-")
    .tempdir_in(local)?;
  if packages::inspect(&old_cache)?.is_some_and(|meta| meta.is_dir()) {
    let target = stage.path().join("mods");
    fs::create_dir(&target)?;
    packages::copy_tree(&old_cache, &target)?;
  }
  let registry = old_local.join(REGISTRY);
  if !local.join(REGISTRY).exists()
    && packages::inspect(&registry)?.is_some_and(|meta| meta.is_file() && meta.len() <= MAX_STATE)
  {
    // Confirm the file is a source registry before importing its settings.
    if read_json(&registry)?.is_some_and(|value| value.is_object()) {
      fs::copy(&registry, stage.path().join(REGISTRY))?;
    }
  }
  fs::write(
    stage.path().join("settings.json"),
    serde_json::to_vec(&sanitized(config)?)?,
  )?;
  let folder = stage.keep();
  if let Err(error) = fs::rename(&folder, local.join(PENDING)) {
    let _ = fs::remove_dir_all(folder);
    return Err(error.into());
  }
  Ok(())
}

fn commit(data: &Path, local: &Path) -> Result<()> {
  let pending = local.join(PENDING);
  if !packages::inspect(&pending)?.is_some_and(|meta| meta.is_dir()) {
    return Ok(());
  }
  let state_path = data.join("state.json");
  let mut root = read_state(&state_path)?;
  if root.get(RECORD).is_some() {
    fs::remove_dir_all(pending)?;
    return Ok(());
  }
  if has_fork_library(&root) {
    return Err(invalid("The destination already has a Deadlock library."));
  }
  let imported = read_json(&pending.join("settings.json"))?
    .ok_or_else(|| invalid("The imported configuration is missing."))?;
  let cache = pending.join("mods");
  let target = local.join("mods");
  if cache.exists() {
    if not_empty(&target)? {
      return Err(invalid("The destination download cache already has mods."));
    }
    if target.exists() {
      fs::remove_dir(&target)?;
    }
    fs::rename(cache, target)?;
  }
  let registry = pending.join(REGISTRY);
  if registry.exists() && !local.join(REGISTRY).exists() {
    fs::rename(registry, local.join(REGISTRY))?;
  }
  let map = root
    .as_object_mut()
    .ok_or_else(|| invalid("The destination settings are invalid."))?;
  map.insert(
    CONFIG.into(),
    Value::String(serde_json::to_string(&imported)?),
  );
  map.insert(RECORD.into(), Value::Bool(true));
  fs::create_dir_all(data)?;
  let mut state = NamedTempFile::new_in(data)?;
  serde_json::to_writer_pretty(&mut state, &root)?;
  state.as_file().sync_all()?;
  state.persist(&state_path).map_err(|error| error.error)?;
  if let Err(error) = fs::remove_dir_all(pending) {
    log::warn!("Deadlock import committed with cleanup pending: {error}");
  }
  Ok(())
}

pub(crate) fn apply_pending(app: &AppHandle) -> Result<()> {
  if crate::runtime_environment::current().e2e().is_some() {
    return Ok(());
  }
  commit(
    &app.path().app_data_dir()?,
    &app.path().app_local_data_dir()?,
  )
}

#[tauri::command]
pub(crate) fn pit_detect_deadlock(app: AppHandle) -> std::result::Result<Option<Detected>, String> {
  let read = || -> Result<_> {
    Ok(
      detect(
        &app.path().app_data_dir()?,
        &app.path().app_local_data_dir()?,
      )?
      .map(|(_, config)| details(&config)),
    )
  };
  read().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn pit_import_deadlock(app: AppHandle) -> std::result::Result<(), String> {
  let _lock = super::LIBRARY.lock().await;
  tauri::async_runtime::spawn_blocking(move || {
    let import = || -> Result<()> {
      prepare(
        &app.path().app_data_dir()?,
        &app.path().app_local_data_dir()?,
      )
    };
    import().map_err(|error| error.to_string())
  })
  .await
  .map_err(|error| error.to_string())?
}

#[cfg(test)]
pub(super) mod tests {
  use super::*;

  #[test]
  fn imports_settings_and_cache_without_sharing_paths_or_credentials() {
    let root = tempfile::tempdir().unwrap();
    let roaming = root.path().join("roaming");
    let local = root.path().join("local");
    let app_data = roaming.join("com.themodpit.modmanager");
    let app_local = local.join("com.themodpit.modmanager");
    let legacy_data = roaming.join(LEGACY_ID);
    let legacy_mods = local.join(LEGACY_ID).join("mods");
    fs::create_dir_all(legacy_mods.join("local-123")).unwrap();
    fs::create_dir_all(&legacy_data).unwrap();
    fs::write(legacy_mods.join("local-123/skin.vpk"), b"skin").unwrap();
    let old = serde_json::json!({"version": 12, "state": {
      "gamePath": "C:/Steam/Deadlock", "hasCompletedOnboarding": true,
      "localMods": [{"remoteId": "local-123"}],
      "profiles": {"default": {"id": "default", "mods": [{"remoteId": "local-123"}]}},
      "proxyConfig": {"authEnabled": true, "enabled": true, "password": "fixture"},
    }});
    fs::write(
      legacy_data.join("state.json"),
      serde_json::to_vec(&serde_json::json!({
        CONFIG: old.to_string(), "authToken": "fixture"
      }))
      .unwrap(),
    )
    .unwrap();
    let (_, config) = detect(&app_data, &app_local).unwrap().unwrap();
    assert_eq!(details(&config).mods, 1);
    assert_eq!(details(&config).profiles, 1);
    prepare(&app_data, &app_local).unwrap();
    assert!(!app_data.join("state.json").exists());
    commit(&app_data, &app_local).unwrap();
    let imported = read_state(&app_data.join("state.json")).unwrap();
    assert!(imported.get("authToken").is_none());
    let state = local_config(&imported).unwrap().unwrap();
    assert!(state["state"]["proxyConfig"].get("password").is_none());
    assert_eq!(state["state"]["gamePath"], "C:/Steam/Deadlock");
    assert!(app_local.join("mods/local-123/skin.vpk").exists());
    assert!(legacy_mods.join("local-123/skin.vpk").exists());
    assert!(detect(&app_data, &app_local).unwrap().is_none());
    commit(&app_data, &app_local).unwrap();
  }
}
