import { MenuItem, TextField } from "@mui/material";
import { appleNoteCreateInputSchema, type AppleNote, type AppleNoteFolder } from "@philotes/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { useCreateAppleNote } from "./api";
import { DEFAULT_FOLDER_ID, folderLabel, folderRows, newNoteId } from "./helpers";

type Props = { folders: AppleNoteFolder[]; /** The folder the page shows, when it is a real one. */ folderId: string | null; onCreated: (note: AppleNote) => void; onClose: () => void };

/** A new plain-text note. Its id is chosen when the dialog opens and reused by every retry: the bridge never creates two notes with one id. */
export function NewNoteDialog({ folders, folderId, onCreated, onClose }: Props) {
  const { t } = useTranslation();
  const [id] = useState(newNoteId);
  const rows = folderRows(folders).filter((r) => !r.folder.isTrash && r.folder.id !== DEFAULT_FOLDER_ID);
  const startIn = rows.some((r) => r.folder.id === folderId) ? (folderId ?? "") : "";
  const [folder, setFolder] = useState(startIn);
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const create = useCreateAppleNote(onCreated, () => undefined);
  const error = create.error;
  const unconfirmed = error instanceof ApiError && error.code === "APPLE_UNCONFIRMED";

  return (
    <FormDialog
      open
      title={t("apple.notes.newTitle")}
      loading={create.isPending}
      dirty={text !== ""}
      error={error ? (unconfirmed ? t("apple.notes.createUnconfirmed") : apiErrorMessage(t, error, "apple")) : undefined}
      onSubmit={() => {
        const parsed = appleNoteCreateInputSchema.safeParse({ id, ...(folder && { folder }), text });
        setInvalid(!parsed.success);
        if (parsed.success) create.mutate(parsed.data);
      }}
      onClose={onClose}
    >
      <TextField select label={t("apple.notes.folder")} value={folder} onChange={(e) => setFolder(e.target.value)} fullWidth>
        <MenuItem value="">{t("apple.notes.defaultFolder")}</MenuItem>
        {rows.map(({ folder: f, depth }) => (
          <MenuItem key={f.id} value={f.id} sx={{ pl: 2 + depth * 2, whiteSpace: "normal", overflowWrap: "anywhere" }}>
            {folderLabel(t, f)}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label={t("apple.notes.text")}
        value={text}
        onChange={(e) => setText(e.target.value)}
        error={invalid}
        helperText={invalid ? t("apple.notes.textRequired") : t("apple.notes.textHelp")}
        multiline
        minRows={6}
        slotProps={{ htmlInput: { maxLength: 100_000 } }}
        fullWidth
        autoFocus
      />
    </FormDialog>
  );
}
