import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import type { Relationship } from "@philotes/shared";
import { Box, Button, IconButton, Link, List, ListItem, ListItemText, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { relationshipTypeLabel, useDeleteRelationship, usePersonRelationships } from "./api";
import { RelationshipFormDialog } from "./RelationshipFormDialog";

/** Edges arrive ordered by type, so equal neighbours form a group. */
function groupByType(items: Relationship[]): Array<{ type: Relationship["type"]; items: Relationship[] }> {
  const groups: Array<{ type: Relationship["type"]; items: Relationship[] }> = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.type.id === item.type.id) last.items.push(item);
    else groups.push({ type: item.type, items: [item] });
  }
  return groups;
}

export default function PersonSection({ personId }: { personId: string }) {
  const { t } = useTranslation();
  const relationships = usePersonRelationships(personId);
  const remove = useDeleteRelationship();
  const [editing, setEditing] = useState<Relationship | "new" | null>(null);
  const [deleting, setDeleting] = useState<Relationship | null>(null);

  const closeDelete = () => {
    setDeleting(null);
    remove.reset();
  };

  return (
    <Paper variant="outlined" component="section" sx={{ p: { xs: 2, sm: 3 } }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 2 }}>
        <Typography variant="h6" component="h2" sx={{ flex: "1 1 auto", minWidth: 0 }}>
          {t("relationships.personSection.title")}
        </Typography>
        <Button startIcon={<AddIcon />} onClick={() => setEditing("new")}>
          {t("relationships.personSection.add")}
        </Button>
      </Box>

      {relationships.isPending ? (
        <LoadingState />
      ) : relationships.isError ? (
        <ErrorState error={relationships.error} onRetry={() => void relationships.refetch()} />
      ) : relationships.data.items.length === 0 ? (
        <EmptyState title={t("relationships.empty.title")} description={t("relationships.empty.description")} />
      ) : (
        groupByType(relationships.data.items).map((group) => (
          <Box key={group.type.id} sx={{ mb: 1 }}>
            <Typography variant="subtitle2" color="text.secondary">
              {relationshipTypeLabel(t, group.type)}
            </Typography>
            <List dense disablePadding aria-label={relationshipTypeLabel(t, group.type)}>
              {group.items.map((item) => (
                <ListItem
                  key={item.id}
                  disableGutters
                  secondaryAction={
                    <Box sx={{ display: "flex" }}>
                      <IconButton
                        aria-label={t("relationships.editNamed", { name: item.person.displayName })}
                        onClick={() => setEditing(item)}
                      >
                        <EditOutlinedIcon />
                      </IconButton>
                      <IconButton
                        edge="end"
                        aria-label={t("relationships.removeNamed", { name: item.person.displayName })}
                        onClick={() => setDeleting(item)}
                      >
                        <DeleteOutlinedIcon />
                      </IconButton>
                    </Box>
                  }
                  sx={{ pr: 12 }}
                >
                  <ListItemText
                    primary={
                      <Link component={RouterLink} to={`/people/${item.person.id}`} underline="hover">
                        {item.person.displayName}
                      </Link>
                    }
                    secondary={item.notes}
                    slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                  />
                </ListItem>
              ))}
            </List>
          </Box>
        ))
      )}

      {editing && (
        <RelationshipFormDialog personId={personId} relationship={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("relationships.remove.title")}
        message={t("relationships.remove.message", { name: deleting?.person.displayName })}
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
