import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import ImportExportIcon from "@mui/icons-material/ImportExport";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import MergeIcon from "@mui/icons-material/Merge";
import NotificationsActiveOutlinedIcon from "@mui/icons-material/NotificationsActiveOutlined";
import PeopleOutlinedIcon from "@mui/icons-material/PeopleOutlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import { useMediaQuery, useTheme } from "@mui/material";
import type { ReactNode } from "react";

export type NavItem = {
  to: string;
  labelKey: string;
  icon: ReactNode;
  /** Surfaces where the item is a direct link; everywhere else it sits behind "more". Four at most on "pill". */
  shows: ReadonlyArray<"topbar" | "pill">;
};

/** Every page reachable from the navigation, in menu order. Features add their pages here. */
export const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", labelKey: "today.title", icon: <HomeOutlinedIcon />, shows: ["topbar", "pill"] },
  { to: "/people", labelKey: "people.title", icon: <PeopleOutlinedIcon />, shows: ["topbar", "pill"] },
  { to: "/calendar", labelKey: "dates.calendar.title", icon: <CalendarMonthOutlinedIcon />, shows: ["topbar", "pill"] },
  { to: "/reminders", labelKey: "dates.reminders.title", icon: <NotificationsActiveOutlinedIcon />, shows: ["topbar"] },
  { to: "/journal", labelKey: "journal.title", icon: <MenuBookOutlinedIcon />, shows: ["topbar", "pill"] },
  { to: "/groups", labelKey: "groups.title", icon: <GroupsOutlinedIcon />, shows: ["topbar"] },
  { to: "/duplicates", labelKey: "merge.title", icon: <MergeIcon />, shows: [] },
  { to: "/import-export", labelKey: "transfer.title", icon: <ImportExportIcon />, shows: [] },
  { to: "/trash", labelKey: "trash.title", icon: <DeleteOutlinedIcon />, shows: [] },
  { to: "/settings", labelKey: "settings.title", icon: <SettingsOutlinedIcon />, shows: [] },
];

/** A link is active on its own page and on the pages below it ("/people" on "/people/123"). */
export const isActivePath = (pathname: string, to: string) =>
  to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);

/** Which navigation surface is on screen: both switch at the same width (900px). */
export function useNavSurface(): "topbar" | "pill" {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down("md"), { noSsr: true }) ? "pill" : "topbar";
}
