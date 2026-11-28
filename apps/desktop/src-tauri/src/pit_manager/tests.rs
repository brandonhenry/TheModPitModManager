use super::*;
use std::io::Write;
use zip::{ZipWriter, write::SimpleFileOptions};

fn zip_file(dir: &Path, files: &[(&str, &[u8])]) -> PathBuf {
  let path = dir.join("test.zip");
  let mut writer = ZipWriter::new(fs::File::create(&path).unwrap());
  for (name, contents) in files {
    writer
      .start_file(*name, SimpleFileOptions::default())
      .unwrap();
    writer.write_all(contents).unwrap();
  }
  writer.finish().unwrap();
  path
}

fn setup(folder: &Path, game: &Game) -> (PathBuf, PathBuf, Library) {
  let base = folder.join("library");
  let root = folder.join("steam-game");
  fs::create_dir_all(root.join(if *game == Game::Dota {
    "game/dota"
  } else {
    "Polaris/Content/Paks"
  }))
  .unwrap();
  let mut state = Library::default();
  state.root = Some(game.check_root(&root).unwrap());
  let state = library::save(game, &base, &Library::default(), state).unwrap();
  (base, root, state)
}

fn item() -> Mod {
  Mod {
    id: String::new(),
    title: "Fixture".into(),
    version: "1".into(),
    kind: Kind::Files,
    listing: None,
    artifact: None,
    mounts: vec![],
  }
}

#[test]
fn deep_link_selects_only_exact_ids() {
  let link = parse_link(
    "themodpit://install?game=deadlock&listing=gray-fullbuster&release=v1.0.0&artifact=standard",
  )
  .unwrap();
  assert_eq!(link.artifact, "standard");
  assert!(
    parse_link(
      "themodpit://install?game=deadlock&listing=gray&release=v1&artifact=standard&artifact=ice"
    )
    .is_none()
  );
  assert!(
    parse_link("themodpit://browse?game=deadlock&listing=gray&release=v1&artifact=standard")
      .is_none()
  );
}

#[test]
fn workshop_mounts_both_trees_and_restores_a_profile() {
  let folder = tempfile::tempdir().unwrap();
  let game = Game::Dota;
  let (base, root, state) = setup(folder.path(), &game);
  let zip = zip_file(
    folder.path(),
    &[
      ("game/dota_addons/sample/addoninfo.txt", b"sample"),
      (
        "content/dota_addons/sample/panorama/control.xml",
        b"<root/>",
      ),
    ],
  );
  let installed = add_package(&game, &base, &state, item(), &zip, "test.zip").unwrap();
  let deployed = root.join("game/dota_addons/sample/addoninfo.txt");
  assert_eq!(fs::read(&deployed).unwrap(), b"sample");
  assert!(
    root
      .join("content/dota_addons/sample/panorama/control.xml")
      .exists()
  );
  let mut next = installed.clone();
  next.profiles.push(Profile {
    name: "Clean".into(),
    enabled: BTreeSet::new(),
  });
  next.active = 1;
  let clean = library::save(&game, &base, &installed, next).unwrap();
  assert!(!deployed.exists());
  let mut next = clean.clone();
  next.active = 0;
  library::save(&game, &base, &clean, next).unwrap();
  assert!(deployed.exists());
}

#[test]
fn conflicts_preserve_installed_files_and_library_state() {
  let folder = tempfile::tempdir().unwrap();
  let game = Game::Dota;
  let (base, root, state) = setup(folder.path(), &game);
  let external = root.join("content/dota_addons/sample");
  fs::create_dir_all(&external).unwrap();
  fs::write(external.join("keep.txt"), b"external").unwrap();
  let zip = zip_file(
    folder.path(),
    &[
      ("game/dota_addons/sample/addoninfo.txt", b"sample"),
      (
        "content/dota_addons/sample/panorama/control.xml",
        b"<root/>",
      ),
    ],
  );
  assert!(add_package(&game, &base, &state, item(), &zip, "test.zip").is_err());
  assert_eq!(fs::read(external.join("keep.txt")).unwrap(), b"external");
  assert!(!root.join("game/dota_addons/sample").exists());
  assert!(library::load(&base).unwrap().mods.is_empty());
}

#[test]
fn tekken_keeps_chunk_pairs_together_and_preserves_external_edits() {
  let folder = tempfile::tempdir().unwrap();
  let game = Game::Tekken;
  let (base, root, state) = setup(folder.path(), &game);
  let missing = zip_file(folder.path(), &[("custom.utoc", b"toc")]);
  assert!(add_package(&game, &base, &state, item(), &missing, "test.zip").is_err());
  let zip = zip_file(
    folder.path(),
    &[("custom.utoc", b"toc"), ("custom.ucas", b"cas")],
  );
  let saved = add_package(&game, &base, &state, item(), &zip, "test.zip").unwrap();
  let dir = root
    .join("Polaris/Content/Paks/~mods")
    .join(format!("ModPit-{}", saved.mods[0].id));
  assert!(dir.join("custom.ucas").exists());
  fs::write(dir.join("custom.ucas"), b"edited externally").unwrap();
  let mut next = saved.clone();
  next.deployed = false;
  assert!(library::save(&game, &base, &saved, next).is_err());
  assert!(library::load(&base).unwrap().deployed);
  assert_eq!(
    fs::read(dir.join("custom.ucas")).unwrap(),
    b"edited externally"
  );
}
