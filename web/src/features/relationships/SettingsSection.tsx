import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import type { RelationshipType } from "@philotes/shared";
import { Box, Button, Chip, IconButton, List, ListItem, ListItemText, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { relationshipTypeLabel, useDeleteRelationshipType, useRelationshipTypes } from "./api";
import { TypeFormDialog } from "./TypeFormDialog";

/** Relationship type management, rendered by the Settings page. System types are read-only. */
export default function SettingsSection() {
  const { t } = useTranslation();
  const types = useRelationshipTypes();
  const remove = useDeleteRelationshipType();
  const [editing, setEditing] = useState<RelationshipType | "new" | null>(null);
  const [deleting, setDeleting] = useState<RelationshipType | null>(null);

  const closeDelete = () => {
    setDeleting(null);
    remove.reset();
  };

  const items = types.data?.items ?? [];
  const system = items.filter((type) => type.key !== null);
  const custom = items.filter((type) => type.key === null);
  const inverseOf = (type: RelationshipType) => items.find((other) => other.id === type.inverseTypeId);

  return (
    <Paper variant="outlined" component="section" sx={{ p: { xs: 2, sm: 3 } }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 2 }}>
        <Typography variant="h6" component="h2" sx={{ flex: "1 1 auto", minWidth: 0 }}>
          {t("relationships.types.title")}
        </Typography>
        <Button startIcon={<AddIcon />} onClick={() => setEditing("new")}>
          {t("relationships.types.add")}
        </Button>
      </Box>

      {types.isPending ? (
        <LoadingState />
      ) : types.isError ? (
        <ErrorState error={types.error} onRetry={() => void types.refetch()} />
      ) : (
        <>
          <Typography variant="subtitle2" color="text.secondary">
            {t("relationships.types.customTitle")}
          </Typography>
          {custom.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
              {t("relationships.types.customEmpty")}
            </Typography>
          ) : (
            <List dense aria-label={t("relationships.types.customTitle")}>
              {custom.map((type) => {
                const inverse = inverseOf(type);
                return (
                  <ListItem
                    key={type.id}
                    disableGutters
                    secondaryAction={
                      <Box sx={{ display: "flex" }}>
                        <IconButton aria-label={t("relationships.types.renameNamed", { name: type.name })} onClick={() => setEditing(type)}>
                          <EditOutlinedIcon />
                        </IconButton>
                        <IconButton
                          edge="end"
                          aria-label={t("relationships.types.deleteNamed", { name: type.name })}
                          onClick={() => setDeleting(type)}
                        >
                          <DeleteOutlinedIcon />
                        </IconButton>
                      </Box>
                    }
                    sx={{ pr: 12 }}
                  >
                    <ListItemText
                      primary={type.name}
                      secondary={
                        inverse && inverse.id !== type.id
                          ? t("relationships.types.inverseOf", { name: inverse.name })
                          : t("relationships.types.symmetric")
                      }
                      slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
                    />
                  </ListItem>
                );
              })}
            </List>
          )}

          <Typography variant="subtitle2" color="text.secondary" sx={{ mt: 2, mb: 1 }}>
            {t("relationships.types.systemTitle")}
          </Typography>
          <Box component="ul" aria-label={t("relationships.types.systemTitle")} sx={{ display: "flex", flexWrap: "wrap", gap: 1, m: 0, p: 0, listStyle: "none" }}>
            {system.map((type) => (
              <li key={type.id}>
                <Chip size="small" label={relationshipTypeLabel(t, type)} />
              </li>
            ))}
          </Box>
        </>
      )}

      {editing && <TypeFormDialog type={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        title={t("relationships.types.deleteTitle")}
        message={t("relationships.types.deleteMessage", { name: deleting?.name })}
        confirmLabel={t("common.delete")}
        destructive
        loading={remove.isPending}
        error={remove.isError ? apiErrorMessage(t, remove.error, "relationships") : undefined}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: closeDelete })}
        onClose={closeDelete}
      />
    </Paper>
  );
}
