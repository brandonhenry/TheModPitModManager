use super::{Game, Result, invalid, library::Kind};
use sha2::{Digest, Sha256};
use std::{
  collections::{BTreeMap, BTreeSet},
  fs::{self, File},
  io::{self, Read, Write},
  path::{Path, PathBuf},
};
use zip::ZipArchive;

pub(super) const MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;
pub(super) const COMPANION: &str = "TEKKEN-Trainer-Practice-Display.exe";
const MAX_FILES: usize = 20000;

pub(super) fn hash(path: &Path) -> Result<String> {
  let mut sha = Sha256::new();
  io::copy(&mut File::open(path)?, &mut sha)?;
  Ok(hex::encode(sha.finalize()))
}

pub(super) fn safe_name(name: &str) -> bool {
  let stem = name
    .split('.')
    .next()
    .unwrap_or_default()
    .to_ascii_uppercase();
  !name.is_empty()
    && name.len() <= 120
    && !name.ends_with(['.', ' '])
    && !name
      .chars()
      .any(|ch| ch.is_control() || "<>:\"/\\|?*".contains(ch))
    && !matches!(
      stem.as_str(),
      "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    )
    && !["COM", "LPT"].iter().any(|prefix| {
      stem.strip_prefix(prefix).is_some_and(|suffix| {
        matches!(
          suffix,
          "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
        )
      })
    })
}

fn zip_path(name: &str) -> Result<PathBuf> {
  let segments: Vec<_> = name.trim_end_matches('/').split('/').collect();
  if name.len() > 400 || segments.len() > 20 || !segments.iter().all(|name| safe_name(name)) {
    return Err(invalid("The archive contains an unsafe file path."));
  }
  Ok(segments.iter().collect())
}

fn extension(path: &Path) -> String {
  path
    .extension()
    .and_then(|part| part.to_str())
    .unwrap_or_default()
    .to_ascii_lowercase()
}

fn workshop_path(path: &Path) -> Result<PathBuf> {
  let pieces: Vec<_> = path.iter().filter_map(|part| part.to_str()).collect();
  let [tree, "dota_addons", addon, files @ ..] = pieces.as_slice() else {
    return Err(invalid(
      "Expected game/dota_addons or content/dota_addons in the archive.",
    ));
  };
  if !matches!(*tree, "game" | "content")
    || !super::valid_id(addon)
    || files.is_empty()
    || !matches!(
      extension(path).as_str(),
      "txt"
        | "lua"
        | "kv"
        | "kv3"
        | "xml"
        | "js"
        | "css"
        | "vjs"
        | "vcss"
        | "vxml"
        | "vmdl"
        | "vmat"
        | "vpcf"
        | "vmap"
        | "vsnd"
        | "vtex"
        | "png"
        | "jpg"
        | "jpeg"
        | "ogg"
        | "wav"
        | "mp3"
        | "vpk"
        | "vmdl_c"
        | "vmat_c"
        | "vpcf_c"
        | "vmap_c"
        | "vsnd_c"
        | "vtex_c"
        | "vjs_c"
        | "vcss_c"
        | "vxml_c"
    )
  {
    return Err(invalid("The archive has an unsupported Workshop file."));
  }
  Ok(path.to_path_buf())
}

fn copy_bounded(mut source: impl Read, destination: &Path, remaining: &mut u64) -> Result<()> {
  fs::create_dir_all(
    destination
      .parent()
      .ok_or_else(|| invalid("Missing destination folder."))?,
  )?;
  let mut file = File::options()
    .write(true)
    .create_new(true)
    .open(destination)?;
  let written = io::copy(&mut source.by_ref().take(*remaining + 1), &mut file)?;
  if written > *remaining {
    return Err(invalid("The expanded files exceed the 2 GB limit."));
  }
  *remaining -= written;
  file.flush()?;
  Ok(())
}

fn tekken_path(path: &Path) -> Option<PathBuf> {
  if !matches!(extension(path).as_str(), "pak" | "ucas" | "utoc") {
    return None;
  }
  path.file_name().map(PathBuf::from)
}

fn validate_tekken(files: &BTreeSet<PathBuf>) -> Result<()> {
  if files.is_empty() {
    return Err(invalid("No Tekken .pak, .utoc or .ucas files were found."));
  }
  let mut chunks: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
  for file in files {
    let stem = file
      .file_stem()
      .and_then(|part| part.to_str())
      .unwrap_or_default();
    let ext = extension(file);
    if matches!(ext.as_str(), "utoc" | "ucas") {
      chunks
        .entry(stem.to_ascii_lowercase())
        .or_default()
        .insert(ext);
    }
  }
  if chunks.values().any(|extensions| extensions.len() != 2) {
    return Err(invalid(
      "Keep each .utoc and .ucas pair together in the same ZIP.",
    ));
  }
  Ok(())
}

pub(super) fn stage(
  game: &Game,
  kind: Kind,
  source: &Path,
  display_name: &str,
  stage: &Path,
) -> Result<Vec<PathBuf>> {
  if fs::metadata(source)?.len() > MAX_BYTES {
    return Err(invalid("The archive exceeds the 2 GB limit."));
  }
  let mut remaining = MAX_BYTES;
  let label = Path::new(display_name);
  if kind == Kind::Manual {
    if !safe_name(display_name)
      || !matches!(
        extension(label).as_str(),
        "zip" | "rar" | "7z" | "vpk" | "pak" | "dmodpkg"
      )
    {
      return Err(invalid(
        "Choose a ZIP, RAR, 7z, VPK, PAK or DMODPKG archive.",
      ));
    }
    copy_bounded(
      File::open(source)?,
      &stage.join(display_name),
      &mut remaining,
    )?;
    return Ok(vec![PathBuf::from(display_name)]);
  }
  if kind == Kind::Files
    && *game == Game::Tekken
    && extension(label) == "pak"
    && safe_name(display_name)
  {
    copy_bounded(
      File::open(source)?,
      &stage.join(display_name),
      &mut remaining,
    )?;
    return Ok(vec![]);
  }

  let mut archive = ZipArchive::new(File::open(source)?)?;
  if archive.len() > MAX_FILES {
    return Err(invalid("The archive contains too many files."));
  }
  let mut seen = BTreeSet::new();
  let mut output = BTreeSet::new();
  for index in 0..archive.len() {
    let mut member = archive.by_index(index)?;
    let entry = zip_path(member.name())?;
    if member.is_symlink() {
      return Err(invalid("Archives cannot contain symlinks."));
    }
    if member.is_dir() {
      continue;
    }
    let path = match (game, kind) {
      (Game::Dota, Kind::Files) => {
        if entry.components().count() == 1 && matches!(extension(&entry).as_str(), "md" | "txt") {
          continue;
        }
        workshop_path(&entry)?
      }
      (Game::Tekken, Kind::Files) => {
        let Some(path) = tekken_path(&entry) else {
          continue;
        };
        path
      }
      (Game::Tekken, Kind::Companion) => {
        if entry != Path::new(COMPANION) {
          continue;
        }
        entry
      }
      _ => return Err(invalid("Unsupported archive for this game.")),
    };
    if member.size() > remaining || !seen.insert(path.to_string_lossy().to_lowercase()) {
      return Err(invalid(
        "The archive has duplicate names or exceeds the size limit.",
      ));
    }
    copy_bounded(&mut member, &stage.join(&path), &mut remaining)?;
    output.insert(path);
  }

  match (game, kind) {
    (Game::Tekken, Kind::Files) => {
      validate_tekken(&output)?;
      Ok(vec![])
    }
    (Game::Tekken, Kind::Companion) if output.contains(Path::new(COMPANION)) => {
      Ok(vec![PathBuf::from(COMPANION)])
    }
    (Game::Dota, Kind::Files) => {
      let mounts: BTreeSet<PathBuf> = output.iter().map(|p| p.iter().take(3).collect()).collect();
      if mounts.is_empty()
        || mounts.iter().any(|path| {
          let addon = path.file_name().unwrap_or_default();
          !output.contains(
            &PathBuf::from("game/dota_addons")
              .join(addon)
              .join("addoninfo.txt"),
          )
        })
      {
        return Err(invalid(
          "Each Dota add-on needs a game/dota_addons/<name>/addoninfo.txt file.",
        ));
      }
      Ok(mounts.into_iter().collect())
    }
    _ => Err(invalid("The archive is missing the expected files.")),
  }
}

pub(super) fn is_link(metadata: &fs::Metadata) -> bool {
  if metadata.file_type().is_symlink() {
    return true;
  }
  #[cfg(windows)]
  {
    use std::os::windows::fs::MetadataExt;
    return metadata.file_attributes() & 0x400 != 0;
  }
  #[cfg(not(windows))]
  false
}

pub(super) fn inspect(path: &Path) -> Result<Option<fs::Metadata>> {
  match fs::symlink_metadata(path) {
    Ok(meta) if is_link(&meta) => Err(invalid("A managed path points to a symlink or junction.")),
    Ok(meta) => Ok(Some(meta)),
    Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
    Err(error) => Err(error.into()),
  }
}

pub(super) fn copy_tree(source: &Path, target: &Path) -> Result<()> {
  for entry in fs::read_dir(source)? {
    let entry = entry?;
    let nested = target.join(entry.file_name());
    let meta = inspect(&entry.path())?.ok_or_else(|| invalid("A staged file disappeared."))?;
    if meta.is_dir() {
      fs::create_dir(&nested)?;
      copy_tree(&entry.path(), &nested)?;
    } else if meta.is_file() {
      fs::copy(entry.path(), nested)?;
    } else {
      return Err(invalid("The staged package has an unsupported file."));
    }
  }
  Ok(())
}

pub(super) fn trees_match(left: &Path, right: &Path) -> Result<bool> {
  let mut remaining = fs::read_dir(right)?.count();
  for entry in fs::read_dir(left)? {
    let entry = entry?;
    let expected = entry.path();
    let current = right.join(entry.file_name());
    let Some(meta) = inspect(&current)? else {
      return Ok(false);
    };
    let Some(source_meta) = inspect(&expected)? else {
      return Ok(false);
    };
    let matches = if source_meta.is_dir() && meta.is_dir() {
      trees_match(&expected, &current)?
    } else {
      source_meta.is_file()
        && meta.is_file()
        && meta.len() == source_meta.len()
        && hash(&expected)? == hash(&current)?
    };
    if !matches || remaining == 0 {
      return Ok(false);
    }
    remaining -= 1;
  }
  Ok(remaining == 0)
}
