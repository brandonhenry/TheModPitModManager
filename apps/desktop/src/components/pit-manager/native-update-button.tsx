import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BatchUpdateDialog } from "@/components/my-mods/batch-update-dialog";
import { UpdateButton } from "@/components/my-mods/update-button";
import { getUpdatePercent } from "@/lib/mods/batch-update-progress";
import { usePersistedStore } from "@/lib/store";
import type { ModUpdateCandidate } from "@/types/mods";

export function PitNativeUpdateButton({
  update,
}: {
  update?: ModUpdateCandidate;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<ModUpdateCandidate | null>(null);
  const progress = usePersistedStore((state) => state.batchUpdateProgress);
  const candidate = selected ?? update;
  if (!candidate) return null;
  return (
    <>
      <UpdateButton
        updatePercent={getUpdatePercent(progress, candidate.mod.remoteId)}
        disabled={!!selected || !!progress}
        onClick={() => setSelected(candidate)}>
        {t("modDetail.updateMod")}
      </UpdateButton>
      <BatchUpdateDialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        updates={[candidate]}
        isSingleMod
        startImmediately
      />
    </>
  );
}
