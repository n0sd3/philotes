import AllInboxOutlinedIcon from "@mui/icons-material/AllInboxOutlined";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DraftsOutlinedIcon from "@mui/icons-material/DraftsOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import InboxOutlinedIcon from "@mui/icons-material/InboxOutlined";
import LabelImportantOutlinedIcon from "@mui/icons-material/LabelImportantOutlined";
import ReportGmailerrorredOutlinedIcon from "@mui/icons-material/ReportGmailerrorredOutlined";
import SendOutlinedIcon from "@mui/icons-material/SendOutlined";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import type { MailFolder, MailFolderRole } from "@philotes/shared";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

const ICONS: Record<MailFolderRole, ReactElement> = {
  inbox: <InboxOutlinedIcon />,
  drafts: <DraftsOutlinedIcon />,
  sent: <SendOutlinedIcon />,
  archive: <ArchiveOutlinedIcon />,
  junk: <ReportGmailerrorredOutlinedIcon />,
  trash: <DeleteOutlinedIcon />,
  all: <AllInboxOutlinedIcon />,
  flagged: <StarBorderIcon />,
  important: <LabelImportantOutlinedIcon />,
  other: <FolderOutlinedIcon />,
};

export const folderIcon = (role: MailFolderRole) => ICONS[role];

/** Folders with a role are named by the app (translated); the others keep the name the server gives them. */
export function useFolderName() {
  const { t } = useTranslation();
  return (folder: Pick<MailFolder, "role" | "name">) => (folder.role === "other" ? folder.name : t(`mail.folders.${folder.role}`));
}

/** How deep a folder sits (`Work/2027` is 1): used to indent the folders without a role. */
export const folderDepth = (folder: Pick<MailFolder, "path" | "role">) => (folder.role === "other" ? Math.min(folder.path.split("/").length - 1, 3) : 0);

/** The folders whose messages the owner sent: the list shows the recipient instead of the sender. */
export const isOutgoingFolder = (role: MailFolderRole | undefined) => role === "sent" || role === "drafts";
