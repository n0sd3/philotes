import CloseIcon from "@mui/icons-material/Close";
import { Alert, Box, Button, LinearProgress, Paper, Typography } from "@mui/material";
import type { AppleDriveFolder } from "@philotes/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { api, ApiError, toQuery } from "../../api/client";
import { appleKeys, uploadDriveFile } from "./api";
import { displayName } from "./displayName";
import { checkUpload, driveErrorText, hasUploaded } from "./driveHelpers";
import { SESSION_ERRORS } from "./helpers";

type Phase = "queued" | "sending" | "saving" | "done" | "failed";
export type UploadRow = { key: number; parent: string; name: string; file: File | null; phase: Phase; fraction: number; message: string | null };

/**
 * Files wait their turn and go one at a time into the folder that was open when they were added. A file is refused
 * before any byte leaves for a reason the browser can know (too big, a name iCloud refuses, a name already there).
 */
export function useUploadQueue(parent: string, listedNames: string[], canWrite: boolean) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<UploadRow[]>([]);
  const cancels = useRef(new Map<number, () => void>());
  const started = useRef(new Set<number>());
  const counter = useRef(0);
  const patch = (key: number, change: Partial<UploadRow>) => setRows((old) => old.map((r) => (r.key === key ? { ...r, ...change } : r)));

  const add = (files: File[]) => {
    const added: UploadRow[] = [];
    for (const file of files) {
      const queued = [...rows, ...added].filter((r) => r.parent === parent && (r.phase === "queued" || r.phase === "sending" || r.phase === "saving")).map((r) => r.name);
      const check = checkUpload(file, [...listedNames, ...queued]);
      const key = ++counter.current;
      added.push(
        check.ok
          ? { key, parent, name: check.name, file, phase: "queued", fraction: 0, message: null }
          : {
              key,
              parent,
              name: file.name,
              file: null,
              phase: "failed",
              fraction: 0,
              message: check.reason === "exists" ? t("apple.files.nameTaken", { name: displayName(file.name) }) : t(`apple.files.upload.${check.reason}`),
            },
      );
    }
    setRows((old) => [...old, ...added]);
  };

  const run = async (row: UploadRow) => {
    if (!row.file || started.current.has(row.key)) return;
    started.current.add(row.key);
    let sent = false;
    patch(row.key, { phase: "sending" });
    const { promise, cancel } = uploadDriveFile(row.parent, row.name, row.file, {
      onProgress: (fraction) => patch(row.key, { fraction }),
      onSent: () => {
        sent = true;
        cancels.current.delete(row.key);
        patch(row.key, { phase: "saving", fraction: 1 });
      },
    });
    cancels.current.set(row.key, cancel);
    try {
      await promise;
      patch(row.key, { phase: "done", file: null, message: null });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      if (code === "UPLOAD_CANCELLED") setRows((old) => old.filter((r) => r.key !== row.key));
      else if (code === "APPLE_UNCONFIRMED" || (sent && code === "NETWORK_ERROR")) {
        // It may have reached iCloud: the folder says whether a file of this name and size is there.
        const fresh = await queryClient
          .fetchQuery({ queryKey: appleKeys.driveFolder(row.parent), queryFn: () => api.get<AppleDriveFolder>(`/apple/drive/items${toQuery({ parent: row.parent })}`), staleTime: 0 })
          .catch(() => null);
        if (fresh && hasUploaded(fresh.items, row.name, row.file.size)) patch(row.key, { phase: "done", file: null, message: null });
        else patch(row.key, { phase: "failed", file: null, message: t("apple.files.upload.unconfirmed") });
      } else {
        if (SESSION_ERRORS.includes(code) || code === "APPLE_NOT_SYNCED") void queryClient.invalidateQueries({ queryKey: appleKeys.status });
        patch(row.key, { phase: "failed", file: null, message: driveErrorText(t, error, row.name) });
      }
    } finally {
      cancels.current.delete(row.key);
      void queryClient.invalidateQueries({ queryKey: appleKeys.drive });
    }
  };

  // Leaving the page stops what has not sent its last byte; a file that is already with Apple is left to finish.
  useEffect(() => () => cancels.current.forEach((cancel) => cancel()), []);

  useEffect(() => {
    if (!canWrite || rows.some((r) => r.phase === "sending" || r.phase === "saving")) return;
    const next = rows.find((r) => r.phase === "queued");
    if (next) void run(next);
    // `run` only reads refs and stable setters; the queue is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, canWrite]);

  const dismiss = (key: number) => setRows((old) => old.filter((r) => r.key !== key));
  return { rows, add, dismiss, cancel: (key: number) => cancels.current.get(key)?.() };
}

/** One row per file: the name, the progress and Cancel while bytes are going out; "Saving to iCloud…" once the last one has left. */
export function UploadRows({ rows, onDismiss, onCancel }: { rows: UploadRow[]; onDismiss: (key: number) => void; onCancel: (key: number) => void }) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  return (
    <Paper sx={{ mb: 2, p: 2, display: "flex", flexDirection: "column", gap: 2 }} aria-label={t("apple.files.upload.label")} role="region">
      {rows.map((row) => (
        <Box key={row.key} sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
              {displayName(row.name)}
            </Typography>
            {row.phase === "failed" ? (
              <Alert severity="warning" sx={{ mt: 1 }}>
                {row.message}
              </Alert>
            ) : row.phase === "done" ? (
              <Typography variant="caption" color="text.secondary">
                {t("apple.files.upload.done")}
              </Typography>
            ) : row.phase === "queued" ? (
              <Typography variant="caption" color="text.secondary">
                {t("apple.files.upload.queued")}
              </Typography>
            ) : row.phase === "saving" ? (
              <>
                <Typography variant="caption" color="text.secondary">
                  {t("apple.files.upload.saving")}
                </Typography>
                <LinearProgress aria-label={t("apple.files.upload.saving")} />
              </>
            ) : (
              <LinearProgress variant="determinate" value={Math.round(row.fraction * 100)} aria-label={t("apple.files.upload.progress", { name: displayName(row.name) })} />
            )}
          </Box>
          {row.phase === "sending" && (
            <Button size="small" variant="outlined" aria-label={t("apple.files.upload.cancelNamed", { name: displayName(row.name) })} onClick={() => onCancel(row.key)}>
              {t("common.cancel")}
            </Button>
          )}
          {(row.phase === "queued" || row.phase === "done" || row.phase === "failed") && (
            <RowActionIconButton aria-label={t(row.phase === "queued" ? "apple.files.upload.cancelNamed" : "apple.files.upload.dismiss", { name: displayName(row.name) })} onClick={() => onDismiss(row.key)}>
              <CloseIcon fontSize="small" />
            </RowActionIconButton>
          )}
        </Box>
      ))}
    </Paper>
  );
}
