import { Alert, Breadcrumbs, Link, List, ListItem, ListItemButton, TextField, Typography } from "@mui/material";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import { APPLE_DRIVE_ROOT, appleDriveNameSchema, type AppleDriveItem } from "@philotes/shared";
import { useState, type FocusEvent } from "react";
import { useTranslation } from "react-i18next";
import { BaseModal } from "../../components/BaseModal";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { FormDialog } from "../../components/FormDialog";
import { LoadingState } from "../../components/LoadingState";
import { DataError } from "./AppleGate";
import { useAppleDriveFolder } from "./api";
import { displayName } from "./displayName";
import { driveErrorText, isNameTaken, pathOf, stemLength } from "./driveHelpers";

type Failing = { loading: boolean; error: Error | null };

/** New folder and Rename: one name field, checked with the same rule as the server before anything is sent. */
export function NameDialog({
  title,
  label,
  initial,
  selectStem,
  submitLabel,
  loading,
  error,
  onSubmit,
  onClose,
}: Failing & { title: string; label: string; initial: string; selectStem?: boolean; submitLabel: string; onSubmit: (name: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  // The field starts from the cleaned name; saving it unchanged is a rename to that name, so `initial` stays the real one for the comparison.
  const shown = displayName(initial);
  const [value, setValue] = useState(shown);
  const [invalid, setInvalid] = useState(false);
  const taken = isNameTaken(error);
  return (
    <FormDialog
      open
      title={title}
      submitLabel={submitLabel}
      loading={loading}
      dirty={value !== shown}
      error={error && !taken ? driveErrorText(t, error, value) : undefined}
      onSubmit={() => {
        const parsed = appleDriveNameSchema.safeParse(value);
        setInvalid(!parsed.success);
        if (!parsed.success) return;
        if (parsed.data === initial) onClose();
        else onSubmit(parsed.data);
      }}
      onClose={onClose}
    >
      <TextField
        label={label}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(false);
        }}
        error={invalid || taken}
        helperText={invalid ? t("apple.files.nameInvalid") : taken ? driveErrorText(t, error, value.trim()) : undefined}
        slotProps={{ htmlInput: { maxLength: 255, onFocus: selectStem ? (e: FocusEvent<HTMLInputElement>) => e.currentTarget.setSelectionRange(0, stemLength(shown)) : undefined } }}
        fullWidth
        autoFocus
      />
    </FormDialog>
  );
}

/** Moving to Recently Deleted: nothing is deleted for good here, and the dialog says where it goes. */
export function TrashDialog({ item, loading, error, onConfirm, onClose }: Failing & { item: AppleDriveItem; onConfirm: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <ConfirmDialog
      open
      destructive
      title={t("apple.files.trashTitle")}
      message={`${t("apple.files.trashMessage", { name: displayName(item.name) })}${item.kind === "folder" ? ` ${t("apple.files.trashFolder")}` : ""}`}
      confirmLabel={t("apple.files.trash")}
      loading={loading}
      error={error ? driveErrorText(t, error, item.name) : undefined}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}

/**
 * Where to move an item: folders are loaded as the owner opens them, and "Move here" works only for a folder whose
 * listing has arrived (the bridge answers 404 for a folder it has never seen).
 */
export function MoveDialog({ item, startAt, loading, error, onSubmit, onClose }: Failing & { item: AppleDriveItem; startAt: string; onSubmit: (destination: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [at, setAt] = useState(startAt);
  const folder = useAppleDriveFolder(at);
  const shown = folder.data?.path.at(-1)?.id === at ? folder.data : undefined;
  const folders = shown?.items.filter((i) => i.kind === "folder") ?? [];
  const path = shown ? pathOf(shown.path, t("apple.files.root")) : [{ id: APPLE_DRIVE_ROOT, name: t("apple.files.root") }];
  return (
    <BaseModal
      open
      title={t("apple.files.moveTitle", { name: displayName(item.name) })}
      confirmText={t("apple.files.moveHere")}
      confirmDisabled={!shown || at === startAt}
      loading={loading}
      onConfirm={() => onSubmit(at)}
      onClose={onClose}
    >
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {driveErrorText(t, error, item.name)}
        </Alert>
      )}
      <Breadcrumbs aria-label={t("apple.files.pathLabel")} sx={{ mb: 1 }}>
        {path.map((step, i) =>
          i === path.length - 1 ? (
            <Typography key={step.id} variant="body2" aria-current="page" sx={{ overflowWrap: "anywhere" }}>
              {displayName(step.name)}
            </Typography>
          ) : (
            <Link key={step.id} component="button" type="button" variant="body2" onClick={() => setAt(step.id)} sx={{ overflowWrap: "anywhere", textAlign: "left" }}>
              {displayName(step.name)}
            </Link>
          ),
        )}
      </Breadcrumbs>
      {folder.isError ? (
        <DataError error={folder.error} service="drive" onRetry={() => void folder.refetch()} />
      ) : !shown ? (
        <LoadingState />
      ) : folders.length === 0 ? (
        <EmptyState title={t("apple.files.noFolders")} />
      ) : (
        <List aria-label={t("apple.files.folders")} disablePadding>
          {folders.map((f) => (
            <ListItem key={f.id} disablePadding>
              <ListItemButton disabled={f.id === item.id} onClick={() => setAt(f.id)} sx={{ gap: 1.5, minWidth: 0 }}>
                <FolderOutlinedIcon aria-hidden sx={{ flexShrink: 0, color: "text.secondary" }} />
                <Typography variant="body1" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
                  {displayName(f.name)}
                </Typography>
              </ListItemButton>
            </ListItem>
          ))}
        </List>
      )}
    </BaseModal>
  );
}
