import type { PersonGroup } from "@philotes/shared";
import { Box, Chip } from "@mui/material";

/** The groups of a person as small chips, with the group colour as a dot. */
export function GroupChips({ groups }: { groups: readonly PersonGroup[] }) {
  if (groups.length === 0) return null;
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
      {groups.map((group) => (
        <Chip
          key={group.id}
          size="small"
          variant="outlined"
          label={group.name}
          icon={
            group.color ? <Box component="span" sx={{ width: "10px", height: "10px", borderRadius: "50%", bgcolor: group.color }} /> : undefined
          }
          sx={{ maxWidth: "100%" }}
        />
      ))}
    </Box>
  );
}
