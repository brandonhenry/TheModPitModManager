import { ArrowSquareOut, GameController, Play } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router";
import { WindowTitlebar } from "@/components/layout/window-controls/window-titlebar";
import { TauriAppWindowProvider } from "@/components/layout/window-controls/window-context";
import { getErrorMessage } from "@/lib/errors";
import logger from "@/lib/logger";
import mark from "./mark.png";
import {
  defaultGames,
  getCatalog,
  getGames,
  getLibrary,
  getListing,
  install,
  installDeadlock,
  operate,
  SITE,
} from "./api";
import type { Game, InstallLink, Library, Operation } from "./api";
import { CatalogCards, ListingPanel } from "./catalog";
import { LibraryPanel } from "./library";
import { DeadlockMigration } from "./migration";
// oxlint-disable-next-line import/no-unassigned-import
import "./pit.css";

export function PitLinkListener() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const drain = async () => {
      if (!active) return;
      try {
        const links = await invoke<InstallLink[]>("pit_take_links");
        const link = links.at(-1);
        if (active && link) {
          const query = new URLSearchParams(link);
          navigate("/manager?" + query.toString());
        }
      } catch (error) {
        logger.withError(error).warn("Could not read The Mod Pit install link");
      }
    };
    const listener = listen(
      "mod-pit-install-requested",
      () => void drain(),
    ).then(async (remove) => {
      if (active) await drain();
      return remove;
    });
    void listener.catch((error) =>
      logger
        .withError(error)
        .warn("Could not listen for The Mod Pit install links"),
    );
    return () => {
      active = false;
      void listener.then(
        (remove) => remove(),
        () => undefined,
      );
    };
  }, [navigate]);
  return null;
}

