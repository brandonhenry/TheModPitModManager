import { ArrowDown, ArrowSquareOut } from "@phosphor-icons/react";
import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Artifact, Game, Listing, Release } from "./api";
import { fromGameBanana } from "./api";
import { PitSelect } from "./select";

export function ListingPanel({
  game,
  item,
  releaseId,
  artifactId,
  pending,
  updateAction,
  onInstall,
  onChoice,
  onBack,
  onOpenError,
}: {
  game: Game;
  item: Listing;
  releaseId: string | null;
  artifactId: string | null;
  pending: boolean;
  updateAction?: ReactNode;
  onInstall: (release: Release, artifact: Artifact) => void;
  onChoice: (release: string, artifact?: string) => void;
  onBack: () => void;
  onOpenError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const release = releaseId
    ? item.releases.find((entry) => entry.id === releaseId)
    : item.releases[0];
  const artifact = artifactId
    ? release?.artifacts.find((entry) => entry.id === artifactId)
    : release?.artifacts[0];
  const [image, setImage] = useState(0);
  const currentImage = item.images[image] ?? item.images[0];
  return (
    <article>
      <button className='pit-button' onClick={onBack}>
        {t("pit.backCatalog")}
      </button>
      <div className='pit-detail'>
        <div>
          {currentImage && (
            <img
              className='pit-preview'
              src={currentImage.url}
              alt={currentImage.alt}
            />
          )}
          {item.images.length > 1 && (
            <div className='pit-thumbs'>
              {item.images.map((entry, index) => (
                <button
                  key={entry.url}
                  aria-label={entry.alt}
                  aria-pressed={image === index}
                  onClick={() => setImage(index)}>
                  <img src={entry.url} alt='' />
                </button>
              ))}
            </div>
          )}
          <h2>{item.title}</h2>
          <p className='pit-muted'>
            {item.author} ·{" "}
            {item.source === "pit" ? t("pit.brand") : "GameBanana"}
          </p>
          <p className='pit-description'>{item.description}</p>
        </div>
        <aside className='pit-actions'>
          <h3>{t("pit.releaseOptions")}</h3>
          {item.compatibility && <p>{item.compatibility}</p>}
          {item.stats.downloads !== undefined && (
            <p>{t("pit.downloads", { count: item.stats.downloads })}</p>
          )}
          {updateAction}
          {item.releases.length > 0 && (
            <>
              <PitSelect
                label={t("pit.version")}
                value={release?.id ?? ""}
                options={item.releases.map((entry) => ({
                  value: entry.id,
                  label: entry.version,
                }))}
                onChange={onChoice}
                disabled={pending}
              />
              {release && (
                <PitSelect
                  label={t("pit.edition")}
                  value={artifact?.id ?? ""}
                  options={release.artifacts.map((entry) => ({
                    value: entry.id,
                    label: entry.label,
                  }))}
                  onChange={(value) => onChoice(release.id, value)}
                  disabled={pending}
                />
              )}
              {release?.notes && <p className='pit-muted'>{release.notes}</p>}
              {release && artifact && (
                <button
                  className='pit-button pit-primary'
                  disabled={pending}
                  onClick={() => onInstall(release, artifact)}>
                  <ArrowDown size={19} />
                  {pending
                    ? t("pit.working")
                    : artifact.installKind === "tekken-companion"
                      ? t("pit.downloadCompanion")
                      : t("pit.install")}
                </button>
              )}
            </>
          )}
          {item.source === "gamebanana" && game.id === "deadlock" && (
            <Link className='pit-button pit-primary' to={fromGameBanana(item)}>
              {t("pit.openDeadlockListing")}
            </Link>
          )}
          <button
            className='pit-button'
            onClick={() => {
              void openUrl(item.homepageUrl).catch(() =>
                onOpenError(t("pit.openFailed")),
              );
            }}>
            <ArrowSquareOut size={18} />
            {t(
              item.source === "gamebanana"
                ? "pit.openGameBanana"
                : "pit.openWebsite",
            )}
          </button>
        </aside>
      </div>
    </article>
  );
}
