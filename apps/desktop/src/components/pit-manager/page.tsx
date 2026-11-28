import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { getErrorMessage } from "@/lib/errors";
import logger from "@/lib/logger";
import { useCheckUpdates } from "@/hooks/use-check-updates";
import { usePersistedStore } from "@/lib/store";
import {
  defaultGames,
  getCatalog,
  getGames,
  getLibrary,
  getListing,
  installCatalogArtifact,
  operate,
} from "./api";
import type { Game, InstallLink, Library, Operation } from "./api";
import { ListingPanel } from "./catalog";
import { browseModsUrl, PIT_SOURCE } from "./game-switcher";
import { LibraryPanel } from "./library";
import { PitNativeUpdateButton } from "./native-update-button";
import { findLibraryUpdate } from "./release-selection";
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
  const selectedArtifact = params.get("artifact");
  const inLibrary = params.get("view") === "library" && game.id !== "deadlock";
  const nativeEntry = usePersistedStore((state) =>
    game.id === "deadlock" && listing
      ? state.localMods.find(
          (entry) =>
            entry.source?.sourceId === "the-mod-pit" &&
            entry.source.listingId === listing,
        )
      : undefined,
  );
  const { updatableMods } = useCheckUpdates();
  const catalog = useQuery({
    queryKey: ["pit-catalog", game.id],
    queryFn: () => getCatalog(game.id),
    staleTime: 60000,
    enabled: inLibrary,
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
    enabled: game.id !== "deadlock" && (inLibrary || !!listing),
  });
  const matching = library.data?.mods.filter(
    (entry) =>
      entry.listing === listing &&
      (!selectedArtifact || entry.artifact === selectedArtifact),
  );
  const installed = matching?.length === 1 ? matching[0] : undefined;
  const availableUpdate =
    installed && findLibraryUpdate(detail.data?.item, installed);
  const nativeUpdate =
    nativeEntry &&
    updatableMods.find(
      (candidate) => candidate.mod.remoteId === nativeEntry.remoteId,
    );
  const mutate = useMutation<
    Library | void,
    Error,
    { op: Operation } | { link: InstallLink; replaceId?: string }
  >({
    mutationFn: (action) =>
      "link" in action
        ? installCatalogArtifact(action.link, action.replaceId)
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
          navigate("/my-mods");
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
      setStatus(t("pit.saved"));
    },
  });
  const current = inLibrary ? library : detail;
  return (
    <main className='pit pit-main'>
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
      </div>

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
              onClick={() => navigate(browseModsUrl(game.id))}>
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
          artifactId={selectedArtifact}
          pending={mutate.isPending}
          updateAction={
            nativeEntry ? (
              <PitNativeUpdateButton update={nativeUpdate} />
            ) : availableUpdate && installed ? (
              <button
                className='pit-button pit-primary'
                disabled={mutate.isPending}
                onClick={() =>
                  mutate.mutate({
                    link: {
                      game: game.id,
                      listing,
                      release: availableUpdate.release.id,
                      artifact: availableUpdate.artifact.id,
                    },
                    replaceId: installed.id,
                  })
                }>
                {t("pit.updateMod")}
              </button>
            ) : undefined
          }
          onOpenError={setError}
          onBack={() =>
            navigate(
              browseModsUrl(
                game.id,
                detail.data.item.source === "pit" ? PIT_SOURCE : "gamebanana",
              ),
            )
          }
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
    </main>
  );
}

export default function PitManager() {
  const [params, setParams] = useSearchParams();
  const query = useQuery({
    queryKey: ["pit-games"],
    queryFn: getGames,
    staleTime: 300000,
  });
  const games = query.data?.games ?? defaultGames;
  const game =
    games.find((entry) => entry.id === params.get("game")) ?? defaultGames[0];
  if (
    !params.has("listing") &&
    (game.id === "deadlock" || params.get("view") !== "library")
  ) {
    return (
      <Navigate
        replace
        to={browseModsUrl(
          game.id,
          game.id === "deadlock" ? PIT_SOURCE : undefined,
        )}
      />
    );
  }
  return (
    <GamePanel key={game.id} game={game} params={params} update={setParams} />
  );
}
