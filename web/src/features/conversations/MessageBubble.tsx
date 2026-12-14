import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import PersonOutlineIcon from "@mui/icons-material/PersonOutlined";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import StarIcon from "@mui/icons-material/Star";
import { MESSAGE_ACK, type Message } from "@philotes/shared";
import { Box, Button, ButtonBase, IconButton, Link, ListItemText, Menu, MenuItem, Stack, Typography } from "@mui/material";
import { useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAccountTimeZone } from "../../app/auth";
import tokens from "../../theme/tokens.json";
import { MessageAiText } from "../ai/MessageAiText";
import { AckMark } from "./AckMark";
import { mediaUrl } from "./api";
import { REACTIONS } from "./emoji";
import { fileSize, messagePreview, messageTime, parseLocation, parseVCard } from "./format";
import { renderMarkup } from "./markup";
import { isUncertain, pendingFor, type MessageActions } from "./messageActions";
import { STALE, type OutboxItem } from "./outbox";

export type BubbleAction =
  | { type: "reply" | "edit" | "delete" | "copy" | "star" | "resend"; message: Message }
  | { type: "react"; message: Message; emoji: string }
  | { type: "jump"; id: string };

const MEDIA_MAX = 280;
const STICKER = 128;

const bubbleSx = (fromMe: boolean, bare = false) => ({
  minWidth: 0,
  maxWidth: `min(100%, ${MEDIA_MAX * 2}px)`,
  px: bare ? 0 : 1.5,
  py: bare ? 0 : 1,
  borderRadius: `${tokens.radius.lg}px`,
  bgcolor: bare ? "transparent" : fromMe ? "brand.tint" : "background.paper",
  color: "text.primary",
  whiteSpace: "pre-wrap" as const,
  overflowWrap: "anywhere" as const,
});

function Media({ message }: { message: Message }) {
  const { t, i18n } = useTranslation();
  const media = message.media;
  if (!media || media.state !== "ready") {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ fontStyle: "italic" }}>
        {t(media?.state === "pending" ? "conversations.media.pending" : "conversations.media.unavailable")}
      </Typography>
    );
  }
  const src = mediaUrl(media.id);
  // Known dimensions reserve the space before the file loads, so the list does not jump.
  const ratio = media.width && media.height ? `${media.width} / ${media.height}` : undefined;
  switch (message.kind) {
    case "image":
    case "sticker": {
      const size = message.kind === "sticker" ? STICKER : MEDIA_MAX;
      return (
        <Link href={src} target="_blank" rel="noopener" sx={{ display: "block", lineHeight: 0 }}>
          <Box
            component="img"
            src={src}
            alt={media.name ?? t(`conversations.kind.${message.kind}`)}
            loading="lazy"
            sx={{ display: "block", width: `${size}px`, maxWidth: "100%", aspectRatio: ratio, height: "auto", objectFit: "cover", borderRadius: `${tokens.radius.md}px` }}
          />
        </Link>
      );
    }
    case "video":
      return (
        <Box
          component="video"
          src={src}
          controls
          preload="metadata"
          sx={{ display: "block", width: `${MEDIA_MAX}px`, maxWidth: "100%", aspectRatio: ratio, borderRadius: `${tokens.radius.md}px` }}
        />
      );
    case "audio":
      return <Box component="audio" src={src} controls preload="metadata" aria-label={t("conversations.kind.audio")} sx={{ display: "block", width: `${MEDIA_MAX}px`, maxWidth: "100%" }} />;
    default:
      return (
        <Link href={src} download={media.name ?? true} underline="none" sx={{ display: "flex", alignItems: "center", gap: 1, color: "text.primary", minWidth: 0 }}>
          <DescriptionOutlinedIcon />
          <ListItemText
            sx={{ minWidth: 0, my: 0 }}
            primary={media.name ?? t("conversations.kind.document")}
            secondary={fileSize(media.size, i18n.language)}
            slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
          />
        </Link>
      );
  }
}

/** The text of a bubble: parsed once per body, in its own direction (a Hebrew or Arabic line aligns right). */
function Text({ body }: { body: string }) {
  const nodes = useMemo(() => renderMarkup(body), [body]);
  return <div dir="auto">{nodes}</div>;
}

