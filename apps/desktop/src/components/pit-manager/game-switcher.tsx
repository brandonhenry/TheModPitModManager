import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@deadlock-mods/ui/components/select";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { defaultGames, getGames } from "./api";

export function useWorkspaceGame() {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  return location.pathname === "/manager"
    ? (query.get("game") ?? "deadlock")
    : "deadlock";
}

export function GameSwitcher() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const current = useWorkspaceGame();
  const catalog = useQuery({
    queryKey: ["pit-games"],
    queryFn: getGames,
    staleTime: 300_000,
  });
  const games = catalog.data?.games ?? defaultGames;
  const game = games.find((entry) => entry.id === current) ?? defaultGames[0];
  return (
    <Select
      value={game.id}
      onValueChange={(id) =>
        navigate(id === "deadlock" ? "/my-mods" : "/manager?game=" + id)
      }>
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
