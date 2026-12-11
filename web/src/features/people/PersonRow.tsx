import StarIcon from "@mui/icons-material/Star";
import type { PersonSummary } from "@philotes/shared";
import { Avatar, Box, ListItem, ListItemAvatar, ListItemButton, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useAccountTimeZone } from "../../app/auth";
import { formatInstant } from "../dates/format";
import { personInitials } from "./format";
import { GroupChips } from "./GroupChips";

/** One row of the people list; the whole row links to the person. */
export function PersonRow({ person }: { person: PersonSummary }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const details = [
    person.primaryPhone,
    person.primaryEmail,
    person.lastContactAt && t("people.lastContact", { date: formatInstant(person.lastContactAt, i18n.language, timeZone) }),
  ].filter(Boolean);
  return (
    <ListItem disablePadding divider>
      <ListItemButton component={Link} to={`/people/${person.id}`} sx={{ alignItems: "flex-start", gap: 0 }}>
        <ListItemAvatar>
          <Avatar aria-hidden>{personInitials(person.displayName)}</Avatar>
        </ListItemAvatar>
        <Box sx={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 0.5 }}>
          <Typography sx={{ overflowWrap: "anywhere" }}>
            {person.displayName}
            {person.nickname && (
              <Typography component="span" variant="body2" color="text.secondary">
                {` (${person.nickname})`}
              </Typography>
            )}
          </Typography>
          {details.length > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
              {details.join(" · ")}
            </Typography>
          )}
          <GroupChips groups={person.groups} />
        </Box>
        {person.favorite && <StarIcon color="warning" titleAccess={t("people.favorite")} sx={{ ml: 1 }} />}
      </ListItemButton>
    </ListItem>
  );
}