function GamePanel({
  game,
  params,
  update,
}: {
  game: Game;
  params: URLSearchParams;
  update: (params: Record<string, string>) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const listing = params.get("listing");
  const inLibrary = params.get("view") === "library" && game.id !== "deadlock";
  const catalog = useQuery({
    queryKey: ["pit-catalog", game.id],
    queryFn: () => getCatalog(game.id),
    staleTime: 60000,
    enabled: inLibrary || !listing,
    refetchInterval: inLibrary ? 120000 : false,
  });
  const detail = useQuery({
    queryKey: ["pit-listing", game.id, listing],
    queryFn: () => getListing(game.id, listing ?? ""),
    enabled: !!listing && !inLibrary,
  });
  const library = useQuery({
    queryKey: ["pit-library", game.id],
    queryFn: () => getLibrary(game.id),
    enabled: inLibrary,
  });
  const mutate = useMutation<
    Library | void,
    Error,
    { op: Operation } | { link: InstallLink; replaceId?: string }
  >({
    mutationFn: (action) =>
      "link" in action
        ? game.id === "deadlock"
          ? installDeadlock(action.link)
          : install(action.link, action.replaceId)
        : operate(game.id, action.op),
    onMutate: () => {
      setError("");
      setStatus("");
    },
    onError: (failure) => setError(getErrorMessage(failure)),
    onSuccess: (result, action) => {
      if (result) client.setQueryData(["pit-library", game.id], result);
      if ("link" in action) {
        if (game.id === "deadlock") {
          navigate("/deadlock-tools");
          return;
        }
        if (action.replaceId) {
          setStatus(t("pit.libraryChanged"));
          return;
        }
        const item = result?.mods.find(
          (mod) =>
            mod.listing === action.link.listing &&
            mod.artifact === action.link.artifact,
        );
        const active = result?.profiles[result.active];
        const enabled =
          item && active?.enabled.includes(item.id) && result?.deployed;
        setStatus(t(enabled ? "pit.installed" : "pit.downloaded"));
        update({ game: game.id, view: "library" });
        return;
      }
      setStatus(
        t(action.op.type === "launch" ? "pit.steamRequested" : "pit.saved"),
      );
    },
  });
  const current = inLibrary ? library : listing ? detail : catalog;
  return (
    <main className='pit-main'>
      <div className='pit-heading'>
        <div>
          <p className='pit-game-kind'>
            {t(
              game.installMode === "managed"
                ? "pit.steamGame"
                : "pit.manualGame",
            )}
          </p>
          <h1>{game.name}</h1>
        </div>
        <div className='pit-heading-actions'>
          {game.id === "deadlock" ? (
            <Link className='pit-button pit-primary' to='/deadlock-tools'>
              <GameController size={19} />
              {t("pit.deadlockTools")}
            </Link>
          ) : (
            game.steamAppId && (
              <>
                <button
                  className='pit-button'
                  disabled={mutate.isPending}
                  onClick={() =>
                    mutate.mutate({ op: { type: "launch", modded: false } })
                  }>
                  {t("pit.launchStock")}
                </button>
                <button
                  className='pit-button pit-primary'
                  disabled={mutate.isPending}
                  onClick={() =>
                    mutate.mutate({ op: { type: "launch", modded: true } })
                  }>
                  <Play size={17} />
                  {t(
                    game.installMode === "managed"
                      ? "pit.launchModded"
                      : "pit.launchSteam",
                  )}
                </button>
              </>
            )
          )}
        </div>
      </div>
      <nav className='pit-tabs' aria-label={t("pit.gameViews")}>
        <button
          aria-current={!inLibrary ? "page" : undefined}
          onClick={() => update({ game: game.id })}>
          {t("pit.catalog")}
        </button>
        {game.id === "deadlock" ? (
          <Link to='/my-mods'>{t("pit.library")}</Link>
        ) : (
          <button
            aria-current={inLibrary ? "page" : undefined}
            onClick={() => update({ game: game.id, view: "library" })}>
            {t("pit.library")}
          </button>
        )}
      </nav>
      {game.id === "deadlock" && !listing && <DeadlockMigration />}
      {error && (
        <p className='pit-alert pit-failure' role='alert'>
          {error}
        </p>
      )}
      {status && (
        <p className='pit-alert' role='status'>
          {status}
        </p>
      )}
      {mutate.isPending && (
        <p className='pit-muted' role='status'>
          {t("pit.working")}
        </p>
      )}
      {current.isPending && <p className='pit-muted'>{t("pit.loading")}</p>}
      {current.isError && (
        <div className='pit-alert pit-failure' role='alert'>
          <p>{getErrorMessage(current.error)}</p>
          <button className='pit-button' onClick={() => void current.refetch()}>
            {t("pit.retry")}
          </button>
          {listing && (
            <button
              className='pit-button'
              onClick={() => update({ game: game.id })}>
              {t("pit.backCatalog")}
            </button>
          )}
        </div>
      )}
      {inLibrary && library.data && (
        <LibraryPanel
          game={game}
          library={library.data}
          listings={catalog.data?.items ?? []}
          checkingUpdates={catalog.isFetching}
          checkUpdates={() => void catalog.refetch()}
          installRelease={(link, replaceId) =>
            mutate.mutate({ link, replaceId })
          }
          busy={mutate.isPending}
          run={(op) => mutate.mutate({ op })}
          onError={setError}
        />
      )}
      {!inLibrary && listing && detail.data && (
        <ListingPanel
          key={listing}
          game={game}
          item={detail.data.item}
          releaseId={params.get("release")}
          artifactId={params.get("artifact")}
          pending={mutate.isPending}
          onOpenError={setError}
          onBack={() => update({ game: game.id })}
          onChoice={(release, artifact) => {
            const choice = { game: game.id, listing, release };
            update(artifact ? { ...choice, artifact } : choice);
          }}
          onInstall={(release, artifact) =>
            mutate.mutate({
              link: {
                game: game.id,
                listing,
                release: release.id,
                artifact: artifact.id,
              },
            })
          }
        />
      )}
      {!inLibrary && !listing && catalog.data && (
        <CatalogCards
          items={catalog.data.items}
          onSelect={(id) => update({ game: game.id, listing: id })}
        />
      )}
    </main>
  );
}

export default function PitManager() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["pit-games"],
    queryFn: getGames,
    staleTime: 300000,
  });
  const games = query.data?.games ?? defaultGames;
  const game =
    games.find((entry) => entry.id === params.get("game")) ?? defaultGames[0];

  return (
    <TauriAppWindowProvider>
      <div className='pit'>
        <WindowTitlebar className='pit-titlebar'>
          <div className='pit-title' data-tauri-drag-region>
            <img src={mark} alt='' />
            <span data-tauri-drag-region>{t("pit.manager")}</span>
          </div>
        </WindowTitlebar>
        <div className='pit-workspace'>
          <aside className='pit-sidebar'>
            <nav aria-label={t("pit.games")}>
              <p>{t("pit.games")}</p>
              {games.map((entry) => (
                <button
                  key={entry.id}
                  aria-current={game.id === entry.id ? "page" : undefined}
                  onClick={() => setParams({ game: entry.id })}>
                  <GameController size={18} />
                  <span>{entry.name}</span>
                </button>
              ))}
              {query.isError && (
                <button onClick={() => void query.refetch()}>
                  {t("pit.retryGames")}
                </button>
              )}
            </nav>
            <button
              className='pit-site'
              onClick={() => {
                void openUrl(SITE + "/mod-manager").catch(() =>
                  setError(t("pit.openFailed")),
                );
              }}>
              <ArrowSquareOut size={17} />
              {t("pit.siteAndUpdates")}
            </button>
            {error && (
              <p role='alert' className='pit-muted'>
                {error}
              </p>
            )}
          </aside>
          <GamePanel
            key={game.id}
            game={game}
            params={params}
            update={setParams}
          />
        </div>
      </div>
    </TauriAppWindowProvider>
  );
}
