import DeleteForeverOutlinedIcon from "@mui/icons-material/DeleteForeverOutlined";
import RestoreFromTrashOutlinedIcon from "@mui/icons-material/RestoreFromTrashOutlined";
import type { TrashItem, TrashKind } from "@philotes/shared";
import { Alert, Box, Button, IconButton, List, ListItem, ListItemText, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { PageHeader } from "../../components/PageHeader";
import { useAccountTimeZone } from "../../app/auth";
import { formatDay, formatInstant } from "../dates/format";
import { useEmptyTrash, usePurgeTrashItem, useRestoreTrashItem, useTrash } from "./api";

const KINDS: TrashKind[] = ["person", "journal"];

export default function TrashPage() {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const trash = useTrash();
  const restore = useRestoreTrashItem();
  const purge = usePurgeTrashItem();
  const empty = useEmptyTrash();
  const [deleting, setDeleting] = useState<TrashItem | "all" | null>(null);

  const day = (iso: string) => formatInstant(iso, i18n.language, timeZone);
  const items = trash.data?.items ?? [];
  const confirming = deleting === "all" ? empty : purge;

  const closeDialog = () => {
    setDeleting(null);
    purge.reset();
    empty.reset();
  };
  const confirmDelete = () => {
    if (deleting === "all") empty.mutate(undefined, { onSuccess: closeDialog });
    else if (deleting) purge.mutate(deleting, { onSuccess: closeDialog });
  };

  const emptyButton = (
    <Button color="error" variant="outlined" disabled={items.length === 0} onClick={() => setDeleting("all")}>
      {t("trash.emptyAction")}
    </Button>
  );

  const name = (item: TrashItem) => item.title ?? t("trash.untitledEntry");

  return (
    <>
      <PageHeader title={t("trash.title")} subtitle={t("trash.subtitle")} actions={emptyButton} />
      {restore.isError && (
        <Alert severity="error" onClose={() => restore.reset()} sx={{ mb: 2 }}>
          {apiErrorMessage(t, restore.error, "trash")}
        </Alert>
      )}
      {trash.isPending ? (
        <LoadingState />
      ) : trash.isError ? (
        <ErrorState error={trash.error} onRetry={() => void trash.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={t("trash.empty.title")} description={t("trash.empty.description")} />
      ) : (
        KINDS.map((kind) => {
          const group = items.filter((item) => item.kind === kind);
          return (
            <Box key={kind} component="section" sx={{ mb: 3 }}>
              <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
                {t(`trash.groups.${kind}`)}
              </Typography>
              {group.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("trash.groups.none")}
                </Typography>
              ) : (
                <Paper variant="outlined">
                  <List aria-label={t(`trash.groups.${kind}`)} disablePadding>
                    {group.map((item) => (
                      <ListItem
                        key={item.id}
                        divider
                        secondaryAction={
                          <Box sx={{ display: "flex" }}>
                            <IconButton
                              aria-label={t("trash.restoreNamed", { name: name(item) })}
                              disabled={item.merged || restore.isPending}
                              onClick={() => restore.mutate(item)}
                            >
                              <RestoreFromTrashOutlinedIcon />
                            </IconButton>
                            <IconButton
                              edge="end"
                              color="error"
                              aria-label={t("trash.deleteNamed", { name: name(item) })}
                              onClick={() => setDeleting(item)}
                            >
                              <DeleteForeverOutlinedIcon />
                            </IconButton>
                          </Box>
                        }
                        sx={{ pr: 13 }}
                      >
                        <ListItemText
                          primary={name(item)}
                          secondary={
                            <>
                              {item.happenedOn && (
                                <Box component="span" sx={{ display: "block" }}>
                                  {t("trash.happenedOn", { date: formatDay(item.happenedOn, i18n.language, { dateStyle: "medium" }) })}
                                </Box>
                              )}
                              <Box component="span" sx={{ display: "block" }}>
                                {t("trash.deletedOn", { date: day(item.deletedAt) })} · {t("trash.purgeOn", { date: day(item.purgeAt) })}
                              </Box>
                              {item.merged && (
                                <Box component="span" sx={{ display: "block" }}>
                                  {t("trash.mergedNote")}
                                </Box>
                              )}
                            </>
                          }
                          slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                        />
                      </ListItem>
                    ))}
                  </List>
                </Paper>
              )}
            </Box>
          );
        })
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={deleting === "all" ? t("trash.confirmEmpty.title") : t("trash.confirmDelete.title")}
        message={deleting === "all" ? t("trash.confirmEmpty.message") : t("trash.confirmDelete.message", { name: deleting ? name(deleting) : "" })}
        confirmLabel={deleting === "all" ? t("trash.emptyAction") : t("trash.deleteForever")}
        destructive
        loading={confirming.isPending}
        error={confirming.isError ? apiErrorMessage(t, confirming.error, "trash") : undefined}
        onConfirm={confirmDelete}
        onClose={closeDialog}
      />
    </>
  );
}
