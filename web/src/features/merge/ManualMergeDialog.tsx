import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FormDialog } from "../../components/FormDialog";
import { PersonPicker, type PersonOption } from "../../components/PersonPicker";

/** Pick any two people to merge, when no suggestion covers them. */
export function ManualMergeDialog({ onPicked, onClose }: { onPicked: (first: PersonOption, second: PersonOption) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [first, setFirst] = useState<PersonOption | null>(null);
  const [second, setSecond] = useState<PersonOption | null>(null);
  return (
    <FormDialog
      open
      title={t("merge.manualDialog.title")}
      submitLabel={t("merge.manualDialog.next")}
      onSubmit={() => first && second && onPicked(first, second)}
      onClose={onClose}
    >
      <PersonPicker label={t("merge.manualDialog.first")} value={first} onChange={setFirst} excludeIds={second ? [second.id] : []} />
      <PersonPicker label={t("merge.manualDialog.second")} value={second} onChange={setSecond} excludeIds={first ? [first.id] : []} />
    </FormDialog>
  );
}
