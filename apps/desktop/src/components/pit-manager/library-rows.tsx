import { ArrowClockwise } from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  Artifact,
  Game,
  InstallLink,
  Library,
  LibraryMod,
  Listing,
  Operation,
  Release,
} from "./api";
import { PitSelect } from "./select";

function resolveRelease(
  listing: Listing | undefined,
  entry: LibraryMod,
  latest: boolean,
) {
  const release = latest
    ? listing?.releases[0]
    : listing?.releases.find(
        (row) => row.id === (entry.release ?? "v" + entry.version),
      );
  const artifact = release?.artifacts.find(
    (file) => file.id === entry.artifact,
  );
  return release && artifact ? { release, artifact } : undefined;
}

function isUpdate(entry: LibraryMod, release: Release, artifact: Artifact) {
  return (
    (entry.release ?? "v" + entry.version) !== release.id ||
    (entry.sha256 !== null && entry.sha256 !== artifact.sha256)
  );
}

function findConflicts(entry: LibraryMod, enabled: LibraryMod[]) {
  return enabled.filter(
    (other) =>
      other.id !== entry.id &&
      ((entry.listing && entry.listing === other.listing) ||
        entry.targets.some((target) => other.targets.includes(target))),
  );
}

export function LibraryRows({
  game,
  library,
  listings,
  busy,
  run,
  installRelease,
  checkingUpdates,
  checkUpdates,
}: {
  game: Game;
  library: Library;
  listings: Listing[];
  busy: boolean;
  run: (operation: Operation) => void;
  installRelease: (link: InstallLink, replaceId: string) => void;
  checkingUpdates: boolean;
  checkUpdates: () => void;
}) {
  const { t } = useTranslation();
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const enabledIds = new Set(library.profiles[library.active]?.enabled);
  const enabledMods = library.mods.filter((entry) => enabledIds.has(entry.id));
  const listingsById = new Map(
    listings.map((listing) => [listing.id, listing]),
  );
  const rows = library.mods.map((entry) => {
    const listing = entry.listing ? listingsById.get(entry.listing) : undefined;
    const latest = resolveRelease(listing, entry, true);
    const reinstall = resolveRelease(listing, entry, false);
    const update =
      latest && isUpdate(entry, latest.release, latest.artifact)
        ? latest
        : undefined;
    return { entry, listing, reinstall, update };
  });
  const updateCount = rows.filter((row) => row.update).length;
  const visible = rows.filter((row) => {
    switch (filter) {
      case "enabled":
        return enabledIds.has(row.entry.id);
      case "disabled":
        return row.entry.kind === "files" && !enabledIds.has(row.entry.id);
      case "updates":
        return !!row.update;
      default:
        return true;
    }
  });

  if (!rows.length) return null;
  return (
    <>
      <div className='pit-library-summary'>
        <p>
          {t("pit.modTotals", {
            total: library.mods.length,
            enabled: library.deployed ? enabledMods.length : 0,
          })}
        </p>
        <PitSelect
          label={t("pit.showMods")}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: t("pit.filterAll") },
            { value: "enabled", label: t("pit.filterEnabled") },
            { value: "disabled", label: t("pit.filterDisabled") },
            {
              value: "updates",
              label: t("pit.filterUpdates", { count: updateCount }),
            },
          ]}
        />
        <button
          className='pit-button'
          onClick={checkUpdates}
          disabled={checkingUpdates || busy}>
          <ArrowClockwise size={17} />
          {t(checkingUpdates ? "pit.checkingUpdates" : "pit.checkUpdates")}
        </button>
      </div>
      {visible.length === 0 && (
        <p className='pit-muted'>{t("pit.noMatchingMods")}</p>
      )}
      <ul className='pit-library'>
        {visible.map(({ entry, listing, reinstall, update }) => {
          const enabled = enabledIds.has(entry.id);
          const conflicts =
            entry.kind === "files" && !enabled
              ? findConflicts(entry, enabledMods)
              : [];
          const status =
            entry.kind !== "files"
              ? "pit.statusDownloaded"
              : !enabled
                ? "pit.statusDisabled"
                : library.deployed
                  ? "pit.statusEnabled"
                  : "pit.statusPaused";
          const runRemote = (release: Release, artifact: Artifact) => {
            if (listing)
              installRelease(
                {
                  game: game.id,
                  listing: listing.id,
                  release: release.id,
                  artifact: artifact.id,
                },
                entry.id,
              );
          };
          return (
            <li key={entry.id}>
              <div className='pit-library-mod'>
                {listing?.images[0] && (
                  <img src={listing.images[0].url} alt='' loading='lazy' />
                )}
                <div>
                  <strong>{entry.title}</strong>
                  <span>
                    {entry.version}
                    {listing?.author ? " · " + listing.author : ""}
                  </span>
                  <div
                    className='pit-mod-status'
                    data-enabled={enabled && library.deployed}>
                    {t(status)}
                  </div>
                  {update && (
                    <div className='pit-mod-update'>
                      {t("pit.updateAvailable", {
                        version: update.release.version,
                      })}
                    </div>
                  )}
                  {conflicts.length > 0 && (
                    <p className='pit-muted'>
                      {t("pit.swapConflicts", {
                        names: conflicts.map((other) => other.title).join(", "),
                      })}
                    </p>
                  )}
                </div>
              </div>
              <div className='pit-row-actions'>
                {entry.kind === "files" && (
                  <button
                    className='pit-button'
                    disabled={busy || !library.root}
                    aria-pressed={enabled}
                    onClick={() =>
                      run({
                        type: "enable",
                        id: entry.id,
                        enabled: !enabled,
                        replace: conflicts.map((other) => other.id),
                      })
                    }>
                    {t(
                      enabled
                        ? "pit.disable"
                        : conflicts.length
                          ? "pit.swapIn"
                          : "pit.enable",
                    )}
                  </button>
                )}
                {update && (
                  <button
                    className='pit-button pit-primary'
                    disabled={busy}
                    onClick={() => runRemote(update.release, update.artifact)}>
                    {t("pit.updateMod")}
                  </button>
                )}
                {reinstall && (
                  <button
                    className='pit-button'
                    disabled={busy}
                    onClick={() =>
                      runRemote(reinstall.release, reinstall.artifact)
                    }>
                    {t("pit.reinstallMod")}
                  </button>
                )}
                {entry.kind === "files" &&
                  !entry.listing &&
                  entry.originalName && (
                    <button
                      className='pit-button'
                      disabled={busy}
                      onClick={() => run({ type: "reinstall", id: entry.id })}>
                      {t("pit.reinstallMod")}
                    </button>
                  )}
                {entry.kind === "companion" && (
                  <button
                    className='pit-button'
                    disabled={busy}
                    onClick={() => run({ type: "runCompanion", id: entry.id })}>
                    {t("pit.runCompanion")}
                  </button>
                )}
                <button
                  className='pit-button'
                  disabled={busy}
                  onClick={() => run({ type: "reveal", id: entry.id })}>
                  {t("pit.reveal")}
                </button>
                {removeId === entry.id ? (
                  <>
                    <button
                      className='pit-button pit-danger'
                      disabled={busy}
                      onClick={() => {
                        setRemoveId(null);
                        run({ type: "remove", id: entry.id });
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
                    onClick={() => setRemoveId(entry.id)}>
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
