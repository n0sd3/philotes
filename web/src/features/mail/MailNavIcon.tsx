import MailOutlinedIcon from "@mui/icons-material/MailOutlined";
import { Badge } from "@mui/material";
import { useTranslation } from "react-i18next";
import { useMailUnread } from "./api";

/** Navigation icon of E-mail, with the unread messages of every inbox (the new-mail check updates it about once a minute). */
export function MailNavIcon() {
  const { t } = useTranslation();
  const total = useMailUnread().data?.total ?? 0;
  return (
    <Badge badgeContent={total} max={99} color="primary" invisible={total === 0} slotProps={{ badge: { "aria-label": t("mail.unreadTotal", { count: total }) } }}>
      {/* Kept where the top bar hides link icons: the badge needs something to sit on. */}
      <MailOutlinedIcon className="ph-keep" />
    </Badge>
  );
}
