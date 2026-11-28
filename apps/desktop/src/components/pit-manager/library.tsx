import { FolderOpen, Plus, UploadSimple } from "@phosphor-icons/react";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Game, Library, Operation } from "./api";

export function LibraryPanel({
  game,
  library,
  busy,
  run,
  onError,
}: {
  game: Game;
  library: Library;
  busy: boolean;
  run: (operation: Operation) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [removeId, setRemoveId] = useState<string | null>(null);
  const active = library.profiles[library.active];
  const choose = async (directory: boolean) => {
    try {
      const extensions =
        game.installMode === "manual"
          ? ["zip", "rar", "7z", "pak", "vpk", "dmodpkg"]
          : game.id === "tekken-8"
            ? ["zip", "pak"]
            : ["zip"];
      const path = await open({
        directory,
        multiple: false,
        filters: directory
          ? undefined
          : [{ name: t("pit.archive"), extensions }],
      });
      if (typeof path === "string")
        run({ type: directory ? "root" : "import", path });
    } catch {
      onError(t("pit.pickerFailed"));
    }
  };
  return (
    <>
      <div className='pit-library-toolbar'>
        <button
          className='pit-button pit-primary'
          disabled={busy}
          onClick={() => void choose(false)}>
          <UploadSimple size={18} />
          {t("pit.import")}
        </button>
        {game.installMode === "managed" && (
          <>
            <button
              className='pit-button'
              disabled={busy}
              onClick={() => run({ type: "root" })}>
              {t("pit.detect")}
            </button>
            <button
              className='pit-button'
              disabled={busy}
              onClick={() => void choose(true)}>
              <FolderOpen size={18} />
              {t("pit.chooseFolder")}
            </button>
          </>
        )}
      </div>
      {game.installMode === "managed" && (
        <>
          <p className='pit-muted pit-path'>
            {library.root ?? t("pit.rootNeeded")}
          </p>
          {game.id === "dota-2" && (
            <p className='pit-muted'>{t("pit.dotaWorkshop")}</p>
          )}
          {game.id === "tekken-8" && (
            <p className='pit-muted'>{t("pit.tekkenPractice")}</p>
          )}
          {!library.deployed && (
            <p className='pit-muted'>{t("pit.stockActive")}</p>
          )}
          <div className='pit-profile'>
            <label>
              {t("pit.activeProfile")}
              <select
                value={library.active}
                disabled={busy}
                onChange={(event) =>
                  run({ type: "select", index: Number(event.target.value) })
                }>
                {library.profiles.map((profile, index) => (
                  <option key={profile.name} value={index}>
                    {profile.name}
                  </option>
                ))}
              </select>
            </label>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim()) {
                  run({ type: "profile", name });
                  setName("");
                }
              }}>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={60}
                aria-label={t("pit.profileName")}
                placeholder={t("pit.profileName")}
              />
              <button className='pit-button' disabled={busy || !name.trim()}>
                <Plus size={17} />
                {t("pit.addProfile")}
              </button>
            </form>
          </div>
        </>
      )}
      {library.mods.length === 0 && (
        <p className='pit-muted'>{t("pit.libraryEmpty")}</p>
      )}
      <ul className='pit-library'>
        {library.mods.map((mod) => {
          const enabled = active?.enabled.includes(mod.id) ?? false;
          return (
            <li key={mod.id}>
              <div>
                <strong>{mod.title}</strong>
                <span>{mod.version}</span>
              </div>
              <div className='pit-row-actions'>
                {mod.kind === "files" && (
                  <button
                    className='pit-button'
                    disabled={busy || !library.root}
                    aria-pressed={enabled}
                    onClick={() =>
                      run({ type: "enable", id: mod.id, enabled: !enabled })
                    }>
                    {t(enabled ? "pit.disable" : "pit.enable")}
                  </button>
                )}
                {mod.kind === "companion" && (
                  <button
                    className='pit-button pit-primary'
                    disabled={busy}
                    onClick={() => run({ type: "runCompanion", id: mod.id })}>
                    {t("pit.runCompanion")}
                  </button>
                )}
                <button
                  className='pit-button'
                  disabled={busy}
                  onClick={() => run({ type: "reveal", id: mod.id })}>
                  {t("pit.reveal")}
                </button>
                {removeId === mod.id ? (
                  <>
                    <button
                      className='pit-button pit-danger'
                      disabled={busy}
                      onClick={() => {
                        setRemoveId(null);
                        run({ type: "remove", id: mod.id });
                      }}>
                      {t("pit.confirmRemove")}
                    </button>
                    <button
                      className='pit-button'
                      onClick={() => setRemoveId(null)}>
                      {t("pit.cancel")}
                    </button>
                  </>
                ) : (
                  <button
                    className='pit-button'
                    disabled={busy}
                    onClick={() => setRemoveId(mod.id)}>
                    {t("pit.remove")}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
