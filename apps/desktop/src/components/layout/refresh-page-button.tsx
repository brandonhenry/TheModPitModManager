import { Button } from "@deadlock-mods/ui/components/button";
import { toast } from "@deadlock-mods/ui/components/sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@deadlock-mods/ui/components/tooltip";
import { RefreshCw } from "@deadlock-mods/ui/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { matchPath, useLocation } from "react-router";
import {
  PIT_SOURCE,
  useWorkspaceGame,
} from "@/components/pit-manager/game-switcher";
import {
  CATALOG_SYNC_KEY,
  useCatalogSyncMutation,
} from "@/hooks/use-gamebanana-catalog-sync";
import {
  getNativeSourceRecord,
  isNativeSourceMod,
  refreshNativeSource,
} from "@/lib/mod-sources";
import { createLogger } from "@/lib/logger";
import { cn } from "@/lib/utils";

const logger = createLogger("page-refresh");
const cooldownMs = 5_000;

export function RefreshPageButton() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { pathname, search } = useLocation();
  const game = useWorkspaceGame();
  const catalog = useCatalogSyncMutation();
  const nextRefresh = useRef(0);
  const [cooldown, setCooldown] = useState(false);
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown(false), cooldownMs);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const refresh = useMutation({
    mutationFn: async () => {
      const source = new URLSearchParams(search).get("source") ?? "gamebanana";
      const store = pathname === "/mods" && game === "deadlock";
      const remoteId = matchPath("/mods/:id", pathname)?.params.id;
      try {
        if (remoteId && isNativeSourceMod(remoteId)) {
          const { source: registry } = await getNativeSourceRecord(remoteId);
          if (registry.enabled && !registry.removed)
            await refreshNativeSource(registry.key);
        } else if (store && source !== "gamebanana" && source !== PIT_SOURCE) {
          await refreshNativeSource(source);
        } else if (
          (pathname === "/maps" || (store && source === "gamebanana")) &&
          !queryClient.isMutating({ mutationKey: CATALOG_SYNC_KEY })
        ) {
          await catalog.mutateAsync(false);
        }
      } finally {
        await queryClient.refetchQueries(
          { type: "active" },
          { cancelRefetch: false },
        );
      }
    },
    meta: { skipGlobalErrorHandler: true },
    onError: (error) => {
      logger.withError(error).warn("Page refresh did not complete");
      toast.error(t("pit.refreshPageFailed"));
    },
  });
  const label = t(
    refresh.isPending
      ? "pit.refreshingPage"
      : cooldown
        ? "pit.refreshPageCooldown"
        : "pit.refreshPage",
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className='inline-flex shrink-0'>
          <Button
            type='button'
            size='icon'
            variant='outline'
            className='size-7'
            aria-label={t("pit.refreshPage")}
            aria-busy={refresh.isPending}
            disabled={refresh.isPending || cooldown}
            onClick={() => {
              if (refresh.isPending || Date.now() < nextRefresh.current) return;
              nextRefresh.current = Date.now() + cooldownMs;
              setCooldown(true);
              refresh.mutate();
            }}>
            <RefreshCw
              aria-hidden
              className={cn(
                "size-3.5",
                refresh.isPending && "motion-safe:animate-spin",
              )}
            />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
