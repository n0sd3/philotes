import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CloseIcon from "@mui/icons-material/Close";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import SearchIcon from "@mui/icons-material/Search";
import type { Conversation, Message } from "@philotes/shared";
import { Alert, Box, Button, IconButton, Link, List, ListItemButton, ListItemText, Menu, MenuItem, Skeleton, TextField, Typography } from "@mui/material";
import { useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, useNavigate } from "react-router";
import { useAccountTimeZone } from "../../app/auth";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { useConnections } from "../connections/api";
import { useDebouncedValue } from "../people/useDebouncedValue";
import { SEARCH_MIN, useConversation, useFindInConversation, useLinkPerson, useMessageAction, useUpdateConversation } from "./api";
import { ChannelMark, ConversationAvatar } from "./ConversationAvatar";
import { CreatePersonDialog, LinkPersonDialog } from "./ConversationDialogs";
import { Composer } from "./Composer";
import { conversationName, isMuted, listTime, messagePreview, MUTED_FOREVER } from "./format";
import type { BubbleAction } from "./MessageBubble";
import { MessageList } from "./MessageList";
import { useOutbox } from "./outbox";

function FindPanel({ conversationId, onPick, onClose }: { conversationId: string; onPick: (id: string) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const [text, setText] = useState("");
  const q = useDebouncedValue(text.trim());
  const found = useFindInConversation(conversationId, q);
  return (
    <Box sx={{ px: 2, pb: 1, bgcolor: "background.paper" }}>
      <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
        <TextField
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("conversations.find.placeholder")}
          slotProps={{ htmlInput: { "aria-label": t("conversations.find.label") } }}
          fullWidth
          autoFocus
          type="search"
        />
        <IconButton aria-label={t("conversations.find.close")} onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </Box>
      {q.length > 0 && q.length < SEARCH_MIN && (
        <Typography variant="caption" color="text.secondary">
          {t("conversations.find.tooShort", { count: SEARCH_MIN })}
        </Typography>
      )}
      {found.isError && <ErrorState error={found.error} onRetry={() => void found.refetch()} />}
      {found.data &&
        (found.data.items.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
            {t("conversations.find.empty")}
          </Typography>
        ) : (
          <List dense sx={{ maxHeight: "40vh", overflowY: "auto" }} aria-label={t("conversations.find.results")}>
            {found.data.items.map((m) => (
              <ListItemButton key={m.id} onClick={() => onPick(m.id)}>
                <ListItemText
                  primary={messagePreview(t, m)}
                  secondary={listTime(m.sentAt, i18n.language, timeZone)}
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
                />
              </ListItemButton>
            ))}
          </List>
        ))}
    </Box>
  );
}

