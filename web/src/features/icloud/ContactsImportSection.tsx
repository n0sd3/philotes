import ImportContactsIcon from "@mui/icons-material/ImportContacts";
import type { IcloudAccount, IcloudContactsPreview, IcloudContactsResult } from "@philotes/shared";
import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, Link as MuiLink, List, ListItem, ListItemText, Paper, Radio, RadioGroup, Stack, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { LoadingState } from "../../components/LoadingState";
import { countsSummary } from "../transfer/countsSummary";
import { useIcloudAccounts, useImportIcloudContacts, usePreviewIcloudContacts } from "./api";
import { errorCode, icloudErrorMessage } from "./errors";

type Shown = { accountId: string; preview: IcloudContactsPreview };
const COUNT_KEYS = ["new", "duplicates", "unchanged", "changed", "removed", "ignored"] as const;

function ResultSummary({ result, onAgain }: { result: IcloudContactsResult; onAgain: () => void }) {
  const { t } = useTranslation();
  const created = countsSummary(t, result.created);
  return (
    <Stack spacing={2}>
      <Alert severity="success">
        <Typography variant="subtitle2">{t("icloud.contacts.result.title")}</Typography>
        <div>{created ? t("icloud.contacts.result.created", { summary: created }) : t("icloud.contacts.result.nothingCreated")}</div>
        {result.linked > 0 && <div>{t("icloud.contacts.result.linked", { count: result.linked })}</div>}
        {result.ignored > 0 && <div>{t("icloud.contacts.result.ignored", { count: result.ignored })}</div>}
        {result.changedAcknowledged + result.removedAcknowledged > 0 && (
          <div>{t("icloud.contacts.result.acknowledged", { changed: result.changedAcknowledged, removed: result.removedAcknowledged })}</div>
        )}
        {result.rejected > 0 && <div>{t("icloud.contacts.result.rejected", { count: result.rejected })}</div>}
        {result.warnings.map((w) => (
          <div key={w.code}>{t(`transfer.warnings.${w.code}`, { count: w.count })}</div>
        ))}
      </Alert>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} useFlexGap>
        <Button component={Link} to="/people" variant="contained">
          {t("icloud.contacts.result.viewPeople")}
        </Button>
        <Button onClick={onAgain}>{t("icloud.contacts.readAgain")}</Button>
      </Stack>
    </Stack>
  );
}

type PreviewProps = {
  preview: IcloudContactsPreview;
  importing: boolean;
  error: unknown;
  onImport: (input: { duplicates: "link" | "create"; ignore: number[] }) => void;
  onCancel: () => void;
  onReadAgain: () => void;
};

