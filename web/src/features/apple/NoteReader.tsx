import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import RestoreFromTrashIcon from "@mui/icons-material/RestoreFromTrash";
import { Alert, Box, Button, Chip, List, ListItemButton, ListItemText, Stack, Typography } from "@mui/material";
import type { AppleNote, AppleNoteFolder } from "@philotes/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { useAccountTimeZone } from "../../app/auth";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { BaseModal } from "../../components/BaseModal";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { LoadingState } from "../../components/LoadingState";
import tokens from "../../theme/tokens.json";
import { formatInstant } from "../dates/format";
import { MessageFrame } from "../mail/MessageFrame";
import { DataError } from "./AppleGate";
import { useAppleNote, useFileAppleNote, type NoteFiling } from "./api";
import { DEFAULT_FOLDER_ID, folderLabel, targetFolders } from "./helpers";

/** Text of a failed move, trash or restore: the read-only reason, or what may have happened. */
export function noteErrorText(t: ReturnType<typeof useTranslation>["t"], error: unknown): string {
  if (error instanceof ApiError && error.code === "APPLE_NOTE_READ_ONLY") {
    const reason = typeof error.details?.reason === "string" ? error.details.reason : "locked";
    return t([`apple.readOnly.${reason}`, "apple.readOnly.locked"]);
  }
  return apiErrorMessage(t, error, "apple");
}

/** A list of folders to file a note in; picking one files it. */
function FolderPicker({ title, folders, current, withDefault, loading, error, onPick, onClose }: { title: string; folders: AppleNoteFolder[]; current: string | null; withDefault: boolean; loading: boolean; error?: string; onPick: (folderId: string | undefined) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const rows = targetFolders(folders, current).filter((r) => !withDefault || r.folder.id !== DEFAULT_FOLDER_ID);
  return (
    <BaseModal open title={title} loading={loading} onClose={onClose} maxWidth="xs">
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      <List aria-label={title} disablePadding sx={{ display: "grid", gap: "8px" }}>
        {withDefault && (
          <ListItemButton disabled={loading} onClick={() => onPick(undefined)} sx={{ bgcolor: "action.hover", borderRadius: `${tokens.radius.md}px` }}>
            <ListItemText primary={t("apple.notes.defaultFolder")} slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }} />
          </ListItemButton>
        )}
        {rows.map(({ folder, depth }) => (
          <ListItemButton key={folder.id} disabled={loading} onClick={() => onPick(folder.id)} sx={{ bgcolor: "action.hover", borderRadius: `${tokens.radius.md}px`, pl: 2 + depth * 2 }}>
            <ListItemText primary={folderLabel(t, folder)} slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }} />
          </ListItemButton>
        ))}
      </List>
    </BaseModal>
  );
}

type Props = { id: string; folders: AppleNoteFolder[]; canWrite: boolean; onBack?: () => void; onLeave: () => void };

