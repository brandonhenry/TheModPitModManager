import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@deadlock-mods/ui/components/alert";
import { Button } from "@deadlock-mods/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { useTranslation } from "react-i18next";
import { getErrorMessage } from "@/lib/errors";
import { flushPendingWrites } from "@/lib/store/storage";

type Detected = { mods: number; profiles: number };

export function DeadlockMigration() {
  const { t } = useTranslation();
  const detected = useQuery({
    queryKey: ["pit-deadlock-migration"],
    queryFn: () => invoke<Detected | null>("pit_detect_deadlock"),
    staleTime: 60_000,
    retry: false,
  });
  const importer = useMutation({
    mutationFn: async () => {
      await flushPendingWrites();
      await invoke("pit_import_deadlock");
      await relaunch();
    },
  });
  if (!detected.data) return null;
  return (
    <Alert
      className='mb-4 flex flex-wrap items-center justify-between gap-3'
      aria-label={t("pit.previousDeadlock")}>
      <div>
        <AlertTitle>{t("pit.previousDeadlock")}</AlertTitle>
        <AlertDescription>
          {t("pit.previousDeadlockDetails", detected.data)}
        </AlertDescription>
      </div>
      <Button
        size='sm'
        disabled={importer.isPending}
        onClick={() => importer.mutate()}>
        {t(importer.isPending ? "pit.importingDeadlock" : "pit.importDeadlock")}
      </Button>
      {importer.isError && (
        <p className='w-full text-sm text-destructive' role='alert'>
          {getErrorMessage(importer.error)}
        </p>
      )}
    </Alert>
  );
}