/** What the cards would create, link, or report. The apply step sends exactly the choices made here for this preview's token. */
function Preview({ preview, importing, error, onImport, onCancel, onReadAgain }: PreviewProps) {
  const { t } = useTranslation();
  const { counts } = preview;
  const [unchecked, setUnchecked] = useState<ReadonlySet<number>>(new Set());
  const [duplicates, setDuplicates] = useState<"link" | "create">("link");
  const nothing = counts.new + counts.changed + counts.removed === 0;
  // Unchecked rows are left out; checked duplicates are linked (nothing created) unless the owner asks to create them.
  // Only the people listed here are acted on; the rest of a cut-short preview waits for the next reading.
  const checked = preview.people.filter((p) => !unchecked.has(p.position));
  const willCreate = checked.length - (duplicates === "link" ? checked.filter((p) => p.duplicateOf).length : 0);
  const summary = COUNT_KEYS.flatMap((key) => (counts[key] > 0 ? [t(`icloud.contacts.counts.${key}`, { count: counts[key] })] : [])).join(" · ");
  const toggle = (position: number, on: boolean) => {
    const next = new Set(unchecked);
    if (on) next.delete(position);
    else next.add(position);
    setUnchecked(next);
  };

  return (
    <Stack spacing={2}>
      {nothing ? <Alert severity="info">{t("icloud.contacts.nothing")}</Alert> : <Typography>{summary}</Typography>}
      {!preview.complete && <Alert severity="warning">{t("icloud.contacts.incomplete")}</Alert>}
      {preview.groupsToCreate.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
          {t("icloud.contacts.groupsToCreate", { names: preview.groupsToCreate.join(", ") })}
        </Typography>
      )}
      {preview.warnings.length > 0 && (
        <Alert severity="info">
          {preview.warnings.map((w) => (
            <div key={w.code}>{t(`transfer.warnings.${w.code}`, { count: w.count })}</div>
          ))}
        </Alert>
      )}
      {counts.rejected > 0 && (
        <Alert severity="warning">
          <div>{t("icloud.contacts.rejectedTitle", { count: counts.rejected })}</div>
          {preview.rejected.map((r) => (
            <div key={r.position}>
              {t("icloud.contacts.rejectedItem", { position: r.position, reason: r.reason === "too_large" ? t("icloud.contacts.tooLarge") : t(`transfer.rejected.reasons.${r.reason}`) })}
            </div>
          ))}
        </Alert>
      )}

      {preview.people.length > 0 && (
        <Box>
          <Typography variant="subtitle2" component="h4">
            {t("icloud.contacts.newPeople")}
          </Typography>
          <List dense aria-label={t("icloud.contacts.newPeople")} sx={{ maxHeight: "320px", overflowY: "auto" }}>
            {preview.people.map((person) => {
              const name = person.displayName || t("icloud.contacts.unnamed");
              return (
                <ListItem key={person.position} disableGutters sx={{ flexWrap: "wrap", columnGap: 1 }}>
                  <Checkbox
                    edge="start"
                    checked={!unchecked.has(person.position)}
                    onChange={(e) => toggle(person.position, e.target.checked)}
                    slotProps={{ input: { "aria-label": t("icloud.contacts.select", { name }) } }}
                  />
                  <ListItemText
                    sx={{ flex: "1 1 160px", minWidth: 0 }}
                    primary={name}
                    secondary={[person.primaryPhone, person.primaryEmail].filter(Boolean).join(" · ") || undefined}
                    slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                  />
                  {person.duplicateOf && (
                    <Chip
                      size="small"
                      color="warning"
                      variant="outlined"
                      label={t("transfer.preview.duplicateOf", { name: person.duplicateOf.displayName })}
                      sx={{ maxWidth: "100%", height: "auto", "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere" } }}
                    />
                  )}
                </ListItem>
              );
            })}
          </List>
          <Typography variant="caption" color="text.secondary" component="p">
            {t("icloud.contacts.dontOffer")}
          </Typography>
          {counts.new > preview.people.length && (
            <Typography variant="caption" color="text.secondary" component="p">
              {t("icloud.contacts.newPeopleShown", { shown: preview.people.length, total: counts.new })}
            </Typography>
          )}
        </Box>
      )}

      {counts.duplicates > 0 && (
        <RadioGroup aria-label={t("icloud.contacts.duplicatesTitle")} value={duplicates} onChange={(e) => setDuplicates(e.target.value === "create" ? "create" : "link")}>
          <FormControlLabel value="link" control={<Radio />} label={t("icloud.contacts.duplicateLink")} />
          <FormControlLabel value="create" control={<Radio />} label={t("icloud.contacts.duplicateCreate")} />
        </RadioGroup>
      )}

      {preview.changed.length > 0 && (
        <Box>
          <Typography variant="subtitle2" component="h4">
            {t("icloud.contacts.changedTitle")}
          </Typography>
          <List dense aria-label={t("icloud.contacts.changedTitle")}>
            {preview.changed.map(({ person, fields }) => (
              <ListItem key={person.id} disableGutters>
                <ListItemText
                  primary={
                    <MuiLink component={Link} to={`/people/${person.id}`}>
                      {person.displayName}
                    </MuiLink>
                  }
                  secondary={fields.map((f) => t(`icloud.contacts.fields.${f}`)).join(", ")}
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                />
              </ListItem>
            ))}
          </List>
          <Typography variant="caption" color="text.secondary">
            {t("icloud.contacts.changedNote")}
          </Typography>
        </Box>
      )}

      {preview.removed.length > 0 && (
        <Box>
          <Typography variant="subtitle2" component="h4">
            {t("icloud.contacts.removedTitle")}
          </Typography>
          <List dense aria-label={t("icloud.contacts.removedTitle")}>
            {preview.removed.map(({ person }) => (
              <ListItem key={person.id} disableGutters>
                <ListItemText
                  primary={
                    <MuiLink component={Link} to={`/people/${person.id}`}>
                      {person.displayName}
                    </MuiLink>
                  }
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
                />
              </ListItem>
            ))}
          </List>
          <Typography variant="caption" color="text.secondary">
            {t("icloud.contacts.removedNote")}
          </Typography>
        </Box>
      )}

      {error != null && (
        <Alert
          severity="error"
          action={
            errorCode(error) === "ICLOUD_IMPORT_EXPIRED" && (
              <Button color="inherit" size="small" onClick={onReadAgain}>
                {t("icloud.contacts.readAgain")}
              </Button>
            )
          }
        >
          {icloudErrorMessage(t, error)}
        </Alert>
      )}

      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} useFlexGap>
        <Button variant="outlined" onClick={onCancel} disabled={importing}>
          {t("icloud.contacts.cancel")}
        </Button>
        {!nothing && (
          <Button variant="contained" loading={importing} onClick={() => onImport({ duplicates, ignore: [...unchecked].sort((a, b) => a - b) })}>
            {willCreate > 0 ? t("icloud.contacts.confirm", { count: willCreate }) : t("icloud.contacts.confirmEmpty")}
          </Button>
        )}
      </Stack>
    </Stack>
  );
}

