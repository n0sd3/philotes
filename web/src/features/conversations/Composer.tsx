import AttachFileIcon from "@mui/icons-material/AttachFile";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import InsertEmoticonOutlinedIcon from "@mui/icons-material/InsertEmoticonOutlined";
import MicNoneOutlinedIcon from "@mui/icons-material/MicNoneOutlined";
import ReplyIcon from "@mui/icons-material/Reply";
import SendIcon from "@mui/icons-material/Send";
import { messageSendInputSchema, type ConnectionCapabilities, type Message } from "@philotes/shared";
import { Alert, Box, IconButton, Popover, Stack, TextField, Typography, useMediaQuery } from "@mui/material";
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BaseModal } from "../../components/BaseModal";
import tokens from "../../theme/tokens.json";
import { draftOf, saveDraft } from "./drafts";
import { EMOJI } from "./emoji";
import { fileSize, messagePreview } from "./format";
import { canRecord, useAudioRecorder } from "./useAudioRecorder";

type Props = {
  /** Keys the unsent draft, which survives switching conversations. */
  conversationId: string;
  capabilities: ConnectionCapabilities;
  replyTo: Message | null;
  onCancelReply: () => void;
  editing: Message | null;
  onCancelEdit: () => void;
  /** Files waiting for the preview (attach button, paste, drop). */
  attachments: File[];
  onAttach: (files: File[]) => void;
  onClearAttachments: () => void;
  onSend: (draft: { body: string; quotedId?: string; file?: File }) => void;
  onEdit: (message: Message, body: string) => void;
};

function Bar({ icon, title, text, onClose, closeLabel }: { icon: ReactNode; title: string; text: string; onClose: () => void; closeLabel: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 1.5, py: 0.5, mb: 0.5, borderRadius: `${tokens.radius.md}px`, bgcolor: "action.hover" }}>
      <Box sx={{ color: "brand.text", display: "flex" }}>{icon}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" component="p" sx={{ color: "brand.text", fontWeight: 600 }}>
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>
          {text}
        </Typography>
      </Box>
      <IconButton aria-label={closeLabel} onClick={onClose} size="small">
        <CloseIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

function Preview({ files, onSend, onClose }: { files: File[]; onSend: (caption: string) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [caption, setCaption] = useState("");
  // Object URLs for image previews, revoked when the preview closes.
  const urls = useMemo(() => files.map((f) => (f.type.startsWith("image/") && typeof URL.createObjectURL === "function" ? URL.createObjectURL(f) : null)), [files]);
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls]);
  return (
    <BaseModal open title={t("conversations.attach.title", { count: files.length })} confirmText={t("conversations.send.action")} onSubmit={() => onSend(caption.trim())} onClose={onClose}>
      <Stack spacing={2} sx={{ pt: 1 }}>
        {files.map((file, i) => (
          <Box key={`${file.name}-${i}`} sx={{ display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 }}>
            {urls[i] ? (
              <Box component="img" src={urls[i]!} alt="" sx={{ width: "64px", height: "64px", objectFit: "cover", borderRadius: `${tokens.radius.md}px`, flexShrink: 0 }} />
            ) : (
              <DescriptionOutlinedIcon />
            )}
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                {file.name}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {fileSize(file.size, i18n.language)}
              </Typography>
            </Box>
          </Box>
        ))}
        <TextField label={t("conversations.attach.caption")} value={caption} onChange={(e) => setCaption(e.target.value)} multiline maxRows={4} fullWidth autoFocus />
      </Stack>
    </BaseModal>
  );
}

