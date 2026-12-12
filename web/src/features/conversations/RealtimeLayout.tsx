import ChatOutlinedIcon from "@mui/icons-material/ChatOutlined";
import { Badge } from "@mui/material";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Outlet } from "react-router";
import { useUnread } from "./api";
import { useRealtimeEvents } from "./events";

const BASE_TITLE = "Philotes";

export function useUnreadTotal(): number {
  return (useUnread().data?.items ?? []).reduce((sum, c) => sum + c.unreadCount, 0);
}

/** Layout route around the signed-in app: the single event stream and the unread total in the page title. */
export default function RealtimeLayout() {
  useRealtimeEvents();
  const total = useUnreadTotal();
  useEffect(() => {
    document.title = total > 0 ? `(${total}) ${BASE_TITLE}` : BASE_TITLE;
    // Signed out (the layout unmounts): the sign-in page must not show the count.
    return () => {
      document.title = BASE_TITLE;
    };
  }, [total]);
  return <Outlet />;
}

/** Navigation icon of Conversations, with the unread total. */
export function ConversationsNavIcon() {
  const { t } = useTranslation();
  const total = useUnreadTotal();
  return (
    <Badge badgeContent={total} max={99} color="primary" invisible={total === 0} slotProps={{ badge: { "aria-label": t("conversations.unreadTotal", { count: total }) } }}>
      <ChatOutlinedIcon />
    </Badge>
  );
}
