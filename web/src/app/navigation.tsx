import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import GroupsIcon from "@mui/icons-material/Groups";
import HomeIcon from "@mui/icons-material/Home";
import ImportExportIcon from "@mui/icons-material/ImportExport";
import MenuBookIcon from "@mui/icons-material/MenuBook";
import MergeIcon from "@mui/icons-material/Merge";
import NotificationsActiveIcon from "@mui/icons-material/NotificationsActive";
import PeopleIcon from "@mui/icons-material/People";
import SettingsIcon from "@mui/icons-material/Settings";
import { List, ListItemButton, ListItemIcon, ListItemText } from "@mui/material";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";

/** Side navigation entries: every v0.1 page except search (top bar) and person detail. */
export const NAV_ITEMS: ReadonlyArray<{ to: string; labelKey: string; icon: ReactNode }> = [
  { to: "/", labelKey: "today.title", icon: <HomeIcon /> },
  { to: "/people", labelKey: "people.title", icon: <PeopleIcon /> },
  { to: "/groups", labelKey: "groups.title", icon: <GroupsIcon /> },
  { to: "/calendar", labelKey: "dates.calendar.title", icon: <CalendarMonthIcon /> },
  { to: "/reminders", labelKey: "dates.reminders.title", icon: <NotificationsActiveIcon /> },
  { to: "/journal", labelKey: "journal.title", icon: <MenuBookIcon /> },
  { to: "/duplicates", labelKey: "merge.title", icon: <MergeIcon /> },
  { to: "/import-export", labelKey: "transfer.title", icon: <ImportExportIcon /> },
  { to: "/trash", labelKey: "trash.title", icon: <DeleteOutlinedIcon /> },
  { to: "/settings", labelKey: "settings.title", icon: <SettingsIcon /> },
];

export function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return (
    <List component="nav" aria-label={t("common.nav.label")}>
      {NAV_ITEMS.map((item) => {
        const selected = item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
        return (
          <ListItemButton
            key={item.to}
            component={Link}
            to={item.to}
            selected={selected}
            aria-current={selected ? "page" : undefined}
            onClick={onNavigate}
          >
            <ListItemIcon>{item.icon}</ListItemIcon>
            <ListItemText primary={t(item.labelKey)} />
          </ListItemButton>
        );
      })}
    </List>
  );
}
