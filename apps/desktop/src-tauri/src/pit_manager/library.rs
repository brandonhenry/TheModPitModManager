use super::{Game, Result, invalid, packages};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
  collections::{BTreeMap, BTreeSet},
  fs, io,
  path::{Path, PathBuf},
};
use tempfile::{Builder, NamedTempFile};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Kind {
  Files,
  Companion,
  Manual,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mod {
  pub id: String,
  pub title: String,
  pub version: String,
  pub kind: Kind,
  pub(crate) listing: Option<String>,
  pub(crate) artifact: Option<String>,
  pub(crate) release: Option<String>,
  pub(crate) sha256: Option<String>,
  pub(crate) executable_sha256: Option<String>,
  pub(crate) original_name: Option<String>,
  #[serde(default)]
  pub(crate) targets: BTreeSet<String>,
  pub(crate) mounts: Vec<PathBuf>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
  pub name: String,
  pub enabled: BTreeSet<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Library {
  pub root: Option<PathBuf>,
  pub profiles: Vec<Profile>,
  pub active: usize,
  pub mods: Vec<Mod>,
  pub deployed: bool,
  revision: u64,
}

impl Default for Library {
  fn default() -> Self {
    Self {
      root: None,
      profiles: vec![Profile {
        name: "Default".into(),
        enabled: BTreeSet::new(),
      }],
      active: 0,
      mods: vec![],
      deployed: true,
      revision: 0,
    }
  }
}

#[derive(Serialize, Deserialize)]
struct Change {
  target: PathBuf,
  workspace: PathBuf,
  old: bool,
  new: bool,
}
#[derive(Serialize, Deserialize)]
struct Journal {
  revision: u64,
  changes: Vec<Change>,
}

fn load_json<T: DeserializeOwned>(path: &Path) -> Result<Option<T>> {
  match fs::read(path) {
    Ok(data) => Ok(Some(serde_json::from_slice(&data)?)),
    Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
    Err(error) => Err(error.into()),
  }
}

fn save_json(path: &Path, value: &impl Serialize) -> Result<()> {
  let dir = path
    .parent()
    .ok_or_else(|| invalid("Missing state folder."))?;
  fs::create_dir_all(dir)?;
  let mut file = NamedTempFile::new_in(dir)?;
  serde_json::to_writer_pretty(&mut file, value)?;
  file.as_file().sync_all()?;
  file.persist(path).map_err(|error| error.error)?;
  Ok(())
}

fn recover(base: &Path, state: &Library) -> Result<()> {
  let path = base.join("pending.json");
  let Some(journal): Option<Journal> = load_json(&path)? else {
    return Ok(());
  };
  let committed = state.revision >= journal.revision;
  for change in journal.changes.iter().rev() {
    if packages::inspect(&change.workspace)?.is_none() {
      continue;
    }
    if !committed {
      let previous = change.workspace.join("previous");
      let prepared = change.workspace.join("prepared");
      if change.new
        && packages::inspect(&prepared)?.is_none()
        && packages::inspect(&change.target)?.is_some()
      {
        fs::rename(&change.target, &prepared)?;
      }
      if change.old && packages::inspect(&previous)?.is_some() {
        if packages::inspect(&change.target)?.is_some() {
          return Err(invalid(
            "A file appeared in a mod folder during recovery. Pending files are preserved.",
          ));
        }
        fs::rename(&previous, &change.target)?;
      }
    }
    fs::remove_dir_all(&change.workspace)?;
  }
  fs::remove_file(path)?;
  Ok(())
}

pub(super) fn load(game: &Game, base: &Path) -> Result<Library> {
  let mut state: Library = load_json(&base.join("library.json"))?.unwrap_or_default();
  recover(base, &state)?;
  for item in &mut state.mods {
    if item.targets.is_empty() && item.kind == Kind::Files {
      item.targets = targets(game, &item.mounts, &package_dir(base, &item.id)).unwrap_or_default();
    }
  }
  Ok(state)
}

pub(super) fn package_dir(base: &Path, id: &str) -> PathBuf {
  base.join("packages").join(id)
}

pub(super) fn archive_path(base: &Path, id: &str) -> PathBuf {
  base.join("archives").join(id)
}

pub(super) fn targets(game: &Game, mounts: &[PathBuf], source: &Path) -> Result<BTreeSet<String>> {
  match game {
    Game::Dota => Ok(
      mounts
        .iter()
        .filter_map(|path| path.file_name())
        .map(|name| name.to_string_lossy().to_lowercase())
        .collect(),
    ),
    Game::Tekken => fs::read_dir(source)?
      .map(|entry| {
        let entry = entry?;
        let path = entry.path();
        let name = path
          .file_stem()
          .ok_or_else(|| invalid("The asset pack has an unnamed file."))?;
        Ok(name.to_string_lossy().to_lowercase())
      })
      .collect(),
    Game::Manual(_) => Ok(BTreeSet::new()),
  }
}

pub(super) fn conflicts<'a>(state: &'a Library, item: &Mod) -> Vec<&'a Mod> {
  let enabled = &state.profiles[state.active].enabled;
  state
    .mods
    .iter()
    .filter(|other| {
      other.id != item.id
        && enabled.contains(&other.id)
        && other.kind == Kind::Files
        && (item.listing.is_some() && item.listing == other.listing
          || !item.targets.is_disjoint(&other.targets))
    })
    .collect()
}

