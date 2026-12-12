import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import ForwardIcon from "@mui/icons-material/Forward";
import MarkEmailReadOutlinedIcon from "@mui/icons-material/MarkEmailReadOutlined";
import MarkEmailUnreadOutlinedIcon from "@mui/icons-material/MarkEmailUnreadOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import ReplyAllIcon from "@mui/icons-material/ReplyAll";
import ReplyIcon from "@mui/icons-material/Reply";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import StarIcon from "@mui/icons-material/Star";
import type { MailMessage } from "@philotes/shared";
import { Alert, Box, Button, Link, List, ListItem, ListItemIcon, ListItemText, Menu, MenuItem, Paper, Skeleton, Stack, Typography } from "@mui/material";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAccountTimeZone } from "../../app/auth";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { fileSize } from "../conversations/format";
import { AddressLine } from "./AddressLine";
import { attachmentUrl, mailKeys, useDeleteMessages, useFlagMessages, useMailMessage, useMoveMessages, type MoveTarget } from "./api";
import { hasOtherRecipients } from "./compose";
import { isUidValidityChanged, mailErrorMessage } from "./errors";
import { useFolderName } from "./folders";
import { fullDate } from "./format";
import { MessageFrame } from "./MessageFrame";
import type { MailCtx } from "./types";

type Action = { key: string; label: string; icon: ReactNode; onClick: () => void; inline: boolean };

