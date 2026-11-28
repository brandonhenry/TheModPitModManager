import type { ModDto } from "@deadlock-mods/shared";
import { Alert, AlertDescription } from "@deadlock-mods/ui/components/alert";
import { Button } from "@deadlock-mods/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@deadlock-mods/ui/components/select";
import { SearchInput } from "@deadlock-mods/ui/components/search-input";
import { RefreshCw } from "@deadlock-mods/ui/icons";
import { toast } from "@deadlock-mods/ui/components/sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { getErrorMessage } from "@/lib/errors";
import ModCard from "@/components/mod-browsing/mod-card";
import {
  getCatalog,
  installCatalogArtifact,
  type InstallLink,
  type Listing,
} from "@/components/pit-manager/api";
import {
  ALL_CATALOG_SOURCES,
  PIT_SOURCE,
} from "@/components/pit-manager/game-switcher";
import { ModsPageSkeleton } from "./mods-page-skeleton";

function listingCard(item: Listing): ModDto {
  // The site catalog uses its own IDs and categories.
  const id = `pit:${item.gameId}:${item.id}`;
  return {
    id,
    remoteId: id,
    name: item.title,
    description: item.description,
    remoteUrl: item.homepageUrl,
    author: item.author,
    images: item.images.map((image) => image.url),
    category: "",
    likes: 0,
    modAuthorId: null,
    downloadable: false,
    remoteAddedAt: new Date(0),
    remoteUpdatedAt: new Date(listingTime(item)),
    tags: [],
    hero: null,
    isAudio: false,
    isMap: false,
    audioUrl: null,
    downloadCount: item.stats.downloads ?? 0,
    isNSFW: false,
    isObsolete: null,
    isBlacklisted: false,
    blacklistReason: null,
    blacklistedAt: null,
    blacklistedBy: null,
    overrides: null,
    filesUpdatedAt: null,
    metadata: null,
    dependencies: null,
    createdAt: null,
    updatedAt: null,
  };
}

function listingTime(item: Listing) {
  return Date.parse(item.updatedAt ?? "") || 0;
}

export function PitSourceCatalog({
  game,
  source,
}: {
  game: string;
  source: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const download = useMutation({
    mutationFn: (link: InstallLink) => installCatalogArtifact(link),
    onSuccess: (library, link) => {
      if (!library) {
        toast.success(t("pit.installed"));
        return;
      }
      queryClient.setQueryData(["pit-library", link.game], library);
      const item = library.mods.find(
        (mod) => mod.listing === link.listing && mod.artifact === link.artifact,
      );
      const profile = library.profiles[library.active];
      const enabled =
        item && profile?.enabled.includes(item.id) && library.deployed;
      toast.success(t(enabled ? "pit.installed" : "pit.downloaded"));
    },
    onError: (error) => toast.error(getErrorMessage(error)),
    meta: { skipGlobalErrorHandler: true },
  });
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(30);
  const [sort, setSort] = useState("catalog");
  const catalog = useQuery({
    queryKey: ["pit-catalog", game],
    queryFn: () => getCatalog(game),
    staleTime: 60_000,
  });
  const term = search.trim().toLowerCase();
  const items =
    catalog.data?.items.filter(
      (item) =>
        (source === ALL_CATALOG_SOURCES ||
          item.source === (source === PIT_SOURCE ? "pit" : "gamebanana")) &&
        `${item.title} ${item.author} ${item.description}`
          .toLowerCase()
          .includes(term),
    ) ?? [];

  if (sort === "updated") items.sort((a, b) => listingTime(b) - listingTime(a));
  if (sort === "downloads")
    items.sort((a, b) => (b.stats.downloads ?? 0) - (a.stats.downloads ?? 0));
  if (sort === "title") items.sort((a, b) => a.title.localeCompare(b.title));

  const startDownload = (item: Listing, detailsUrl: string) => {
    if (item.source === "gamebanana") {
      void openUrl(item.homepageUrl).catch(() =>
        toast.error(t("pit.openFailed")),
      );
      return;
    }
    const release = item.releases[0];
    const artifact = release?.artifacts[0];
    if (
      item.releases.length === 1 &&
      release?.artifacts.length === 1 &&
      artifact
    ) {
      download.mutate({
        game,
        listing: item.id,
        release: release.id,
        artifact: artifact.id,
      });
      return;
    }
    navigate(detailsUrl);
  };

  return (
    <div className='flex min-h-0 flex-1 flex-col gap-4'>
      <div className='flex items-center gap-2'>
        <SearchInput
          className='min-w-0 flex-1'
          aria-label={t("pit.search")}
          placeholder={t("pit.search")}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setLimit(30);
          }}
        />
        <Select
          value={sort}
          onValueChange={(value) => {
            setSort(value);
            setLimit(30);
          }}>
          <SelectTrigger aria-label={t("pit.sort")} className='w-auto min-w-36'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='catalog'>{t("pit.catalogOrder")}</SelectItem>
            <SelectItem value='updated'>{t("pit.recentlyUpdated")}</SelectItem>
            <SelectItem value='downloads'>{t("pit.mostDownloaded")}</SelectItem>
            <SelectItem value='title'>{t("pit.titleAscending")}</SelectItem>
          </SelectContent>
        </Select>
        <Button
          aria-label={t("pit.retry")}
          variant='outline'
          size='icon'
          disabled={catalog.isFetching}
          onClick={() => void catalog.refetch()}>
          <RefreshCw className='size-4' />
        </Button>
      </div>
      {catalog.error && (
        <Alert variant='warning'>
          <AlertDescription>{catalog.error.message}</AlertDescription>
        </Alert>
      )}
      {catalog.isPending && <ModsPageSkeleton />}
      <div className='min-h-0 flex-1 overflow-y-auto pb-4'>
        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'>
          {items.slice(0, limit).map((item) => {
            const to =
              "/manager?" + new URLSearchParams({ game, listing: item.id });
            const downloadable =
              item.source === "gamebanana" ||
              item.releases.some((release) => release.artifacts.length > 0);
            return (
              <ModCard
                key={item.id}
                mod={listingCard(item)}
                catalogEntry={{
                  to,
                  sourceLabel:
                    item.source === "pit" ? t("pit.brand") : "GameBanana",
                  imageAlt: item.images[0]?.alt,
                  downloads: item.stats.downloads,
                  download: downloadable
                    ? {
                        label: t("pit.downloadMod", { name: item.title }),
                        busy:
                          download.isPending &&
                          download.variables?.listing === item.id,
                        disabled: download.isPending,
                        run: () => startDownload(item, to),
                      }
                    : undefined,
                }}
              />
            );
          })}
        </div>
        {catalog.isSuccess && items.length === 0 && (
          <p className='py-12 text-center text-sm text-muted-foreground'>
            {t("pit.noResults")}
          </p>
        )}
        {items.length > limit && (
          <Button
            className='my-4'
            variant='outline'
            onClick={() => setLimit((count) => count + 30)}>
            {t("pit.showMore")}
          </Button>
        )}
      </div>
    </div>
  );
}
