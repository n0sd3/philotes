import DoneIcon from "@mui/icons-material/Done";
import NotificationsNoneIcon from "@mui/icons-material/NotificationsNone";
import type { Notification } from "@philotes/shared";
import { Badge, Box, Button, IconButton, List, ListItem, ListItemButton, ListItemText, Popover, Tooltip, Typography } from "@mui/material";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { px } from "../../theme/px";
import tokens from "../../theme/tokens.json";
import { useMarkNotificationsRead, useNotifications } from "./api";
import { formatDay, yearsText } from "./format";

function notificationText(t: TFunction, locale: string, n: Notification): { primary: string; secondary: string } {
  const primary = t(`dates.notifications.messages.${n.message}`, { ...n.params, name: n.person?.displayName ?? "" });
  const years = n.kind === "date" && typeof n.params.years === "number" ? n.params.years : null;
  const extra =
    n.kind === "keep_in_touch" && typeof n.params.days === "number"
      ? t("dates.notifications.keepInTouchEvery", { count: n.params.days })
      : yearsText(t, n.message === "date_birthday" ? "birthday" : "anniversary", years);
  return { primary, secondary: [formatDay(n.dueOn, locale), extra].filter(Boolean).join(" · ") };
}

const href = (n: Notification) => (n.kind === "reminder" || !n.person ? "/reminders" : `/people/${n.person.id}`);

/** Top-bar bell: unread badge and a popover with the latest notifications. */
export default function NotificationBell() {
  const { t, i18n } = useTranslation();
  const notifications = useNotifications();
  const markRead = useMarkNotificationsRead();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const unread = notifications.data?.unread ?? 0;
  const label = unread > 0 ? t("dates.notifications.unreadLabel", { count: unread }) : t("dates.notifications.title");

  return (
    <>
      <Tooltip title={t("dates.notifications.title")}>
        <IconButton aria-label={label} onClick={(e) => setAnchor(e.currentTarget)}>
          <Badge badgeContent={unread} color="error" max={99}>
            <NotificationsNoneIcon />
          </Badge>
        </IconButton>
      </Tooltip>
      <Popover
        open={anchor !== null}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { width: "360px", maxWidth: "calc(100vw - 16px)", maxHeight: "70vh" } } }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, py: 1 }}>
          <Typography variant="subtitle1" component="h2" sx={{ flex: 1 }}>
            {t("dates.notifications.title")}
          </Typography>
          <Button size="small" variant="text" disabled={unread === 0} onClick={() => markRead.mutate(null)}>
            {t("dates.notifications.markAllRead")}
          </Button>
        </Box>
        {notifications.isPending ? (
          <LoadingState />
        ) : notifications.isError ? (
          <ErrorState error={notifications.error} onRetry={() => void notifications.refetch()} />
        ) : notifications.data.items.length === 0 ? (
          <EmptyState title={t("dates.notifications.empty")} />
        ) : (
          <List aria-label={t("dates.notifications.title")} sx={{ px: 0.5, pb: 0.5 }}>
            {notifications.data.items.map((n) => {
              const text = notificationText(t, i18n.language, n);
              const isUnread = n.readAt === null;
              return (
                <ListItem key={n.id} disablePadding sx={{ gap: 0.5, bgcolor: isUnread ? "action.selected" : undefined, borderRadius: px(tokens.radius.md) }}>
                  <ListItemButton
                    component={Link}
                    to={href(n)}
                    onClick={() => {
                      if (isUnread) markRead.mutate(n.id);
                      setAnchor(null);
                    }}
                  >
                    <ListItemText
                      primary={text.primary}
                      secondary={text.secondary}
                      slotProps={{ primary: { sx: { overflowWrap: "anywhere", fontWeight: isUnread ? 600 : undefined } } }}
                    />
                  </ListItemButton>
                  {isUnread && (
                    <RowActionIconButton aria-label={t("dates.notifications.markReadNamed", { name: text.primary })} onClick={() => markRead.mutate(n.id)}>
                      <DoneIcon fontSize="small" />
                    </RowActionIconButton>
                  )}
                </ListItem>
              );
            })}
          </List>
        )}
      </Popover>
    </>
  );
}