function Content({ message }: { message: Message }) {
  const { t } = useTranslation();
  const placeholder = (text: string) => (
    <Typography variant="body2" color="text.secondary" sx={{ fontStyle: "italic" }}>
      {text}
    </Typography>
  );
  if (message.isDeleted) return placeholder(t("conversations.message.deleted"));
  const text = message.body ? <Text body={message.body} /> : null;
  switch (message.kind) {
    case "text":
      return text;
    case "location": {
      const point = parseLocation(message.body);
      return (
        <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start", minWidth: 0 }}>
          <PlaceOutlinedIcon fontSize="small" />
          {point ? (
            <Link href={`https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lng}#map=16/${point.lat}/${point.lng}`} target="_blank" rel="noopener noreferrer" sx={{ color: "brand.text" }}>
              {message.body}
            </Link>
          ) : (
            <span>{message.body ?? t("conversations.kind.location")}</span>
          )}
        </Stack>
      );
    }
    case "contact": {
      const card = parseVCard(message.body);
      return (
        <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start", minWidth: 0 }}>
          <PersonOutlineIcon fontSize="small" />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle1" component="p">
              {card?.name ?? t("conversations.kind.contact")}
            </Typography>
            {card?.phones.map((phone) => (
              <Typography key={phone} variant="body2">
                {phone}
              </Typography>
            ))}
          </Box>
        </Stack>
      );
    }
    case "unsupported":
      return placeholder(t("conversations.message.unsupported"));
    default:
      return (
        <Stack spacing={0.5} sx={{ minWidth: 0 }}>
          <Media message={message} />
          {(message.kind === "audio" || message.kind === "image") && <MessageAiText message={message} />}
          {text}
        </Stack>
      );
  }
}

function Quote({ quoted, quotedId, onJump }: { quoted: Message | null | undefined; quotedId: string; onJump: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <ButtonBase
      onClick={() => onJump(quotedId)}
      aria-label={t("conversations.message.goToQuoted")}
      sx={{
        display: "block",
        width: "100%",
        textAlign: "left",
        mb: 0.5,
        px: 1,
        py: 0.5,
        borderRadius: `${tokens.radius.md}px`,
        bgcolor: "action.hover",
        boxShadow: (theme) => `inset 3px 0 0 ${theme.palette.brand.text}`,
      }}
    >
      <Typography variant="caption" component="p" sx={{ color: "brand.text", fontWeight: 600 }}>
        {quoted ? (quoted.fromMe ? t("conversations.you") : (quoted.author?.displayName ?? t("conversations.them"))) : t("conversations.message.quoted")}
      </Typography>
      {quoted && (
        <Typography variant="body2" color="text.secondary" dir="auto" sx={{ display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>
          {messagePreview(t, quoted)}
        </Typography>
      )}
    </ButtonBase>
  );
}

function Reactions({ reactions }: { reactions: Message["reactions"] }) {
  const { t } = useTranslation();
  if (reactions.length === 0) return null;
  const counts = new Map<string, number>();
  for (const r of reactions) counts.set(r.emoji, (counts.get(r.emoji) ?? 0) + 1);
  const label = t("conversations.message.reactions", { list: [...counts.keys()].join(" ") });
  return (
    <Box aria-label={label} role="img" sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: -0.5 }}>
      {[...counts].map(([emoji, count]) => (
        <Box key={emoji} component="span" sx={{ px: 0.75, borderRadius: `${tokens.radius.pill}px`, bgcolor: "background.paper", boxShadow: (theme) => theme.shadows[1], typography: "caption" }}>
          {emoji}
          {count > 1 && ` ${count}`}
        </Box>
      ))}
    </Box>
  );
}

function Row({ fromMe, children, menu }: { fromMe: boolean; children: ReactNode; menu?: ReactNode }) {
  return (
    <Box sx={{ display: "flex", justifyContent: fromMe ? "flex-end" : "flex-start", alignItems: "flex-start", gap: 0.5, minWidth: 0 }}>
      {fromMe && menu}
      <Stack spacing={0.5} sx={{ minWidth: 0, maxWidth: "80%", alignItems: fromMe ? "flex-end" : "flex-start" }}>
        {children}
      </Stack>
      {!fromMe && menu}
    </Box>
  );
}

function Footer({ message }: { message: Pick<Message, "sentAt" | "isEdited" | "isStarred" | "fromMe" | "ack" | "isDeleted"> }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  return (
    <Box sx={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 0.5, mt: 0.25, color: "text.secondary" }}>
      {message.isStarred && <StarIcon titleAccess={t("conversations.message.starred")} sx={{ fontSize: "0.875rem" }} />}
      {message.isEdited && !message.isDeleted && <Typography variant="caption">{t("conversations.message.edited")}</Typography>}
      <Typography variant="caption" component="time" dateTime={message.sentAt}>
        {messageTime(message.sentAt, i18n.language, timeZone)}
      </Typography>
      {message.fromMe && !message.isDeleted && <AckMark ack={message.ack} />}
    </Box>
  );
}

type Props = {
  message: Message;
  /** The quoted message when loaded; undefined while unknown. */
  quoted?: Message | null;
  actions: MessageActions;
  isGroup: boolean;
  highlighted?: boolean;
  onAction: (action: BubbleAction) => void;
};

