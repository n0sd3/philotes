import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import FacebookIcon from "@mui/icons-material/Facebook";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import InstagramIcon from "@mui/icons-material/Instagram";
import TelegramIcon from "@mui/icons-material/Telegram";
import WhatsAppIcon from "@mui/icons-material/WhatsApp";
import type { Conversation } from "@philotes/shared";
import { Avatar, Badge, Box } from "@mui/material";
import { useTranslation } from "react-i18next";
import { mediaUrl } from "./api";
import { conversationName } from "./format";

const CHANNEL_ICONS: Record<string, typeof ChatBubbleOutlineIcon> = {
  whatsapp: WhatsAppIcon,
  telegram: TelegramIcon,
  instagram: InstagramIcon,
  messenger: FacebookIcon,
};

/** Name of a channel for people: a translation when known, the channel key otherwise. */
export function useChannelLabel() {
  const { t } = useTranslation();
  return (channel: string) => t([`connections.channels.${channel}`, "connections.channels.other"], { channel });
}

/** Small mark of the channel (WhatsApp, Telegram...), with its name for screen readers. */
export function ChannelMark({ channel, size = "1rem" }: { channel: string; size?: string }) {
  const label = useChannelLabel()(channel);
  const Icon = CHANNEL_ICONS[channel] ?? ChatBubbleOutlineIcon;
  return (
    <Box component="span" role="img" aria-label={label} title={label} sx={{ display: "inline-flex", color: "text.secondary" }}>
      <Icon sx={{ fontSize: size }} />
    </Box>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0]!.toUpperCase())
    .join("");

/** Contact picture (or initials / group icon) with the channel mark at its corner. */
export function ConversationAvatar({ conversation }: { conversation: Pick<Conversation, "identity" | "person" | "channel"> }) {
  const name = conversationName(conversation);
  const { avatarMediaId, isGroup } = conversation.identity;
  return (
    <Badge
      overlap="circular"
      anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      badgeContent={
        <Box sx={{ display: "inline-flex", p: "2px", borderRadius: "50%", bgcolor: "background.paper" }}>
          <ChannelMark channel={conversation.channel} size="0.875rem" />
        </Box>
      }
    >
      <Avatar src={avatarMediaId ? mediaUrl(avatarMediaId) : undefined} alt="" sx={{ bgcolor: "action.selected", color: "text.primary" }}>
        {isGroup ? <GroupsOutlinedIcon /> : initials(name) || "?"}
      </Avatar>
    </Badge>
  );
}