/** Text, emoji, files and voice; Enter sends where there is a physical keyboard. */
export function Composer({ conversationId, capabilities, replyTo, onCancelReply, editing, onCancelEdit, attachments, onAttach, onClearAttachments, onSend, onEdit }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState(() => draftOf(conversationId));
  const [emojiAnchor, setEmojiAnchor] = useState<HTMLElement | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const touch = useMediaQuery("(pointer: coarse)");
  const recorder = useAudioRecorder((file) => onSend({ body: "", file, quotedId: replyTo?.id }));
  const media = capabilities.media;

  // Entering edit mode starts from the message's text; leaving it (saved or cancelled) brings the draft back.
  // A failed edit keeps edit mode, and so the rewritten text.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editing) setText(editing.body ?? "");
    else if (wasEditing.current) setText(draftOf(conversationId));
    wasEditing.current = editing !== null;
  }, [editing, conversationId]);

  /** Typed text; outside edit mode it is also the conversation's draft. */
  const write = (value: string) => {
    setText(value);
    if (!editing) saveDraft(conversationId, value);
  };

  // The server's limit, checked here so a too long text never sits in the outbox failing.
  const tooLong = text.trim() !== "" && !messageSendInputSchema.shape.body.safeParse(text).success;

  const submit = () => {
    const body = text.trim();
    if (!body || tooLong) return;
    if (editing) onEdit(editing, body);
    else {
      onSend({ body, quotedId: replyTo?.id });
      write("");
    }
    input.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !touch && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
    if (e.key === "Escape" && editing) onCancelEdit();
  };

  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.length === 0 || !media || editing) return;
    e.preventDefault();
    onAttach(files);
  };

  const insertEmoji = (emoji: string) => {
    const el = input.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    write(text.slice(0, start) + emoji + text.slice(end));
    setEmojiAnchor(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const recording = recorder.state !== "idle";

  return (
    <Box sx={{ px: { xs: 1, sm: 2 }, pt: 1, pb: "max(8px, env(safe-area-inset-bottom))", bgcolor: "background.paper" }}>
      {replyTo && !editing && (
        <Bar
          icon={<ReplyIcon fontSize="small" />}
          title={replyTo.fromMe ? t("conversations.reply.toYou") : t("conversations.reply.title")}
          text={messagePreview(t, replyTo)}
          onClose={onCancelReply}
          closeLabel={t("conversations.reply.cancel")}
        />
      )}
      {editing && (
        <Bar
          icon={<EditOutlinedIcon fontSize="small" />}
          title={t("conversations.edit.title")}
          text={editing.body ?? ""}
          onClose={onCancelEdit}
          closeLabel={t("conversations.edit.cancel")}
        />
      )}
      {recorder.error && (
        <Alert severity="warning" sx={{ mb: 0.5 }}>
          {t(`conversations.voice.${recorder.error}`)}
        </Alert>
      )}
      {recording ? (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <IconButton aria-label={t("conversations.voice.cancel")} onClick={recorder.cancel}>
            <DeleteOutlineIcon />
          </IconButton>
          <Typography role="status" variant="body2" sx={{ flex: 1, color: "error.main" }}>
            {t(recorder.state === "starting" ? "conversations.voice.starting" : "conversations.voice.recording")}
          </Typography>
          <IconButton color="primary" aria-label={t("conversations.voice.send")} onClick={recorder.send} disabled={recorder.state !== "recording"}>
            <SendIcon />
          </IconButton>
        </Box>
      ) : (
        <Box sx={{ display: "flex", alignItems: "flex-end", gap: 0.5 }}>
          <IconButton aria-label={t("conversations.emoji")} onClick={(e) => setEmojiAnchor(e.currentTarget)}>
            <InsertEmoticonOutlinedIcon />
          </IconButton>
          {media && !editing && (
            <>
              <IconButton aria-label={t("conversations.attach.action")} onClick={() => fileInput.current?.click()}>
                <AttachFileIcon />
              </IconButton>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                data-testid="composer-file"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  if (files.length) onAttach(files);
                }}
              />
            </>
          )}
          <TextField
            inputRef={input}
            value={text}
            onChange={(e) => write(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder={t("conversations.composer.placeholder")}
            error={tooLong}
            helperText={tooLong ? t("conversations.composer.tooLong") : undefined}
            slotProps={{ htmlInput: { "aria-label": t("conversations.composer.label") } }}
            multiline
            maxRows={6}
            fullWidth
            sx={{ flex: 1, minWidth: 0 }}
          />
          {text.trim() || editing || !media || !canRecord() ? (
            <IconButton color="primary" aria-label={t(editing ? "conversations.edit.save" : "conversations.send.action")} onClick={submit} disabled={!text.trim() || tooLong}>
              <SendIcon />
            </IconButton>
          ) : (
            <IconButton aria-label={t("conversations.voice.start")} onClick={() => void recorder.start()}>
              <MicNoneOutlinedIcon />
            </IconButton>
          )}
        </Box>
      )}

      <Popover open={emojiAnchor !== null} anchorEl={emojiAnchor} onClose={() => setEmojiAnchor(null)} anchorOrigin={{ vertical: "top", horizontal: "left" }} transformOrigin={{ vertical: "bottom", horizontal: "left" }}>
        <Box role="group" aria-label={t("conversations.emoji")} sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(7, 44px)", sm: "repeat(8, 40px)" }, maxWidth: "100%", p: 1, maxHeight: "240px", overflowY: "auto" }}>
          {EMOJI.map((emoji) => (
            <IconButton key={emoji} aria-label={emoji} onClick={() => insertEmoji(emoji)} sx={{ width: { xs: "44px", sm: "40px" }, height: { xs: "44px", sm: "40px" }, minWidth: 0, minHeight: 0, fontSize: "1.25rem" }}>
              {emoji}
            </IconButton>
          ))}
        </Box>
      </Popover>

      {attachments.length > 0 && (
        <Preview
          files={attachments}
          onClose={onClearAttachments}
          onSend={(caption) => {
            attachments.forEach((file, i) => onSend({ body: i === 0 ? caption : "", file, quotedId: i === 0 ? replyTo?.id : undefined }));
            onClearAttachments();
          }}
        />
      )}
    </Box>
  );
}
