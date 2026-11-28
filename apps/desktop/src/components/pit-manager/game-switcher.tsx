import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@deadlock-mods/ui/components/select";
import { Button } from "@deadlock-mods/ui/components/button";
import { toast } from "@deadlock-mods/ui/components/sonner";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { getErrorMessage } from "@/lib/errors";
import { defaultGames, getGames, operate } from "./api";

export const PIT_SOURCE = "themodpit";
export const ALL_CATALOG_SOURCES = "all";

export function browseModsUrl(game: string, source?: string) {
  const query = new URLSearchParams();
  if (game !== "deadlock") query.set("game", game);
  if (source) query.set("source", source);
  const search = query.toString();
  return search ? "/mods?" + search : "/mods";
}

export function useWorkspaceGame() {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  return ["/mods", "/manager"].includes(location.pathname)
    ? (query.get("game") ?? "deadlock")
    : "deadlock";
}

function useCatalogGames() {
  const catalog = useQuery({
    queryKey: ["pit-games"],
    queryFn: getGames,
    staleTime: 300_000,
  });
  return catalog.data?.games ?? defaultGames;
}

export function BrowseGames() {
  const { t } = useTranslation();
  const current = useWorkspaceGame();
  const games = useCatalogGames();

  return (
    <nav
      aria-label={t("pit.exploreGames")}
      className='mb-4 flex flex-wrap items-center gap-2'>
      <span className='mr-1 text-sm font-medium text-muted-foreground'>
        {t("pit.exploreGames")}
      </span>
      {games.map((game) => (
        <Button
          key={game.id}
          size='sm'
          variant={game.id === current ? "secondary" : "outline"}
          asChild>
          <Link
            aria-current={game.id === current ? "page" : undefined}
            to={browseModsUrl(game.id)}>
            {game.name}
          </Link>
        </Button>
      ))}
    </nav>
  );
}

export function GameSwitcher() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const current = useWorkspaceGame();
  const games = useCatalogGames();
  const game = games.find((entry) => entry.id === current) ?? defaultGames[0];
  return (
    <Select value={game.id} onValueChange={(id) => navigate(browseModsUrl(id))}>
      <SelectTrigger
        aria-label={t("pit.game")}
        className='h-7 w-[9.5rem] bg-background px-2 text-xs normal-case'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {games.map((entry) => (
          <SelectItem key={entry.id} value={entry.id}>
            {entry.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function GameLaunchControls() {
  const { t } = useTranslation();
  const current = useWorkspaceGame();
  const game = useCatalogGames().find((entry) => entry.id === current);
  const launch = useMutation({
    mutationFn: (modded: boolean) =>
      operate(current, { type: "launch", modded }),
    onSuccess: () => toast.success(t("pit.steamRequested")),
    onError: (error) => toast.error(getErrorMessage(error)),
    meta: { skipGlobalErrorHandler: true },
  });

  if (!game?.steamAppId || current === "deadlock") return null;
  return (
    <>
      <Button
        className='h-7 text-xs'
        disabled={launch.isPending}
        size='sm'
        variant='outline'
        onClick={() => launch.mutate(false)}>
        {t("pit.launchStock")}
      </Button>
      <Button
        className='h-7 text-xs'
        disabled={launch.isPending}
        size='sm'
        onClick={() => launch.mutate(true)}>
        {t("pit.launchModded")}
      </Button>
    </>
  );
}
