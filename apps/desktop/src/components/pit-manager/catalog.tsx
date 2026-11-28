import {
  ArrowDown,
  ArrowSquareOut,
  ImageSquare,
  MagnifyingGlass,
} from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Artifact, Game, Listing, Release } from "./api";
import { fromGameBanana } from "./api";

export function CatalogCards({
  items,
  onSelect,
}: {
  items: Listing[];
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const matches = items.filter((item) =>
    `${item.title} ${item.author} ${item.description}`
      .toLowerCase()
      .includes(term),
  );
  const [page, setPage] = useState(1);
  return (
    <>
      <label className='pit-search'>
        <MagnifyingGlass size={19} />
        <input
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          placeholder={t("pit.search")}
          aria-label={t("pit.search")}
        />
      </label>
      {matches.length === 0 && (
        <p className='pit-muted'>{t("pit.noResults")}</p>
      )}
      <div className='pit-grid'>
        {matches.slice(0, page * 30).map((item) => (
          <button
            className='pit-card'
            key={item.id}
            onClick={() => onSelect(item.id)}>
            <div className='pit-card-image'>
              {item.images[0] ? (
                <img
                  loading='lazy'
                  src={item.images[0].url}
                  alt={item.images[0].alt}
                />
              ) : (
                <ImageSquare size={26} />
              )}
            </div>
            <div className='pit-card-copy'>
              <small>
                {item.source === "pit" ? t("pit.brand") : "GameBanana"}
              </small>
              <strong>{item.title}</strong>
              <span>{item.author}</span>
            </div>
          </button>
        ))}
      </div>
      {matches.length > page * 30 && (
        <button className='pit-button' onClick={() => setPage(page + 1)}>
          {t("pit.showMore")}
        </button>
      )}
    </>
  );
}

export function ListingPanel({
  game,
  item,
  releaseId,
  artifactId,
  pending,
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
          {item.releases.length > 0 && (
            <>
              <label>
                {t("pit.version")}
                <select
                  value={release?.id ?? ""}
                  onChange={(event) => onChoice(event.target.value)}>
                  {!release && (
                    <option value='' disabled>
                      {t("pit.unavailable")}
                    </option>
                  )}
                  {item.releases.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.version}
                    </option>
                  ))}
                </select>
              </label>
              {release && (
                <label>
                  {t("pit.edition")}
                  <select
                    value={artifact?.id ?? ""}
                    onChange={(event) =>
                      onChoice(release.id, event.target.value)
                    }>
                    {!artifact && (
                      <option value='' disabled>
                        {t("pit.unavailable")}
                      </option>
                    )}
                    {release.artifacts.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </label>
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
