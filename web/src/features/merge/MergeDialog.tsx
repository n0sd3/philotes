import type { MergeScalarField, Person } from "@philotes/shared";
import { Alert, Box, FormControl, FormControlLabel, FormLabel, Paper, Radio, RadioGroup, Stack, Typography } from "@mui/material";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ErrorState } from "../../components/ErrorState";
import { FormDialog } from "../../components/FormDialog";
import { LoadingState } from "../../components/LoadingState";
import { usePerson } from "../people/api";
import { useMergePeople } from "./api";
import { buildKeep, conflictingFields, type MergeChoices } from "./mergeChoices";

export type MergeCandidate = { id: string; displayName: string };

function fieldText(t: TFunction, field: MergeScalarField, person: Person): string {
  const value = person[field];
  return field === "keepInTouchDays" ? t("merge.dialog.daysValue", { count: Number(value) }) : String(value);
}

/** What the owner sees of one person: enough to tell the two apart. */
function PersonCard({ person, stays }: { person: Person; stays: boolean }) {
  const points = person.contactPoints.filter((p) => p.kind === "email" || p.kind === "phone").map((p) => p.value);
  const lines = [...points, person.groups.map((g) => g.name).join(", ")].filter(Boolean);
  return (
    <Paper
      sx={{
        p: 2,
        flex: 1,
        minWidth: 0,
        // Who stays: the selected mark (tint and a 1px inset outline), not a border colour alone.
        ...(stays && { bgcolor: "brand.tint", boxShadow: (theme) => `inset 0 0 0 1px ${theme.palette.brand.focus}` }),
      }}
    >
      <Typography variant="subtitle1" sx={{ overflowWrap: "anywhere" }}>
        {person.displayName}
      </Typography>
      {lines.map((line) => (
        <Typography key={line} variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
          {line}
        </Typography>
      ))}
    </Paper>
  );
}

/** Merge dialog: pick who stays, the value to keep where the two disagree, and confirm. */
function MergeForm({ first, second, onClose }: { first: Person; second: Person; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const merge = useMergePeople();
  const [winnerId, setWinnerId] = useState(first.id);
  const [choices, setChoices] = useState<MergeChoices>({});
  const winner = winnerId === first.id ? first : second;
  const other = winner === first ? second : first;

  const submit = () =>
    merge.mutate(
      { winnerId, input: { otherId: other.id, keep: buildKeep(winnerId, choices) } },
      { onSuccess: () => navigate(`/people/${winnerId}`) },
    );

  return (
    <FormDialog
      open
      title={t("merge.dialog.title")}
      submitLabel={t("merge.dialog.submit")}
      loading={merge.isPending}
      error={merge.isError ? apiErrorMessage(t, merge.error, "merge") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
        <PersonCard person={first} stays={winner === first} />
        <PersonCard person={second} stays={winner === second} />
      </Stack>
      <FormControl component="fieldset" fullWidth>
        <FormLabel component="legend">{t("merge.dialog.keepWho")}</FormLabel>
        <RadioGroup
          value={winnerId}
          onChange={(_, id) => {
            setWinnerId(id);
            setChoices({});
          }}
        >
          {[first, second].map((p) => (
            <FormControlLabel key={p.id} value={p.id} control={<Radio />} label={t("merge.dialog.keepNamed", { name: p.displayName })} />
          ))}
        </RadioGroup>
      </FormControl>
      {conflictingFields(winner, other).length > 0 && (
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            {t("merge.dialog.fields")}
          </Typography>
          <Stack spacing={1}>
            {conflictingFields(winner, other).map((field) => (
              <FormControl key={field} component="fieldset" fullWidth>
                <FormLabel component="legend">{t(`merge.fieldNames.${field}`)}</FormLabel>
                <RadioGroup value={choices[field] ?? winnerId} onChange={(_, id) => setChoices({ ...choices, [field]: id })}>
                  {[winner, other].map((p) => (
                    <FormControlLabel
                      key={p.id}
                      value={p.id}
                      control={<Radio />}
                      label={fieldText(t, field, p)}
                      sx={{ overflowWrap: "anywhere" }}
                    />
                  ))}
                </RadioGroup>
              </FormControl>
            ))}
          </Stack>
        </Box>
      )}
      <Alert severity="warning">
        {t("merge.dialog.summary", { winner: winner.displayName, other: other.displayName })}{" "}
        {t("merge.dialog.warning", { other: other.displayName })}
      </Alert>
    </FormDialog>
  );
}

/** Loads both people, then shows the merge form. */
export function MergeDialog({ first, second, onClose }: { first: MergeCandidate; second: MergeCandidate; onClose: () => void }) {
  const { t } = useTranslation();
  const a = usePerson(first.id);
  const b = usePerson(second.id);
  if (a.data && b.data) return <MergeForm first={a.data} second={b.data} onClose={onClose} />;
  return (
    <FormDialog open title={t("merge.dialog.title")} onSubmit={() => undefined} onClose={onClose}>
      {a.isError || b.isError ? (
        <ErrorState error={a.error ?? b.error} onRetry={() => void (a.isError ? a : b).refetch()} />
      ) : (
        <LoadingState />
      )}
    </FormDialog>
  );
}
