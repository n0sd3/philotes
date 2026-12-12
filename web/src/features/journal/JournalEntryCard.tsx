import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import type { JournalEntry } from "@philotes/shared";
import { Box, Chip, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { formatDay } from "../dates/format";

type Props = { entry: JournalEntry; onEdit: (entry: JournalEntry) => void; onDelete: (entry: JournalEntry) => void };

/** One entry of the journal: date, kind, title, body preview and the people it mentions. */
export function JournalEntryCard({ entry, onEdit, onDelete }: Props) {
  const { t, i18n } = useTranslation();
  const name = entry.title ?? formatDay(entry.happenedOn, i18n.language, { dateStyle: "medium" });
  return (
    <Box component="li" sx={{ display: "flex", gap: 1, p: 2, listStyle: "none" }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {formatDay(entry.happenedOn, i18n.language, { dateStyle: "medium" })}
          </Typography>
          <Chip size="small" label={t(`journal.kinds.${entry.kind}`)} />
        </Box>
        {entry.title && (
          <Typography variant="subtitle1" sx={{ overflowWrap: "anywhere" }}>
            {entry.title}
          </Typography>
        )}
        {entry.body && (
          <Typography
            variant="body2"
            sx={{
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              display: "-webkit-box",
              WebkitLineClamp: 4,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {entry.body}
          </Typography>
        )}
        {entry.people.length > 0 && (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 1 }}>
            {entry.people.map((person) => (
              <Chip key={person.id} size="small" variant="outlined" label={person.displayName} />
            ))}
          </Box>
        )}
      </Box>
      <Box sx={{ display: "flex", alignSelf: "flex-start" }}>
        <RowActionIconButton aria-label={t("journal.editNamed", { name })} onClick={() => onEdit(entry)}>
          <EditOutlinedIcon />
        </RowActionIconButton>
        <RowActionIconButton aria-label={t("journal.deleteNamed", { name })} onClick={() => onDelete(entry)}>
          <DeleteOutlinedIcon />
        </RowActionIconButton>
      </Box>
    </Box>
  );
}