export function Reader({ ctx, uidValidity, uid, onBack }: { ctx: MailCtx; uidValidity: string; uid: number; onBack?: () => void }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const queryClient = useQueryClient();
  const folderName = useFolderName();
  const { account, folderId, folder } = ctx;
  const message = useMailMessage(account.id, folderId, uidValidity, uid);
  const flags = useFlagMessages();
  const move = useMoveMessages();
  const remove = useDeleteMessages();
  const [loadImages, setLoadImages] = useState(false);
  const [details, setDetails] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [moveAnchor, setMoveAnchor] = useState<HTMLElement | null>(null);
  const marked = useRef<number | null>(null);
  const data = message.data;
  const selection = { accountId: account.id, folderId, uidValidity, uids: [uid] };
  const failed = (error: unknown) => isUidValidityChanged(error) && ctx.onUidValidityChanged();

  const patch = (change: Partial<MailMessage>) => queryClient.setQueryData<MailMessage>(mailKeys.message(account.id, folderId, uidValidity, uid), (old) => old && { ...old, ...change });
  const setFlag = (name: "seen" | "flagged", on: boolean) =>
    flags.mutate({ ...selection, add: on ? [name] : [], remove: on ? [] : [name] }, { onSuccess: () => patch({ [name]: on }), onError: failed });

  // Opening a message marks it read, once: the server never does it by itself.
  useEffect(() => {
    if (data && !data.seen && marked.current !== uid) {
      marked.current = uid;
      setFlag("seen", true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, uid]);
  useEffect(() => {
    if (isUidValidityChanged(message.error)) ctx.onUidValidityChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message.error]);

  const moveTo = (to: MoveTarget, text: string) => {
    setMoveAnchor(null);
    setMoreAnchor(null);
    move.mutate({ ...selection, to }, { onSuccess: () => { ctx.notify({ severity: "success", text }); ctx.leave(); }, onError: failed });
  };
  const doDelete = () => {
    setConfirmDelete(false);
    remove.mutate(selection, {
      onSuccess: (result) => {
        ctx.notify({ severity: "success", text: t(result.permanent ? "mail.notice.deletedForGood" : "mail.notice.deleted") });
        ctx.leave();
      },
      onError: failed,
    });
  };

  const inTrash = folder?.role === "trash";
  const actionError = flags.error ?? move.error ?? remove.error;
  const busy = flags.isPending || move.isPending || remove.isPending;
  const own = account.address;

  const actions: Action[] = data
    ? [
        { key: "reply", label: t("mail.reader.reply"), icon: <ReplyIcon />, inline: true, onClick: () => ctx.compose({ mode: "reply", account, source: data }) },
        ...(hasOtherRecipients(data, own) ? [{ key: "replyAll", label: t("mail.reader.replyAll"), icon: <ReplyAllIcon />, inline: true, onClick: () => ctx.compose({ mode: "replyAll", account, source: data }) }] : []),
        { key: "forward", label: t("mail.reader.forward"), icon: <ForwardIcon />, inline: true, onClick: () => ctx.compose({ mode: "forward", account, source: data }) },
        ...(folder?.role === "archive" || folder?.role === "all" ? [] : [{ key: "archive", label: t("mail.reader.archive"), icon: <ArchiveOutlinedIcon />, inline: true, onClick: () => moveTo({ role: "archive" }, t("mail.notice.archived")) }]),
        { key: "delete", label: t("mail.reader.delete"), icon: <DeleteOutlinedIcon />, inline: true, onClick: () => (inTrash ? setConfirmDelete(true) : doDelete()) },
        { key: "seen", label: t(data.seen ? "mail.reader.markUnread" : "mail.reader.markRead"), icon: data.seen ? <MarkEmailUnreadOutlinedIcon /> : <MarkEmailReadOutlinedIcon />, inline: !ctx.narrow, onClick: () => { setMoreAnchor(null); setFlag("seen", !data.seen); } },
        { key: "flag", label: t(data.flagged ? "mail.reader.unflag" : "mail.reader.flag"), icon: data.flagged ? <StarIcon /> : <StarBorderIcon />, inline: !ctx.narrow, onClick: () => { setMoreAnchor(null); setFlag("flagged", !data.flagged); } },
      ]
    : [];
  const inline = actions.filter((a) => a.inline);
  const overflow = actions.filter((a) => !a.inline);
  const destinations = ctx.folders.filter((f) => f.id !== folderId);

  const toolbar = (
    <Box role="toolbar" aria-label={t("mail.reader.actions")} sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.5, minWidth: 0 }}>
      {onBack && (
        <RowActionIconButton aria-label={t("mail.back")} onClick={onBack}>
          <ArrowBackIcon />
        </RowActionIconButton>
      )}
      <Box sx={{ flex: 1 }} />
      {inline.map((a) => (
        <RowActionIconButton key={a.key} aria-label={a.label} title={a.label} disabled={busy} onClick={a.onClick} aria-pressed={a.key === "flag" ? data?.flagged : undefined}>
          {a.icon}
        </RowActionIconButton>
      ))}
      {data && (
        <RowActionIconButton aria-label={t("mail.reader.moveTo")} title={t("mail.reader.moveTo")} aria-haspopup="menu" disabled={busy || destinations.length === 0} onClick={(e) => setMoveAnchor(e.currentTarget)}>
          <DriveFileMoveOutlinedIcon />
        </RowActionIconButton>
      )}
      {overflow.length > 0 && (
        <RowActionIconButton aria-label={t("mail.reader.more")} aria-haspopup="menu" onClick={(e) => setMoreAnchor(e.currentTarget)}>
          <MoreVertIcon />
        </RowActionIconButton>
      )}
    </Box>
  );

  let body: ReactNode;
  if (message.isPending) {
    body = (
      <Box role="status" aria-label={t("common.loading")} aria-busy>
        <Skeleton variant="text" width="60%" height={32} />
        <Skeleton variant="rounded" height={160} sx={{ mt: 2 }} />
      </Box>
    );
  } else if (message.isError) {
    body = isUidValidityChanged(message.error) ? null : <ErrorState error={message.error} message={mailErrorMessage(t, message.error)} onRetry={() => void message.refetch()} />;
  } else if (data) {
    const attachments = data.attachments.filter((a) => !a.embedded);
    const showDetails = !ctx.narrow || details;
    body = (
      <Stack spacing={2}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h4" component="h2" sx={{ overflowWrap: "anywhere" }}>
            {data.subject || t("mail.noSubject")}
          </Typography>
          <Typography variant="body2" sx={{ overflowWrap: "anywhere", mt: 0.5 }}>
            {data.from ? <AddressLine addresses={[data.from]} people={data.people} /> : t("mail.unknownSender")}
          </Typography>
          {data.date && (
            <Typography variant="caption" color="text.secondary" component="time" dateTime={data.date}>
              {fullDate(data.date, i18n.language, timeZone)}
            </Typography>
          )}
          {ctx.narrow && (
            <Box>
              <Button size="small" aria-expanded={details} onClick={() => setDetails(!details)}>
                {t(details ? "mail.reader.hideDetails" : "mail.reader.details")}
              </Button>
            </Box>
          )}
          {showDetails && (
            <Stack spacing={0.5} sx={{ mt: 1 }}>
              {([["to", data.to], ["cc", data.cc], ["bcc", data.bcc], ["replyTo", data.replyTo]] as const).map(
                ([key, list]) =>
                  list.length > 0 && (
                    <Typography key={key} variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                      {t(`mail.reader.${key}`)}: <AddressLine addresses={list} people={data.people} />
                    </Typography>
                  ),
              )}
            </Stack>
          )}
        </Box>
        {data.remoteImageCount > 0 && !loadImages && (
          <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => setLoadImages(true)}>{t("mail.reader.loadImages")}</Button>}>
            {t("mail.reader.imagesBlocked", { count: data.remoteImageCount })}
          </Alert>
        )}
        {data.html ? (
          <MessageFrame html={data.html} loadImages={loadImages} />
        ) : (
          <Typography component="pre" variant="body1" sx={{ m: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontFamily: "inherit" }}>
            {data.text}
          </Typography>
        )}
        {data.truncated && <Alert severity="info">{t("mail.reader.truncated")}</Alert>}
        {attachments.length > 0 && (
          <Box component="section" aria-label={t("mail.reader.attachments")}>
            <Typography variant="subtitle2" component="h3">
              {t("mail.reader.attachments")}
            </Typography>
            <List dense disablePadding>
              {attachments.map((a) => (
                <ListItem key={a.part} disableGutters>
                  <ListItemIcon sx={{ minWidth: "32px" }}>
                    <AttachFileIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary={
                      <Link href={attachmentUrl(account.id, folderId, uidValidity, uid, a.part)} download={a.filename || undefined} sx={{ overflowWrap: "anywhere" }}>
                        {a.filename || t("mail.reader.unnamed")}
                      </Link>
                    }
                    secondary={fileSize(a.size, i18n.language)}
                  />
                </ListItem>
              ))}
            </List>
          </Box>
        )}
      </Stack>
    );
  }

  return (
    <Paper sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={2}>
        {toolbar}
        {actionError && !isUidValidityChanged(actionError) && <Alert severity="error">{mailErrorMessage(t, actionError)}</Alert>}
        {body}
      </Stack>
      <Menu anchorEl={moreAnchor} open={moreAnchor !== null} onClose={() => setMoreAnchor(null)}>
        {overflow.map((a) => (
          <MenuItem key={a.key} onClick={a.onClick}>
            <ListItemIcon>{a.icon}</ListItemIcon>
            <ListItemText>{a.label}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
      <Menu anchorEl={moveAnchor} open={moveAnchor !== null} onClose={() => setMoveAnchor(null)} slotProps={{ paper: { sx: { maxHeight: "60vh", maxWidth: "100%" } } }}>
        {destinations.map((f) => (
          <MenuItem key={f.id} onClick={() => moveTo({ folderId: f.id }, t("mail.notice.movedTo", { folder: folderName(f) }))}>
            {folderName(f)}
          </MenuItem>
        ))}
      </Menu>
      <ConfirmDialog
        open={confirmDelete}
        title={t("mail.deleteForGood.title")}
        message={t("mail.deleteForGood.message", { count: 1 })}
        confirmLabel={t("mail.deleteForGood.confirm")}
        destructive
        onConfirm={doDelete}
        onClose={() => setConfirmDelete(false)}
      />
    </Paper>
  );
}