function Header({ conversation, onBack, onFind }: { conversation: Conversation; onBack?: () => void; onFind: () => void }) {
  const { t } = useTranslation();
  const connections = useConnections();
  const update = useUpdateConversation(conversation.id);
  const unlink = useLinkPerson(conversation.id);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [dialog, setDialog] = useState<"link" | "create" | "block" | null>(null);
  const connection = connections.data?.items.find((c) => c.id === conversation.connectionId);
  const name = conversationName(conversation);
  const muted = isMuted(conversation);
  const pick = (action: () => void) => () => {
    setAnchor(null);
    action();
  };
  const error = update.error ?? unlink.error;

  return (
    <Box component="header" sx={{ bgcolor: "background.paper" }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: { xs: 1, sm: 2 }, py: 1, minWidth: 0 }}>
        {onBack && (
          <IconButton aria-label={t("conversations.back")} onClick={onBack}>
            <ArrowBackIcon />
          </IconButton>
        )}
        <ConversationAvatar conversation={conversation} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h4" component="h2" sx={{ overflowWrap: "anywhere" }}>
            {conversation.person ? (
              <Link component={RouterLink} to={`/people/${conversation.person.id}`} sx={{ color: "inherit" }}>
                {name}
              </Link>
            ) : (
              name
            )}
          </Typography>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ display: "flex", alignItems: "center", gap: 0.5, overflowWrap: "anywhere" }}>
            <ChannelMark channel={conversation.channel} size="0.875rem" />
            {connection?.name ?? ""}
            {conversation.blockedAt && ` · ${t("conversations.blocked")}`}
            {conversation.archivedAt && ` · ${t("conversations.archived")}`}
            {muted && ` · ${t("conversations.muted")}`}
          </Typography>
        </Box>
        <IconButton aria-label={t("conversations.find.label")} onClick={onFind}>
          <SearchIcon />
        </IconButton>
        <IconButton aria-label={t("conversations.menu", { name })} aria-haspopup="menu" onClick={(e) => setAnchor(e.currentTarget)}>
          <MoreVertIcon />
        </IconButton>
        <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
          {conversation.person
            ? [
                <MenuItem key="open" component={RouterLink} to={`/people/${conversation.person.id}`}>
                  {t("conversations.person.open")}
                </MenuItem>,
                <MenuItem key="unlink" onClick={pick(() => unlink.mutate(null))}>
                  {t("conversations.person.unlink")}
                </MenuItem>,
              ]
            : [
                <MenuItem key="link" onClick={pick(() => setDialog("link"))}>
                  {t("conversations.person.linkTitle")}
                </MenuItem>,
                <MenuItem key="create" onClick={pick(() => setDialog("create"))}>
                  {t("conversations.person.createTitle")}
                </MenuItem>,
              ]}
          <MenuItem onClick={pick(() => update.mutate({ archived: !conversation.archivedAt }))}>
            {t(conversation.archivedAt ? "conversations.actions.unarchive" : "conversations.actions.archive")}
          </MenuItem>
          <MenuItem onClick={pick(() => update.mutate({ mutedUntil: muted ? null : MUTED_FOREVER }))}>
            {t(muted ? "conversations.actions.unmute" : "conversations.actions.mute")}
          </MenuItem>
          <MenuItem onClick={pick(() => (conversation.blockedAt ? update.mutate({ blocked: false }) : setDialog("block")))}>
            {t(conversation.blockedAt ? "conversations.actions.unblock" : "conversations.actions.block")}
          </MenuItem>
        </Menu>
      </Box>
      {error && dialog === null && (
        <Alert severity="error" onClose={() => {
            update.reset();
            unlink.reset();
          }} sx={{ mx: 2, mb: 1 }}>
          {apiErrorMessage(t, error, "conversations")}
        </Alert>
      )}
      {dialog === "link" && <LinkPersonDialog conversation={conversation} onClose={() => setDialog(null)} />}
      {dialog === "create" && <CreatePersonDialog conversation={conversation} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={dialog === "block"}
        title={t("conversations.block.title", { name })}
        message={t("conversations.block.message")}
        confirmLabel={t("conversations.actions.block")}
        destructive
        loading={update.isPending}
        error={update.isError ? apiErrorMessage(t, update.error, "conversations") : undefined}
        onConfirm={() => update.mutate({ blocked: true }, { onSuccess: () => setDialog(null) })}
        onClose={() => {
          setDialog(null);
          update.reset();
        }}
      />
    </Box>
  );
}

type ViewProps = {
  id: string;
  /** Phones: back to the list. */
  onBack?: () => void;
  /** A message to show (a search hit from the list); `onJumped` runs once it was handled. */
  jumpTo?: string | null;
  onJumped?: () => void;
};

