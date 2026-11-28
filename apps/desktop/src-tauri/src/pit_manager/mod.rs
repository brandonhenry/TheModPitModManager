mod library;
pub(crate) mod migration;
mod packages;
#[cfg(test)]
mod tests;

use crate::{app_runtime::AppHandle, deep_link, providers::native_sources};
use library::{Kind, Library, Mod, Profile};
use reqwest::{Client, Url, redirect::Policy};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
  collections::{BTreeMap, BTreeSet},
  fs,
  io::Write,
  path::{Path, PathBuf},
  sync::Mutex,
  time::Duration,
};
use tauri_plugin_opener::OpenerExt;
use tempfile::NamedTempFile;

type Failure = Box<dyn std::error::Error + Send + Sync>;
type Result<T> = std::result::Result<T, Failure>;

const SITE: &str = "https://themodpit.com";
const EVENT: &str = "mod-pit-install-requested";
static LINKS: Mutex<Vec<InstallLink>> = Mutex::new(Vec::new());
static LIBRARY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn invalid(message: impl Into<String>) -> Failure {
  std::io::Error::other(message.into()).into()
}

fn valid_id(id: &str) -> bool {
  !id.is_empty()
    && id.len() <= 128
    && id != "."
    && id != ".."
    && id
      .bytes()
      .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'))
    && packages::safe_name(id)
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstallLink {
  game: String,
  listing: String,
  release: String,
  artifact: String,
}

impl InstallLink {
  fn validate(&self) -> Result<()> {
    if [&self.game, &self.listing, &self.release, &self.artifact]
      .iter()
      .all(|id| valid_id(id))
    {
      Ok(())
    } else {
      Err(invalid("The install link has invalid identifiers."))
    }
  }
}

pub(crate) fn queue_link(app: &AppHandle, url: &str) {
  let Some(link) = parse_link(url) else {
    return;
  };
  if let Ok(mut links) = LINKS.lock()
    && links.len() < 16
    && !links.contains(&link)
  {
    links.push(link);
    let _ = deep_link::emit_to_main_window(app, EVENT, ());
  }
}

fn parse_link(value: &str) -> Option<InstallLink> {
  let url = Url::parse(value).ok()?;
  if url.scheme() != "themodpit"
    || url.host_str() != Some("install")
    || !matches!(url.path(), "" | "/")
    || url.fragment().is_some()
    || !url.username().is_empty()
    || url.password().is_some()
    || url.port().is_some()
  {
    return None;
  }
  let fields: Vec<_> = url.query_pairs().into_owned().collect();
  let values: BTreeMap<_, _> = fields.iter().cloned().collect();
  if fields.len() != 4 || values.len() != 4 {
    return None;
  }
  let link = InstallLink {
    game: values.get("game")?.clone(),
    listing: values.get("listing")?.clone(),
    release: values.get("release")?.clone(),
    artifact: values.get("artifact")?.clone(),
  };
  link.validate().ok()?;
  Some(link)
}

#[tauri::command]
pub(crate) fn pit_take_links() -> Vec<InstallLink> {
  LINKS
    .lock()
    .map(|mut pending| std::mem::take(&mut *pending))
    .unwrap_or_default()
}

#[tauri::command]
pub(crate) fn pit_deadlock_install(
  app: AppHandle,
  link: InstallLink,
) -> std::result::Result<(), String> {
  let install = || -> Result<()> {
    link.validate()?;
    if link.game != "deadlock" {
      return Err(invalid("This is not a Deadlock release."));
    }
    let request = native_sources::links::install_link(
      &format!("{SITE}/.well-known/dmm-source.json"),
      "the-mod-pit",
      &link.listing,
      Some(&link.release),
      Some(&link.artifact),
      false,
    )?;
    if native_sources::links::queue_pending(request) {
      deep_link::emit_to_main_window(&app, deep_link::EVENT_NATIVE_SOURCE_LINK, ())?;
    }
    Ok(())
  };
  install().map_err(|error| error.to_string())
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Game {
  Dota,
  Tekken,
  Manual(String),
}

impl Game {
  fn parse(id: String) -> Result<Self> {
    Ok(match id.as_str() {
      "dota-2" => Self::Dota,
      "tekken-8" => Self::Tekken,
      "deadlock" => return Err(invalid("Use the Deadlock tools for this game.")),
      _ if valid_id(&id) => Self::Manual(id),
      _ => return Err(invalid("Invalid game identifier.")),
    })
  }

  fn id(&self) -> &str {
    match self {
      Self::Dota => "dota-2",
      Self::Tekken => "tekken-8",
      Self::Manual(id) => id,
    }
  }

  fn app_id(&self) -> Option<u32> {
    match self {
      Self::Dota => Some(570),
      Self::Tekken => Some(1778820),
      Self::Manual(id) => match id.as_str() {
        "team-fortress-2" => Some(440),
        "counter-strike-2" => Some(730),
        "sonic-frontiers" => Some(1237320),
        _ => None,
      },
    }
  }

  fn check_root(&self, path: &Path) -> Result<PathBuf> {
    let root = fs::canonicalize(path)?;
    let layout = match self {
      Self::Dota => "game/dota",
      Self::Tekken => "Polaris/Content/Paks",
      Self::Manual(_) => return Err(invalid("This game uses manual installs.")),
    };
    let mut nested = root.clone();
    for part in Path::new(layout).components() {
      nested.push(part);
      if !packages::inspect(&nested)?.is_some_and(|meta| meta.is_dir()) {
        return Err(invalid(
          "Choose the Steam game folder, one level above the game files.",
        ));
      }
    }
    Ok(root)
  }

  fn locate(&self) -> Result<PathBuf> {
    let app = self
      .app_id()
      .ok_or_else(|| invalid("No Steam app is configured for this game."))?;
    let steam = steamlocate::SteamDir::locate()?;
    let (game, library) = steam
      .find_app(app)?
      .ok_or_else(|| invalid("Steam could not find this game."))?;
    self.check_root(&library.resolve_app_dir(&game))
  }
}

fn base(app: &AppHandle, game: &Game) -> Result<PathBuf> {
  Ok(
    crate::runtime_environment::app_local_data_dir(app)?
      .join("pit-library")
      .join(game.id()),
  )
}

fn client() -> Result<Client> {
  Ok(
    Client::builder()
      .user_agent("TheModPitModManager/0.1")
      .connect_timeout(Duration::from_secs(10))
      .timeout(Duration::from_secs(300))
      .redirect(Policy::custom(|attempt| {
        if attempt.previous().len() < 4 && download_origin(attempt.url()) {
          attempt.follow()
        } else {
          attempt.error("Unexpected download redirect")
        }
      }))
      .build()?,
  )
}

fn download_origin(url: &Url) -> bool {
  url.scheme() == "https"
    && url.port().is_none()
    && url.username().is_empty()
    && url.password().is_none()
    && matches!(
      url.host_str(),
      Some("themodpit.com" | "the-mod-pit-storage.itsbhenry.workers.dev")
    )
}

#[derive(Deserialize)]
struct CatalogItem {
  version: u32,
  item: Item,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Item {
  title: String,
  game_id: String,
  source: String,
  releases: Vec<Release>,
}
#[derive(Deserialize)]
struct Release {
  id: String,
  version: String,
  artifacts: Vec<Artifact>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Artifact {
  id: String,
  url: String,
  size: u64,
  sha256: String,
  format: String,
  install_kind: String,
}

async fn download(client: &Client, artifact: &Artifact, target: &mut NamedTempFile) -> Result<()> {
  let url = Url::parse(&artifact.url)?;
  if !download_origin(&url)
    || url.host_str() != Some("themodpit.com")
    || artifact.size == 0
    || artifact.size > packages::MAX_BYTES
    || artifact.sha256.len() != 64
    || !artifact.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
  {
    return Err(invalid("Invalid download metadata."));
  }

  let mut response = client.get(url).send().await?.error_for_status()?;
  let mut digest = Sha256::new();
  let mut bytes = 0;
  while let Some(chunk) = response.chunk().await? {
    bytes += chunk.len() as u64;
    if bytes > artifact.size {
      return Err(invalid("The download exceeds the expected size."));
    }
    digest.update(&chunk);
    target.write_all(&chunk)?;
  }
  if bytes != artifact.size
    || !hex::encode(digest.finalize()).eq_ignore_ascii_case(&artifact.sha256)
  {
    return Err(invalid("The download failed its SHA-256 or size check."));
  }
  target.flush()?;
  Ok(())
}

fn add_package(
  game: &Game,
  base: &Path,
  old: &Library,
  mut item: Mod,
  input: &Path,
  filename: &str,
  replace_id: Option<&str>,
) -> Result<Library> {
  let parent = base.join("packages");
  fs::create_dir_all(&parent)?;
  let staging = tempfile::Builder::new()
    .prefix("pack-")
    .tempdir_in(&parent)?;
  item.id = staging
    .path()
    .file_name()
    .ok_or_else(|| invalid("Missing package identifier."))?
    .to_string_lossy()
    .into_owned();
  item.mounts = packages::stage(game, item.kind, input, filename, staging.path())?;
  if item.kind == Kind::Files {
    item.targets = library::targets(game, &item.mounts, staging.path())?;
  }
  if item.kind == Kind::Companion {
    item.executable_sha256 = Some(packages::hash(&staging.path().join(packages::COMPANION))?);
  }

  let mut next = old.clone();
  if let Some(replace_id) = replace_id {
    let replaced = next
      .mods
      .iter_mut()
      .find(|entry| {
        entry.id == replace_id
          && entry.kind == item.kind
          && entry.listing == item.listing
          && entry.artifact == item.artifact
      })
      .ok_or_else(|| invalid("The library entry changed. Refresh and try again."))?;
    for profile in &mut next.profiles {
      if profile.enabled.remove(replace_id) {
        profile.enabled.insert(item.id.clone());
      }
    }
    *replaced = item.clone();
  } else {
    if next.root.is_some()
      && item.kind == Kind::Files
      && library::conflicts(&next, &item).is_empty()
    {
      next.profiles[next.active].enabled.insert(item.id.clone());
    }
    next.mods.push(item.clone());
  }
  let archive = library::archive_path(base, &item.id);
  let saved_archive = if item.kind == Kind::Files && item.listing.is_none() {
    let parent = archive
      .parent()
      .ok_or_else(|| invalid("Missing archive directory."))?;
    fs::create_dir_all(parent)?;
    let mut file = NamedTempFile::new_in(parent)?;
    std::io::copy(&mut fs::File::open(input)?, &mut file)?;
    file
      .persist_noclobber(&archive)
      .map_err(|error| error.error)?;
    true
  } else {
    false
  };
  let staged = staging.keep();
  let result = library::save(game, base, old, next);
  if result.is_err() && !base.join("pending.json").exists() {
    let _ = fs::remove_dir_all(staged);
    if saved_archive {
      let _ = fs::remove_file(archive);
    }
  }
  if result.is_ok()
    && let Some(previous) = replace_id
  {
    library::cleanup(base, previous);
  }
  result
}

async fn install(app: AppHandle, link: InstallLink, replace_id: Option<String>) -> Result<Library> {
  link.validate()?;
  let game = Game::parse(link.game.clone())?;
  let base = base(&app, &game)?;
  let client = client()?;
  let url = format!(
    "{SITE}/api/v1/manager/listing/{}/{}",
    link.game, link.listing
  );
  let result: CatalogItem = client
    .get(url)
    .send()
    .await?
    .error_for_status()?
    .json()
    .await?;
  if result.version != 1 || result.item.game_id != link.game || result.item.source != "pit" {
    return Err(invalid("The listing does not support managed installs."));
  }
  let release = result
    .item
    .releases
    .into_iter()
    .find(|entry| entry.id == link.release)
    .ok_or_else(|| invalid("The requested release is unavailable."))?;
  let artifact = release
    .artifacts
    .into_iter()
    .find(|entry| entry.id == link.artifact)
    .ok_or_else(|| invalid("The requested edition is unavailable."))?;
  let kind = match (&game, artifact.install_kind.as_str()) {
    (Game::Dota, "dota-workshop") => Kind::Files,
    (Game::Tekken, "tekken-companion") if link.listing == "tekken-trainer" => Kind::Companion,
    (Game::Tekken, "tekken-assets") => Kind::Files,
    _ => return Err(invalid("The release uses an unsupported install type.")),
  };
  if artifact.format != "zip" {
    return Err(invalid("Expected a ZIP release."));
  }
  let mut file = NamedTempFile::new()?;
  download(&client, &artifact, &mut file).await?;
  let _lock = LIBRARY.lock().await;
  let old = library::load(&game, &base)?;
  let mut old_with_root = old.clone();
  if old_with_root.root.is_none() {
    old_with_root.root = game.locate().ok();
  }
  let item = Mod {
    id: String::new(),
    title: result.item.title,
    version: release.version,
    kind,
    listing: Some(link.listing),
    artifact: Some(link.artifact),
    release: Some(link.release),
    sha256: Some(artifact.sha256),
    executable_sha256: None,
    original_name: None,
    targets: BTreeSet::new(),
    mounts: vec![],
  };
  let replace_id = replace_id.as_deref().or_else(|| {
    old
      .mods
      .iter()
      .find(|entry| {
        entry.kind == item.kind && entry.listing == item.listing && entry.artifact == item.artifact
      })
      .map(|entry| entry.id.as_str())
  });
  add_package(
    &game,
    &base,
    &old_with_root,
    item,
    file.path(),
    "release.zip",
    replace_id,
  )
}

#[tauri::command]
pub(crate) async fn pit_install(
  app: AppHandle,
  link: InstallLink,
  replace_id: Option<String>,
) -> std::result::Result<Library, String> {
  install(app, link, replace_id)
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn pit_library(
  app: AppHandle,
  game: String,
) -> std::result::Result<Library, String> {
  let _lock = LIBRARY.lock().await;
  let read = || -> Result<Library> {
    let game = Game::parse(game)?;
    library::load(&game, &base(&app, &game)?)
  };
  read().map_err(|error| error.to_string())
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Operation {
  Root {
    path: Option<PathBuf>,
  },
  Import {
    path: PathBuf,
  },
  Profile {
    name: String,
  },
  Select {
    index: usize,
  },
  Enable {
    id: String,
    enabled: bool,
    replace: Option<BTreeSet<String>>,
  },
  Reinstall {
    id: String,
  },
  Remove {
    id: String,
  },
  Launch {
    modded: bool,
  },
  RunCompanion {
    id: String,
  },
  Reveal {
    id: String,
  },
}

fn revive(game: &Game, app: &AppHandle, operation: Operation) -> Result<Library> {
  let base = base(app, game)?;
  let old = library::load(game, &base)?;
  let mut next = old.clone();

  match operation {
    Operation::Root { path } => {
      let root = path.map_or_else(|| game.locate(), |path| game.check_root(&path))?;
      if old.root.as_ref().is_some_and(|old_root| *old_root != root)
        && old.deployed
        && !old.profiles[old.active].enabled.is_empty()
      {
        return Err(invalid(
          "Disable the current loadout before choosing another game folder.",
        ));
      }
      next.root = Some(root);
    }
    Operation::Import { path } => {
      let filename = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| invalid("Invalid archive name."))?;
      let kind = if matches!(game, Game::Manual(_)) {
        Kind::Manual
      } else {
        Kind::Files
      };
      if kind == Kind::Files && next.root.is_none() {
        next.root = game.locate().ok();
      }
      let title = Path::new(filename)
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or(filename);
      let item = Mod {
        id: String::new(),
        title: title.into(),
        version: "Local archive".into(),
        kind,
        listing: None,
        artifact: None,
        release: None,
        sha256: None,
        executable_sha256: None,
        original_name: Some(filename.into()),
        targets: BTreeSet::new(),
        mounts: vec![],
      };
      return add_package(game, &base, &next, item, &path, filename, None);
    }
    Operation::Profile { name } => {
      let name = name.trim();
      if name.is_empty()
        || name.chars().count() > 60
        || next.profiles.len() >= 100
        || next
          .profiles
          .iter()
          .any(|profile| profile.name.eq_ignore_ascii_case(name))
      {
        return Err(invalid(
          "Choose a new profile name between 1 and 60 characters.",
        ));
      }
      next.profiles.push(Profile {
        name: name.into(),
        enabled: BTreeSet::new(),
      });
      next.active = next.profiles.len() - 1;
    }
    Operation::Select { index } => {
      if index >= next.profiles.len() {
        return Err(invalid("Profile unavailable."));
      }
      next.active = index;
    }
    Operation::Enable {
      id,
      enabled,
      replace,
    } => {
      library::set_enabled(&mut next, &id, enabled, replace)?;
    }
    Operation::Remove { id } => {
      if !valid_id(&id) || !old.mods.iter().any(|item| item.id == id) {
        return Err(invalid("Mod unavailable."));
      }
      for profile in &mut next.profiles {
        profile.enabled.remove(&id);
      }
      next.mods.retain(|item| item.id != id);
      let result = library::save(game, &base, &old, next)?;
      library::cleanup(&base, &id);
      return Ok(result);
    }
    Operation::Reinstall { id } => {
      let item = old
        .mods
        .iter()
        .find(|item| {
          valid_id(&id) && item.id == id && item.kind == Kind::Files && item.listing.is_none()
        })
        .ok_or_else(|| invalid("The local archive is unavailable."))?;
      let name = item
        .original_name
        .as_deref()
        .ok_or_else(|| invalid("Import the original archive to reinstall this mod."))?;
      return add_package(
        game,
        &base,
        &old,
        item.clone(),
        &library::archive_path(&base, &id),
        name,
        Some(&id),
      );
    }
    Operation::Launch { modded } => {
      let app_id = game
        .app_id()
        .ok_or_else(|| invalid("This game does not have a Steam launch entry."))?;
      next.deployed = modded;
      let updated = library::save(game, &base, &old, next)?;
      if let Err(error) = app
        .opener()
        .open_url(format!("steam://run/{app_id}"), None::<&str>)
      {
        library::save(game, &base, &updated, old)?;
        return Err(error.into());
      }
      return Ok(updated);
    }
    Operation::RunCompanion { id } => {
      if *game != Game::Tekken
        || !valid_id(&id)
        || !old.mods.iter().any(|item| {
          item.id == id
            && item.kind == Kind::Companion
            && item.listing.as_deref() == Some("tekken-trainer")
        })
      {
        return Err(invalid("Practice Display is unavailable."));
      }
      #[cfg(windows)]
      {
        let folder = library::package_dir(&base, &id);
        let executable = folder.join(packages::COMPANION);
        if !packages::inspect(&executable)?.is_some_and(|meta| meta.is_file()) || {
          let item = old
            .mods
            .iter()
            .find(|item| item.id == id)
            .ok_or_else(|| invalid("Practice Display is unavailable."))?;
          let expected = item
            .executable_sha256
            .as_deref()
            .unwrap_or("1cea01d95c22fdd8294904d347a1914efaf8e00a5f15b82598dc36494c227b17");
          packages::hash(&executable)? != expected
        } {
          return Err(invalid(
            "Practice Display failed its checksum. Download it again.",
          ));
        }
        std::process::Command::new(executable)
          .current_dir(folder)
          .spawn()?;
        return Ok(old);
      }
      #[cfg(not(windows))]
      return Err(invalid("Practice Display is only available on Windows."));
    }
    Operation::Reveal { id } => {
      let item = old
        .mods
        .iter()
        .find(|item| item.id == id && valid_id(&id))
        .ok_or_else(|| invalid("Mod unavailable."))?;
      let directory = library::package_dir(&base, &item.id);
      app.opener().reveal_item_in_dir(directory)?;
      return Ok(old);
    }
  }
  library::save(game, &base, &old, next)
}

#[tauri::command]
pub(crate) async fn pit_operation(
  app: AppHandle,
  game: String,
  operation: Operation,
) -> std::result::Result<Library, String> {
  let _lock = LIBRARY.lock().await;
  tauri::async_runtime::spawn_blocking(move || {
    Game::parse(game)
      .and_then(|game| revive(&game, &app, operation))
      .map_err(|error| error.to_string())
  })
  .await
  .map_err(|error| error.to_string())?
}