export function MessageBubble({ message, quoted, actions, isGroup, highlighted = false, onAction }: Props) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [reacting, setReacting] = useState(false);
  // A pending own send turns uncertain after a while: re-render at that moment.
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const wait = pendingFor(message);
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(tick, wait);
    return () => clearTimeout(timer);
  }, [wait]);
  const close = () => {
    setAnchor(null);
    setReacting(false);
  };
  const run = (type: "reply" | "edit" | "delete" | "copy" | "star") => {
    close();
    onAction({ type, message });
  };

  if (message.kind === "system") {
    return (
      <Typography variant="caption" color="text.secondary" component="p" sx={{ textAlign: "center", overflowWrap: "anywhere" }}>
        {message.body}
      </Typography>
    );
  }

  const bare = message.kind === "sticker" && !message.isDeleted;
  const menu = (
    <>
      <IconButton
        size="small"
        aria-label={t("conversations.message.options")}
        aria-haspopup="menu"
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ flexShrink: 0, color: "text.secondary" }}
      >
        <ExpandMoreIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close}>
        {reacting ? (
          <Box role="group" aria-label={t("conversations.message.react")} sx={{ display: "flex", flexWrap: "wrap", px: 1 }}>
            {REACTIONS.map((emoji) => (
              <MenuItem
                key={emoji}
                aria-label={emoji}
                onClick={() => {
                  close();
                  const mine = message.reactions.find((r) => r.fromMe)?.emoji;
                  onAction({ type: "react", message, emoji: mine === emoji ? "" : emoji });
                }}
              >
                {emoji}
              </MenuItem>
            ))}
          </Box>
        ) : (
          [
            actions.reply && <MenuItem key="reply" onClick={() => run("reply")}>{t("conversations.message.reply")}</MenuItem>,
            actions.react && <MenuItem key="react" onClick={() => setReacting(true)}>{t("conversations.message.react")}</MenuItem>,
            actions.copy && <MenuItem key="copy" onClick={() => run("copy")}>{t("conversations.message.copy")}</MenuItem>,
            actions.edit && <MenuItem key="edit" onClick={() => run("edit")}>{t("conversations.message.edit")}</MenuItem>,
            actions.star && (
              <MenuItem key="star" onClick={() => run("star")}>
                {t(message.isStarred ? "conversations.message.unstar" : "conversations.message.star")}
              </MenuItem>
            ),
            actions.delete && <MenuItem key="delete" onClick={() => run("delete")}>{t("conversations.message.delete")}</MenuItem>,
          ]
        )}
      </Menu>
    </>
  );

  const uncertain = isUncertain(message);
  const failed = message.fromMe && message.ack === MESSAGE_ACK.failed;

  return (
    <Row fromMe={message.fromMe} menu={menu}>
      <Box
        data-message-id={message.id}
        data-highlighted={highlighted || undefined}
        sx={[
          bubbleSx(message.fromMe, bare),
          highlighted && ((theme) => ({ outline: `2px solid ${theme.palette.brand.focus}`, outlineOffset: "2px" })),
        ]}
      >
        {isGroup && !message.fromMe && message.author?.displayName && (
          <Typography variant="caption" component="p" sx={{ color: "brand.text", fontWeight: 600 }}>
            {message.author.displayName}
          </Typography>
        )}
        {message.isForwarded && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ fontStyle: "italic" }}>
            {t("conversations.message.forwarded")}
          </Typography>
        )}
        {message.quotedId && !message.isDeleted && <Quote quoted={quoted} quotedId={message.quotedId} onJump={(id) => onAction({ type: "jump", id })} />}
        <Content message={message} />
        <Footer message={message} />
      </Box>
      <Reactions reactions={message.reactions} />
      {(failed || uncertain) && (
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 1 }}>
          <Typography variant="caption" color={failed ? "error" : "text.secondary"}>
            {t(failed ? "conversations.send.failed" : "conversations.send.uncertain")}
          </Typography>
          {message.body !== null && !message.media && (
            <Button size="small" onClick={() => onAction({ type: "resend", message })}>
              {t(failed ? "conversations.send.retry" : "conversations.send.sendAgain")}
            </Button>
          )}
        </Box>
      )}
    </Row>
  );
}

/** A send the server has not answered yet. */
export function OutboxBubble({ item, onRetry, onDiscard }: { item: OutboxItem; onRetry: () => void; onDiscard: () => void }) {
  const { t } = useTranslation();
  const failed = item.state === "failed";
  // Found in storage after a long time: the server may hold it already, so the owner decides (same clientId).
  const stale = item.error === STALE;
  return (
    <Row fromMe>
      <Box sx={bubbleSx(true)} data-client-id={item.clientId}>
        {item.file && (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
            <DescriptionOutlinedIcon fontSize="small" />
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
              {item.file.name}
            </Typography>
          </Box>
        )}
        {item.body && <Text body={item.body} />}
        <Box sx={{ display: "flex", justifyContent: "flex-end", mt: 0.25, color: "text.secondary" }}>
          <AckMark ack={failed ? MESSAGE_ACK.failed : MESSAGE_ACK.pending} />
        </Box>
      </Box>
      {failed && (
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 1 }}>
          <Typography variant="caption" color={stale ? "text.secondary" : "error"}>
            {t(stale ? "conversations.send.uncertain" : "conversations.send.notSent")}
          </Typography>
          <Button size="small" onClick={onDiscard}>
            {t("conversations.send.discard")}
          </Button>
          <Button size="small" onClick={onRetry}>
            {t(stale ? "conversations.send.sendAgain" : "conversations.send.retry")}
          </Button>
        </Box>
      )}
    </Row>
  );
}