pub(super) fn set_enabled(
  state: &mut Library,
  id: &str,
  enabled: bool,
  replace: Option<BTreeSet<String>>,
) -> Result<()> {
  let item = state
    .mods
    .iter()
    .find(|item| item.id == id && item.kind == Kind::Files)
    .ok_or_else(|| invalid("Mod unavailable."))?;
  if enabled {
    if state.root.is_none() {
      return Err(invalid("Choose the game folder before enabling a mod."));
    }
    let collisions: BTreeSet<_> = conflicts(state, item)
      .iter()
      .map(|other| other.id.clone())
      .collect();
    if collisions != replace.unwrap_or_default() {
      return Err(invalid(
        "The enabled conflicts changed. Refresh your library before swapping.",
      ));
    }
    let items = &mut state.profiles[state.active].enabled;
    items.retain(|other| !collisions.contains(other));
    items.insert(id.to_owned());
    state.deployed = true;
  } else {
    state.profiles[state.active].enabled.remove(id);
  }
  Ok(())
}

pub(super) fn cleanup(base: &Path, id: &str) {
  if let Err(error) = fs::remove_dir_all(package_dir(base, id)) {
    log::warn!("Could not clean removed Mod Pit package: {error}");
  }
  if let Err(error) = fs::remove_file(archive_path(base, id))
    && error.kind() != io::ErrorKind::NotFound
  {
    log::warn!("Could not clean cached Mod Pit archive: {error}");
  }
}

fn add_mount(
  mounts: &mut BTreeMap<String, (PathBuf, PathBuf)>,
  target: PathBuf,
  source: PathBuf,
) -> Result<()> {
  if mounts
    .insert(target.to_string_lossy().to_lowercase(), (target, source))
    .is_some()
  {
    return Err(invalid(
      "Two enabled mods use the same add-on folder. Disable one and try again.",
    ));
  }
  Ok(())
}

fn mounted(
  game: &Game,
  base: &Path,
  state: &Library,
) -> Result<BTreeMap<String, (PathBuf, PathBuf)>> {
  let mut mounts = BTreeMap::new();
  let Some(root) = state.root.as_ref().filter(|_| state.deployed) else {
    return Ok(mounts);
  };
  let enabled = &state.profiles[state.active].enabled;
  let mut target_names = BTreeSet::new();
  for item in state
    .mods
    .iter()
    .filter(|item| item.kind == Kind::Files && enabled.contains(&item.id))
  {
    for key in &item.targets {
      if !target_names.insert(key) {
        return Err(invalid(format!(
          "Two enabled mods replace {key}. Choose which one to keep enabled."
        )));
      }
    }
    let source = package_dir(base, &item.id);
    match game {
      Game::Dota => {
        for path in &item.mounts {
          add_mount(&mut mounts, root.join(path), source.join(path))?;
        }
      }
      Game::Tekken => {
        let folder = root.join("Polaris/Content/Paks/~mods");
        // Isolate each owned pack so uninstall can remove it as a unit.
        add_mount(
          &mut mounts,
          folder.join(format!("ModPit-{}", item.id)),
          package_dir(base, &item.id),
        )?;
      }
      _ => {}
    }
  }
  if *game == Game::Tekken {
    let mut names = BTreeSet::new();
    for (_, source) in mounts.values() {
      for entry in fs::read_dir(source)? {
        let name = entry?.file_name().to_string_lossy().to_lowercase();
        if !names.insert(name.clone()) {
          return Err(invalid(format!("Two enabled Tekken packs contain {name}.")));
        }
      }
    }
  }
  Ok(mounts)
}

