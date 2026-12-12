import CableOutlinedIcon from "@mui/icons-material/CableOutlined";
import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import ImportExportIcon from "@mui/icons-material/ImportExport";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import MergeIcon from "@mui/icons-material/Merge";
import NotificationsActiveOutlinedIcon from "@mui/icons-material/NotificationsActiveOutlined";
import PeopleOutlinedIcon from "@mui/icons-material/PeopleOutlined";
import PhotoLibraryOutlinedIcon from "@mui/icons-material/PhotoLibraryOutlined";
import StickyNote2OutlinedIcon from "@mui/icons-material/StickyNote2Outlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import { useMediaQuery, useTheme } from "@mui/material";
import type { ReactNode } from "react";
import { ConversationsNavIcon } from "../features/conversations/RealtimeLayout";
import { MailNavIcon } from "../features/mail/MailNavIcon";

export type NavItem = {
  to: string;
  labelKey: string;
  icon: ReactNode;
  /** Surfaces where the item is a direct link; everywhere else it sits behind "more". Four at most on "pill". */
  shows: ReadonlyArray<"topbar" | "pill">;
  /** A "topbar" link only from TOPBAR_WIDE px; a narrower bar moves it into "more". */
  wideOnly?: boolean;
};

/** From this width the top bar has room for every "topbar" link; between 900px and it, the search field would not. */
export const TOPBAR_WIDE = 1100;
/** From this width the links also show their icons (measured: seven links with icons need about 1340px). */
export const TOPBAR_ICONS = 1360;

/** Every page reachable from the navigation, in menu order. Features add their pages here. */
export const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", labelKey: "today.title", icon: <HomeOutlinedIcon />, shows: ["topbar", "pill"] },
  { to: "/conversations", labelKey: "conversations.title", icon: <ConversationsNavIcon />, shows: ["topbar", "pill"] },
  { to: "/email", labelKey: "mail.title", icon: <MailNavIcon />, shows: ["topbar"], wideOnly: true },
  { to: "/people", labelKey: "people.title", icon: <PeopleOutlinedIcon />, shows: ["topbar", "pill"] },
  { to: "/calendar", labelKey: "dates.calendar.title", icon: <CalendarMonthOutlinedIcon />, shows: ["topbar", "pill"] },
  { to: "/reminders", labelKey: "dates.reminders.title", icon: <NotificationsActiveOutlinedIcon />, shows: ["topbar"], wideOnly: true },
  { to: "/journal", labelKey: "journal.title", icon: <MenuBookOutlinedIcon />, shows: ["topbar"], wideOnly: true },
  // Apple Notes (through the iCloud bridge): behind "more" on every surface, the top bar is full.
  { to: "/notes", labelKey: "apple.notes.title", icon: <StickyNote2OutlinedIcon />, shows: [] },
  // iCloud Drive and Photos (same bridge): behind "more" as well.
  { to: "/files", labelKey: "apple.files.title", icon: <FolderOutlinedIcon />, shows: [] },
  { to: "/photos", labelKey: "apple.photos.title", icon: <PhotoLibraryOutlinedIcon />, shows: [] },
  // Behind "more" on the desktop bar too: six direct links is what the bar was laid out for at 900px.
  { to: "/groups", labelKey: "groups.title", icon: <GroupsOutlinedIcon />, shows: [] },
  { to: "/connections", labelKey: "connections.title", icon: <CableOutlinedIcon />, shows: [] },
  { to: "/duplicates", labelKey: "merge.title", icon: <MergeIcon />, shows: [] },
  { to: "/import-export", labelKey: "transfer.title", icon: <ImportExportIcon />, shows: [] },
  { to: "/trash", labelKey: "trash.title", icon: <DeleteOutlinedIcon />, shows: [] },
  { to: "/settings", labelKey: "settings.title", icon: <SettingsOutlinedIcon />, shows: [] },
];

/** The top bar's direct links and its "more" menu at a width class (`wide`: TOPBAR_WIDE px and up). */
export function topbarItems(wide: boolean): { links: NavItem[]; more: NavItem[] } {
  const direct = (item: NavItem) => item.shows.includes("topbar") && (wide || !item.wideOnly);
  return { links: NAV_ITEMS.filter(direct), more: NAV_ITEMS.filter((item) => !direct(item)) };
}

/** A link is active on its own page and on the pages below it ("/people" on "/people/123"). */
export const isActivePath = (pathname: string, to: string) =>
  to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);

/** Which navigation surface is on screen: both switch at the same width (900px). */
export function useNavSurface(): "topbar" | "pill" {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down("md"), { noSsr: true }) ? "pill" : "topbar";
}