/** One note: its sanitised content in the sandboxed frame, its state, and the few things that can be done to it. */
export function NoteReader({ id, folders, canWrite, onBack, onLeave }: Props) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const note = useAppleNote(id);
  const [dialog, setDialog] = useState<"move" | "restore" | "trash" | null>(null);
  const file = useFileAppleNote(
    (_, filing: NoteFiling) => {
      setDialog(null);
      if (filing.action === "trash") onLeave();
    },
    () => undefined,
  );
  const close = () => {
    setDialog(null);
    file.reset();
  };

  const back = onBack && (
    <Button startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ mb: 2 }}>
      {t("apple.notes.back")}
    </Button>
  );
  if (note.isPending) {
    return (
      <>
        {back}
        <LoadingState />
      </>
    );
  }
  if (note.isError) {
    return (
      <>
        {back}
        <DataError error={note.error} service="notes" onRetry={() => void note.refetch()} />
      </>
    );
  }
  const n: AppleNote = note.data;
  const noteFolder = folders.find((f) => f.id === n.folderId);
  const folderName = noteFolder && folderLabel(t, noteFolder);
  const canFile = canWrite && !n.locked && !n.inTrash;
  // Where a failed move, trash or restore shows: in the dialog while it is open, in the reader after.
  const failure = file.error ? noteErrorText(t, file.error) : undefined;
  const unconfirmed = file.error instanceof ApiError && file.error.code === "APPLE_UNCONFIRMED" ? t("apple.notes.unconfirmed") : failure;

  return (
    <>
      {back}
      <Stack spacing={2}>
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 1 }}>
          <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
            <Typography variant="h2" component="h2" sx={{ overflowWrap: "anywhere" }}>
              {n.title || t("apple.notes.noTitle")}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
              {[folderName, n.modifiedAt && formatInstant(n.modifiedAt, i18n.language, timeZone, { dateStyle: "medium", timeStyle: "short" })].filter(Boolean).join(" · ")}
            </Typography>
          </Box>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            {canFile && (
              <Button variant="outlined" startIcon={<DriveFileMoveOutlinedIcon />} onClick={() => setDialog("move")}>
                {t("apple.notes.move")}
              </Button>
            )}
            {canFile && (
              <Button variant="outlined" color="error" startIcon={<DeleteOutlinedIcon />} onClick={() => setDialog("trash")}>
                {t("apple.notes.trash")}
              </Button>
            )}
            {canWrite && n.inTrash && !n.locked && (
              <Button variant="outlined" startIcon={<RestoreFromTrashIcon />} onClick={() => setDialog("restore")}>
                {t("apple.notes.restore")}
              </Button>
            )}
          </Box>
        </Box>
        {(n.locked || n.pinned || n.inTrash) && (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            {n.locked && <Chip size="small" label={t("apple.notes.chipLocked")} />}
            {n.pinned && <Chip size="small" label={t("apple.notes.chipPinned")} />}
            {n.inTrash && <Chip size="small" label={t("apple.notes.chipTrash")} />}
          </Box>
        )}
        {unconfirmed && dialog === null && <Alert severity={file.error instanceof ApiError && file.error.code === "APPLE_UNCONFIRMED" ? "warning" : "error"}>{unconfirmed}</Alert>}
        {n.locked ? (
          <Alert severity="info">{t("apple.notes.lockedHint")}</Alert>
        ) : (
          <>
            {n.html !== null && <MessageFrame html={n.html} loadImages={false} />}
            {n.attachmentCount > 0 && <Alert severity="info">{t("apple.notes.attachments", { count: n.attachmentCount })}</Alert>}
            {n.truncated && <Alert severity="warning">{t("apple.notes.truncated")}</Alert>}
          </>
        )}
        <Typography variant="caption" color="text.secondary">
          {t("apple.notes.readOnlyHint")}
        </Typography>
        {/* On a phone the list (with the same sentence) is not on screen while a note is open. */}
        {!canWrite && onBack && (
          <Typography variant="caption" color="text.secondary">
            {t("apple.notes.needsSession")}
          </Typography>
        )}
      </Stack>

      {dialog === "move" && (
        <FolderPicker
          title={t("apple.notes.moveTitle")}
          folders={folders}
          current={n.folderId}
          withDefault={false}
          loading={file.isPending}
          error={unconfirmed}
          onPick={(folder) => folder && file.mutate({ id: n.id, action: "move", input: { folder } })}
          onClose={close}
        />
      )}
      {dialog === "restore" && (
        <FolderPicker
          title={t("apple.notes.restoreTitle")}
          folders={folders}
          current={null}
          withDefault
          loading={file.isPending}
          error={unconfirmed}
          onPick={(folder) => file.mutate({ id: n.id, action: "restore", input: folder ? { folder } : {} })}
          onClose={close}
        />
      )}
      <ConfirmDialog
        open={dialog === "trash"}
        title={t("apple.notes.trashTitle")}
        message={t("apple.notes.trashMessage")}
        confirmLabel={t("apple.notes.trash")}
        destructive
        loading={file.isPending}
        error={unconfirmed}
        onConfirm={() => file.mutate({ id: n.id, action: "trash" })}
        onClose={close}
      />
    </>
  );
}
