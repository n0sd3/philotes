import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import type { Group } from "@philotes/shared";
import { Box, Button, IconButton, List, ListItem, ListItemIcon, ListItemText, Paper } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { PageHeader } from "../../components/PageHeader";
import { useDeleteGroup, useGroups } from "./api";
import { GroupFormDialog } from "./GroupFormDialog";

/** Reference page: list with loading, error and empty states; create/edit in a dialog; delete with confirmation. */
export default function GroupsPage() {
  const { t } = useTranslation();
  const groups = useGroups();
  const remove = useDeleteGroup();
  const [editing, setEditing] = useState<Group | "new" | null>(null);
  const [deleting, setDeleting] = useState<Group | null>(null);

  const newButton = (
    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing("new")}>
      {t("groups.new")}
    </Button>
  );

  const closeDelete = () => {
    setDeleting(null);
    remove.reset();
  };

  return (
    <>
      <PageHeader title={t("groups.title")} actions={newButton} />
      {groups.isPending ? (
        <LoadingState />
      ) : groups.isError ? (
        <ErrorState error={groups.error} onRetry={() => void groups.refetch()} />
      ) : groups.data.items.length === 0 ? (
        <EmptyState title={t("groups.empty.title")} description={t("groups.empty.description")} />
      ) : (
        <Paper variant="outlined">
          <List aria-label={t("groups.title")}>
            {groups.data.items.map((group) => (
              <ListItem
                key={group.id}
                divider
                secondaryAction={
                  <Box sx={{ display: "flex" }}>
                    <IconButton aria-label={t("groups.editNamed", { name: group.name })} onClick={() => setEditing(group)}>
                      <EditOutlinedIcon />
                    </IconButton>
                    <IconButton
                      edge="end"
                      aria-label={t("groups.deleteNamed", { name: group.name })}
                      onClick={() => setDeleting(group)}
                    >
                      <DeleteOutlinedIcon />
                    </IconButton>
                  </Box>
                }
                sx={{ pr: 13 }}
              >
                <ListItemIcon sx={{ minWidth: 32 }}>
                  <Box
                    sx={{
                      width: 12,
                      height: 12,
                      borderRadius: "50%",
                      bgcolor: group.color ?? "action.disabled",
                    }}
                  />
                </ListItemIcon>
                <ListItemText
                  primary={group.name}
                  secondary={[t("groups.memberCount", { count: group.memberCount }), group.description]
                    .filter(Boolean)
                    .join(" · ")}
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                />
              </ListItem>
            ))}
          </List>
        </Paper>
      )}

      {editing && <GroupFormDialog group={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        title={t("groups.delete.title")}
        message={t("groups.delete.message", { name: deleting?.name })}
        confirmLabel={t("common.delete")}
        destructive
        loading={remove.isPending}
        error={remove.isError ? apiErrorMessage(t, remove.error, "groups") : undefined}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: closeDelete })}
        onClose={closeDelete}
      />
    </>
  );
}
