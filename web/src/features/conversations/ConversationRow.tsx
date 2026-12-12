import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import NotificationsOffOutlinedIcon from "@mui/icons-material/NotificationsOffOutlined";
import type { Conversation } from "@philotes/shared";
import { Box, ListItemAvatar, ListItemButton, ListItemText, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";
import { useAccountTimeZone } from "../../app/auth";
import tokens from "../../theme/tokens.json";
import { ConversationAvatar } from "./ConversationAvatar";
import { conversationName, isMuted, listTime, messagePreview } from "./format";
import { AckMark } from "./AckMark";

function UnreadMark({ conversation }: { conversation: Conversation }) {
  const { t } = useTranslation();
  const count = conversation.unreadCount;
  if (count === 0) return null;
  const label = t("conversations.unread", { count });
  // Muted conversations show a quiet dot instead of the number.
  if (isMuted(conversation)) return <Box role="img" aria-label={label} sx={{ width: "10px", height: "10px", borderRadius: "50%", bgcolor: "text.secondary" }} />;
  return (
    <Box
      component="span"
      role="img"
      aria-label={label}
      sx={{ minWidth: "20px", height: "20px", px: 0.75, borderRadius: `${tokens.radius.pill}px`, bgcolor: "primary.main", color: "primary.contrastText", typography: "caption", fontWeight: 600, textAlign: "center", lineHeight: "20px" }}
    >
      {count > 99 ? "99+" : count}
    </Box>
  );
}

export function ConversationRow({ conversation, selected }: { conversation: Conversation; selected: boolean }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const last = conversation.lastMessage;
  const when = last?.sentAt ?? conversation.lastMessageAt ?? conversation.createdAt;
  return (
    <ListItemButton component={RouterLink} to={`/conversations/${conversation.id}`} selected={selected} aria-current={selected ? "page" : undefined} sx={{ gap: 1, alignItems: "flex-start" }}>
      <ListItemAvatar sx={{ mt: 0.5 }}>
        <ConversationAvatar conversation={conversation} />
      </ListItemAvatar>
      <ListItemText
        sx={{ minWidth: 0 }}
        primary={conversationName(conversation)}
        secondary={
          last ? (
            <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 0.5, minWidth: 0 }}>
              {last.fromMe && !last.isDeleted && <AckMark ack={last.ack} />}
              <Box component="span" sx={{ minWidth: 0, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>
                {last.fromMe && `${t("conversations.you")}: `}
                {messagePreview(t, last)}
              </Box>
            </Box>
          ) : (
            t("conversations.noMessages")
          )
        }
        slotProps={{ primary: { sx: { overflowWrap: "anywhere", fontWeight: conversation.unreadCount > 0 ? 600 : undefined } } }}
      />
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 0.5, flexShrink: 0, mt: 0.5 }}>
        <Typography variant="caption" color="text.secondary" component="time" dateTime={when}>
          {listTime(when, i18n.language, timeZone)}
        </Typography>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, color: "text.secondary" }}>
          {isMuted(conversation) && <NotificationsOffOutlinedIcon titleAccess={t("conversations.muted")} sx={{ fontSize: "1rem" }} />}
          {conversation.archivedAt && <ArchiveOutlinedIcon titleAccess={t("conversations.archived")} sx={{ fontSize: "1rem" }} />}
          <UnreadMark conversation={conversation} />
        </Box>
      </Box>
    </ListItemButton>
  );
}