/** Contacts of the owner's iCloud address books, read on demand, previewed, then imported. Shown only when an iCloud account exists. */
export function ContactsImportSection() {
  const { t } = useTranslation();
  const accounts = useIcloudAccounts();
  const preview = usePreviewIcloudContacts();
  const run = useImportIcloudContacts();
  const [shown, setShown] = useState<Shown | null>(null);
  const [result, setResult] = useState<IcloudContactsResult | null>(null);
  const section = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  const items = accounts.data?.items ?? [];

  // The link on the Connections page points here.
  useEffect(() => {
    if (hash === "#icloud" && items.length > 0) section.current?.scrollIntoView?.();
  }, [hash, items.length]);

  if (items.length === 0) return null;

  const read = (account: IcloudAccount) => {
    setResult(null);
    run.reset();
    preview.mutate(account.id, { onSuccess: (data) => setShown({ accountId: account.id, preview: data }) });
  };
  const reset = () => {
    setShown(null);
    setResult(null);
    preview.reset();
    run.reset();
  };
  const reading = preview.isPending ? preview.variables : null;

  return (
    <Paper component="section" id="icloud" ref={section} sx={{ p: 2 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
        {t("icloud.contacts.title")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t("icloud.contacts.description")}
      </Typography>
      <Stack spacing={3}>
        {items.map((account) => (
          <Stack key={account.id} spacing={2}>
            {result && shown?.accountId === account.id ? (
              <ResultSummary result={result} onAgain={() => read(account)} />
            ) : (
              !shown || shown.accountId !== account.id ? (
                <Button
                  variant="outlined"
                  startIcon={<ImportContactsIcon />}
                  loading={reading === account.id}
                  disabled={preview.isPending}
                  onClick={() => read(account)}
                  sx={{ alignSelf: "flex-start", maxWidth: "100%", overflowWrap: "anywhere" }}
                >
                  {t("icloud.contacts.read", { appleId: account.appleId })}
                </Button>
              ) : (
                <Preview
                  key={shown.preview.token}
                  preview={shown.preview}
                  importing={run.isPending}
                  error={run.error}
                  onCancel={reset}
                  onReadAgain={() => read(account)}
                  onImport={(input) => run.mutate({ accountId: account.id, input: { token: shown.preview.token, ...input } }, { onSuccess: setResult })}
                />
              )
            )}
            {reading === account.id && (
              <Box>
                <Typography variant="caption" color="text.secondary" aria-live="polite">
                  {t("icloud.contacts.reading")}
                </Typography>
                <LoadingState />
              </Box>
            )}
            {preview.isError && preview.variables === account.id && (
              <Alert
                severity="error"
                action={
                  <Button color="inherit" size="small" onClick={() => read(account)}>
                    {t("common.retry")}
                  </Button>
                }
              >
                {icloudErrorMessage(t, preview.error)}
              </Alert>
            )}
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}