/** One conversation: header, messages and composer. */
export function ConversationView({ id, onBack, jumpTo: externalJump = null, onJumped }: ViewProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const conversation = useConversation(id);
  const connections = useConnections();
  // Null when the channel's connector is not installed: every channel action is then off.
  const capabilities = connections.data?.channels.find((ch) => ch.channel === conversation.data?.channel)?.capabilities ?? null;
  const outbox = useOutbox(id);
  const action = useMessageAction(id);
  const update = useUpdateConversation(id);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [deleting, setDeleting] = useState<Message | null>(null);
  const [attachments, setAttachments] = useState<File[]>([]);
  const [finding, setFinding] = useState(false);
  const [findJump, setFindJump] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  if (conversation.isPending) return <Box sx={{ p: 2 }}><LoadingState /></Box>;
  if (conversation.isError) {
    return (
      <Box sx={{ p: 2 }}>
        <ErrorState error={conversation.error} onRetry={() => void conversation.refetch()} />
        <Button sx={{ mt: 2 }} onClick={() => (onBack ? onBack() : navigate("/conversations"))}>
          {t("conversations.back")}
        </Button>
      </Box>
    );
  }
  const c = conversation.data;
  const canAttach = !!capabilities?.media && !c.blockedAt && !editing;

  const onAction = (a: BubbleAction) => {
    if (a.type === "jump") return;
    const m = a.message;
    switch (a.type) {
      case "reply":
        setEditing(null);
        return setReplyTo(m);
      case "edit":
        setReplyTo(null);
        return setEditing(m);
      case "delete":
        return setDeleting(m);
      case "copy":
        return void navigator.clipboard?.writeText(m.body ?? "");
      case "star":
        return action.mutate({ type: "star", messageId: m.id, starred: !m.isStarred });
      case "react":
        return action.mutate({ type: "react", messageId: m.id, emoji: a.emoji });
      case "resend":
        // A stored failed or uncertain send: a new clientId, chosen by the owner, never automatic.
        return outbox.send({ body: m.body ?? "", quotedId: m.quotedId ?? undefined });
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = [...e.dataTransfer.files];
    if (files.length && canAttach) setAttachments(files);
  };

  return (
    <Box
      sx={{ position: "relative", flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column" }}
      onDragOver={(e) => {
        if (!canAttach || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      // Only when the pointer leaves the whole view (to outside the window too), not when it moves between children.
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={onDrop}
    >
      <Header conversation={c} onBack={onBack} onFind={() => setFinding((v) => !v)} />
      {finding && (
        <FindPanel
          conversationId={id}
          onClose={() => setFinding(false)}
          onPick={(messageId) => {
            setFinding(false);
            setFindJump(messageId);
          }}
        />
      )}
      <MessageList
        conversation={c}
        capabilities={capabilities}
        outbox={outbox.items}
        onRetry={outbox.retry}
        onDiscard={outbox.discard}
        onAction={onAction}
        jumpTo={findJump ?? externalJump}
        onJumped={() => {
          setFindJump(null);
          onJumped?.();
        }}
      />
      {action.isError && (
        <Alert severity="error" onClose={() => action.reset()} sx={{ mx: 2, mb: 1 }}>
          {apiErrorMessage(t, action.error, "conversations")}
        </Alert>
      )}
      {c.blockedAt ? (
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, px: 2, pt: 1, pb: "max(8px, env(safe-area-inset-bottom))", bgcolor: "background.paper" }}>
          <Typography variant="body2" color="text.secondary" sx={{ flex: "1 1 200px" }}>
            {t("conversations.blockedNotice")}
          </Typography>
          <Button variant="outlined" loading={update.isPending} onClick={() => update.mutate({ blocked: false })}>
            {t("conversations.actions.unblock")}
          </Button>
        </Box>
      ) : connections.isPending ? (
        <Box sx={{ px: 2, pt: 1, pb: "max(8px, env(safe-area-inset-bottom))", bgcolor: "background.paper" }}>
          <Skeleton variant="rounded" height={40} />
        </Box>
      ) : connections.isError ? (
        <Box sx={{ px: 2, pt: 1, pb: "max(8px, env(safe-area-inset-bottom))", bgcolor: "background.paper" }}>
          <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />
        </Box>
      ) : capabilities ? (
        <Composer
          conversationId={id}
          capabilities={capabilities}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          editing={editing}
          onCancelEdit={() => setEditing(null)}
          attachments={attachments}
          onAttach={(files) => canAttach && setAttachments(files)}
          onClearAttachments={() => setAttachments([])}
          onSend={(draft) => {
            outbox.send(draft);
            setReplyTo(null);
          }}
          onEdit={(m, body) => action.mutate({ type: "edit", messageId: m.id, body }, { onSuccess: () => setEditing(null) })}
        />
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ px: 2, pt: 1, pb: "max(8px, env(safe-area-inset-bottom))", bgcolor: "background.paper" }}>
          {t("conversations.unavailable")}
        </Typography>
      )}
      {dragging && (
        <Box
          aria-hidden
          sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "action.selected", outline: (theme) => `2px dashed ${theme.palette.brand.focus}`, outlineOffset: "-8px", pointerEvents: "none" }}
        >
          <Typography variant="h4" component="p">
            {t("conversations.attach.drop")}
          </Typography>
        </Box>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("conversations.delete.title")}
        message={t("conversations.delete.message")}
        confirmLabel={t("common.delete")}
        destructive
        loading={action.isPending}
        onConfirm={() => deleting && action.mutate({ type: "delete", messageId: deleting.id }, { onSettled: () => setDeleting(null) })}
        onClose={() => setDeleting(null)}
      />
    </Box>
  );
}
