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
    <section className='pit-import' aria-label={t("pit.previousDeadlock")}>
      <div>
        <strong>{t("pit.previousDeadlock")}</strong>
        <p>{t("pit.previousDeadlockDetails", detected.data)}</p>
      </div>
      <button
        className='pit-button'
        disabled={importer.isPending}
        onClick={() => importer.mutate()}>
        {t(importer.isPending ? "pit.importingDeadlock" : "pit.importDeadlock")}
      </button>
      {importer.isError && (
        <p className='pit-alert pit-failure' role='alert'>
          {getErrorMessage(importer.error)}
        </p>
      )}
    </section>
  );
}
