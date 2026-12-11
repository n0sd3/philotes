import UploadFileIcon from "@mui/icons-material/UploadFile";
import { transferMaxContentBytes, type TransferFormat, type TransferResult } from "@philotes/shared";
import { Alert, Button, Paper, Stack, Typography } from "@mui/material";
import { type ChangeEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { LoadingState } from "../../components/LoadingState";
import { useImportFile, usePreviewImport } from "./api";
import { countsSummary } from "./countsSummary";
import { ImportPreview } from "./ImportPreview";
import { readFileText } from "./readFile";

type Picked = { name: string; format: TransferFormat; content: string };

function ResultSummary({ result, onAnother }: { result: TransferResult; onAnother: () => void }) {
  const { t } = useTranslation();
  const created = countsSummary(t, result.created);
  return (
    <Stack spacing={2}>
      <Alert severity="success">
        <Typography variant="subtitle2">{t("transfer.result.title")}</Typography>
        <div>{created ? t("transfer.result.created", { summary: created }) : t("transfer.result.nothingCreated")}</div>
        {result.skippedDuplicates > 0 && <div>{t("transfer.result.skippedDuplicates", { count: result.skippedDuplicates })}</div>}
        {result.rejected > 0 && <div>{t("transfer.result.rejected", { count: result.rejected })}</div>}
        {result.warnings.map((w) => (
          <div key={w.code}>{t(`transfer.warnings.${w.code}`, { count: w.count })}</div>
        ))}
      </Alert>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} useFlexGap>
        <Button component={Link} to="/people" variant="contained">
          {t("transfer.result.viewPeople")}
        </Button>
        <Button onClick={onAnother}>{t("transfer.result.another")}</Button>
      </Stack>
    </Stack>
  );
}

/** Choose a file, read it in the browser, preview, confirm, see the summary. */
export function ImportSection() {
  const { t } = useTranslation();
  const preview = usePreviewImport();
  const run = useImportFile();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [result, setResult] = useState<TransferResult | null>(null);

  const reset = () => {
    setPicked(null);
    setFileError(null);
    setResult(null);
    preview.reset();
    run.reset();
  };

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // choosing the same file again must fire a new change
    if (!file) return;
    reset();
    if (file.size > transferMaxContentBytes) return setFileError(t("transfer.import.tooBig"));
    try {
      const next: Picked = { name: file.name, format: /\.json$/i.test(file.name) ? "json" : "vcard", content: await readFileText(file) };
      setPicked(next);
      setSkipDuplicates(true);
      preview.mutate({ format: next.format, content: next.content });
    } catch {
      setFileError(t("transfer.import.unreadable"));
    }
  };

  const confirm = () => {
    if (picked) run.mutate({ format: picked.format, content: picked.content, skipDuplicates }, { onSuccess: setResult });
  };

  return (
    <Paper variant="outlined" component="section" sx={{ p: 2 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
        {t("transfer.import.title")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t("transfer.import.description")}
      </Typography>

      {result ? (
        <ResultSummary result={result} onAnother={reset} />
      ) : (
        <Stack spacing={2}>
          <Button component="label" variant={picked ? "outlined" : "contained"} startIcon={<UploadFileIcon />} sx={{ alignSelf: "flex-start" }}>
            {picked || fileError ? t("transfer.import.chooseAnother") : t("transfer.import.choose")}
            <input hidden type="file" accept=".vcf,.vcard,.json,text/vcard,application/json" aria-label={t("transfer.import.fileInput")} onChange={(e) => void choose(e)} />
          </Button>
          {fileError && <Alert severity="error">{fileError}</Alert>}
          {picked && preview.isPending && <LoadingState />}
          {preview.isError && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={() => picked && preview.mutate({ format: picked.format, content: picked.content })}>
                  {t("common.retry")}
                </Button>
              }
            >
              {apiErrorMessage(t, preview.error, "transfer")}
            </Alert>
          )}
          {picked && preview.data && (
            <ImportPreview
              fileName={picked.name}
              preview={preview.data}
              skipDuplicates={skipDuplicates}
              onSkipDuplicates={setSkipDuplicates}
              importing={run.isPending}
              error={run.error}
              onConfirm={confirm}
              onCancel={reset}
            />
          )}
        </Stack>
      )}
    </Paper>
  );
}