pub(super) fn guard(game: &Game) -> Result<()> {
  let names: &[&str] = match game {
    Game::Dota => &["dota2.exe", "dota2", "dota2.sh"],
    Game::Tekken => &[
      "polaris-win64-shipping.exe",
      "tekken8.exe",
      "tekken game.exe",
    ],
    _ => return Ok(()),
  };
  let processes = sysinfo::System::new_with_specifics(
    sysinfo::RefreshKind::nothing().with_processes(sysinfo::ProcessRefreshKind::nothing()),
  );
  if processes.processes().values().any(|process| {
    names
      .iter()
      .any(|name| process.name().eq_ignore_ascii_case(name))
  }) {
    return Err(invalid(
      "Close the game before changing its installed mods.",
    ));
  }
  Ok(())
}

fn prepare_parent(root: &Path, target: &Path) -> Result<()> {
  if !packages::inspect(root)?.is_some_and(|meta| meta.is_dir()) {
    return Err(invalid("The game folder is unavailable."));
  }
  let relative = target
    .strip_prefix(root)
    .map_err(|_| invalid("Invalid mod destination."))?;
  let mut at = root.to_path_buf();
  let parent = relative
    .parent()
    .ok_or_else(|| invalid("Missing mod destination."))?;
  for part in parent.components() {
    at.push(part);
    match packages::inspect(&at)? {
      Some(meta) if meta.is_dir() => {}
      Some(_) => return Err(invalid("A mod folder is blocked by an existing file.")),
      None => fs::create_dir(&at)?,
    }
  }
  Ok(())
}

pub(super) fn save(game: &Game, base: &Path, old: &Library, mut next: Library) -> Result<Library> {
  let current = mounted(game, base, old)?;
  let desired = mounted(game, base, &next)?;
  next.revision = old
    .revision
    .checked_add(1)
    .ok_or_else(|| invalid("Library revision overflow."))?;
  let state_path = base.join("library.json");
  if current == desired {
    save_json(&state_path, &next)?;
    return Ok(next);
  }
  guard(game)?;
  let root = next
    .root
    .as_ref()
    .or(old.root.as_ref())
    .ok_or_else(|| invalid("Choose the game folder first."))?;
  let keys: BTreeSet<_> = current.keys().chain(desired.keys()).collect();
  let mut stages = vec![];
  let mut changes = vec![];
  for key in keys {
    let before = current.get(key);
    let after = desired.get(key);
    if before == after {
      continue;
    }
    let (target, _) = before
      .or(after)
      .ok_or_else(|| invalid("Missing mod destination."))?;
    prepare_parent(root, target)?;
    let exists = packages::inspect(target)?;
    match before {
      Some((_, source)) => {
        if let Some(ref meta) = exists
          && (!meta.is_dir() || !packages::trees_match(source, target)?)
        {
          return Err(invalid(format!(
            "The game folder changed outside the manager: {}",
            target.display()
          )));
        }
      }
      None if exists.is_some() => {
        return Err(invalid(format!(
          "The mod would overwrite an existing folder: {}",
          target.display()
        )));
      }
      None => {}
    }
    let parent = target
      .parent()
      .ok_or_else(|| invalid("Missing mod destination."))?;
    let workspace = Builder::new()
      .prefix(".modpit-transaction-")
      .tempdir_in(parent)?;
    let prepared = workspace.path().join("prepared");
    if let Some((_, source)) = after {
      fs::create_dir(&prepared)?;
      packages::copy_tree(source, &prepared)?;
    }
    changes.push(Change {
      target: target.clone(),
      workspace: workspace.path().to_owned(),
      old: exists.is_some(),
      new: after.is_some(),
    });
    stages.push(workspace);
  }
  let journal = Journal {
    revision: next.revision,
    changes,
  };
  save_json(&base.join("pending.json"), &journal)?;
  for stage in stages {
    let _ = stage.keep();
  }
  let apply: Result<()> = (|| {
    for change in &journal.changes {
      if change.old {
        fs::rename(&change.target, change.workspace.join("previous"))?;
      }
      if change.new {
        if packages::inspect(&change.target)?.is_some() {
          return Err(invalid(
            "Another program created a file at the mod destination.",
          ));
        }
        fs::rename(change.workspace.join("prepared"), &change.target)?;
      }
    }
    save_json(&state_path, &next)?;
    Ok(())
  })();
  if let Err(error) = apply {
    recover(base, old)?;
    return Err(error);
  }
  if let Err(error) = recover(base, &next) {
    log::warn!("Mod Pit transaction committed with cleanup pending: {error}");
  }
  Ok(next)
}
