import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import ForwardIcon from "@mui/icons-material/Forward";
import MarkEmailReadOutlinedIcon from "@mui/icons-material/MarkEmailReadOutlined";
import MarkEmailUnreadOutlinedIcon from "@mui/icons-material/MarkEmailUnreadOutlined";
import MenuIcon from "@mui/icons-material/Menu";
import ReplyIcon from "@mui/icons-material/Reply";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import StarIcon from "@mui/icons-material/Star";
import type { MailListItem } from "@philotes/shared";
import { Alert, Box, Button, Checkbox, IconButton, List, ListItem, ListItemButton, Menu, MenuItem, Paper, TextField, Typography } from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";
import { useAccountTimeZone } from "../../app/auth";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { listTime } from "../conversations/format";
import { useDebouncedValue } from "../people/useDebouncedValue";
import { displayAddress } from "./address";
import { useDeleteMessages, useFlagMessages, useMailList, useMoveMessages, type MoveTarget } from "./api";
import { isUidValidityChanged, mailErrorMessage } from "./errors";
import { isOutgoingFolder, useFolderName } from "./folders";
import { mailPath } from "./paths";
import type { MailCtx } from "./types";

type Row = { item: MailListItem; uidValidity: string };

/** One row of the list: who, when, what, and what is known of it. The checkbox sits beside the link, never inside it. */
function MailRow({ ctx, row, selected, checked, showCheckbox, onToggle }: { ctx: MailCtx; row: Row; selected: boolean; checked: boolean; showCheckbox: boolean; onToggle: () => void }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const { item } = row;
  const outgoing = isOutgoingFolder(ctx.folder?.role);
  const who = outgoing ? item.to[0] ?? item.from : item.from;
  const weight = item.seen ? undefined : 600;
  const subject = item.subject || t("mail.noSubject");
  return (
    <ListItem disablePadding sx={{ alignItems: "stretch" }}>
      {showCheckbox && (
        <Checkbox checked={checked} onChange={onToggle} slotProps={{ input: { "aria-label": t("mail.list.select", { subject }) } }} sx={{ alignSelf: "flex-start" }} />
      )}
      <ListItemButton
        component={RouterLink}
        to={mailPath(ctx.account.id, ctx.folderId, { uidValidity: row.uidValidity, uid: item.uid }, ctx.q)}
        selected={selected}
        aria-current={selected ? "page" : undefined}
        sx={{ flex: 1, minWidth: 0, flexDirection: "column", alignItems: "stretch", gap: 0.5 }}
      >
        <Box sx={{ display: "flex", alignItems: "baseline", gap: 1, minWidth: 0 }}>
          <Typography variant="body1" sx={{ flex: 1, minWidth: 0, fontWeight: weight, overflowWrap: "anywhere" }}>
            {!item.seen && <span className="ph-visually-hidden">{t("mail.list.unread")} </span>}
            {outgoing && who ? `${t("mail.list.to")} ` : ""}
            {displayAddress(who) || t("mail.unknownSender")}
          </Typography>
          {item.date && (
            <Typography variant="caption" color="text.secondary" component="time" dateTime={item.date} sx={{ flexShrink: 0 }}>
              {listTime(item.date, i18n.language, timeZone)}
            </Typography>
          )}
        </Box>
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, minWidth: 0 }}>
          <Typography
            variant="body2"
            color={item.seen ? "text.secondary" : "text.primary"}
            sx={{ flex: 1, minWidth: 0, fontWeight: weight, overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
          >
            {subject}
          </Typography>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, flexShrink: 0, color: "text.secondary", "& svg": { fontSize: "1rem" } }}>
            {item.flagged && <StarIcon titleAccess={t("mail.list.flagged")} />}
            {item.answered && <ReplyIcon titleAccess={t("mail.list.answered")} />}
            {item.forwarded && <ForwardIcon titleAccess={t("mail.list.forwarded")} />}
            {item.hasAttachments && <AttachFileIcon titleAccess={t("mail.list.hasAttachments")} />}
          </Box>
        </Box>
      </ListItemButton>
    </ListItem>
  );
}

type Props = { ctx: MailCtx; selectedUid?: number; onSearch: (q: string) => void; onOpenFolders?: () => void };

/** The folder's messages (or a search in it), newest first, with several-at-once actions. */
export function MailList({ ctx, selectedUid, onSearch, onOpenFolders }: Props) {
  const { t } = useTranslation();
  const folderName = useFolderName();
  const { account, folderId, folder, q } = ctx;
  const list = useMailList(account.id, folderId, q);
  const flags = useFlagMessages();
  const move = useMoveMessages();
  const remove = useDeleteMessages();
  const uidValidity = list.data?.pages[0]?.uidValidity ?? "";
  const [text, setText] = useState(q);
  const typed = useDebouncedValue(text.trim());
  const [selected, setSelected] = useState<number[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [moveAnchor, setMoveAnchor] = useState<HTMLElement | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // The last ?q= this box wrote itself: a q that differs came from outside (Back/Forward) and the box follows it.
  const written = useRef(q);
  useEffect(() => {
    // A debounced value the box no longer shows (history moved it meanwhile) must not overwrite the address.
    if (typed !== q && typed === text.trim()) {
      written.current = typed;
      onSearch(typed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);
  useEffect(() => {
    if (q !== written.current) {
      written.current = q;
      setText(q);
    }
  }, [q]);
  // A new search or folder is another list, and a renumbered folder (new uidValidity) reuses uids for other messages:
  // what was ticked before is not ticked here, or an action would hit a different message.
  useEffect(() => setSelected([]), [q, folderId, account.id, uidValidity]);
  useEffect(() => {
    if (isUidValidityChanged(list.error)) ctx.onUidValidityChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.error]);

  const rows: Row[] = useMemo(() => {
    const seen = new Set<number>();
    // Paging by sequence can repeat a row when mail arrives between two pages.
    return (list.data?.pages ?? []).flatMap((page) => page.items.map((item) => ({ item, uidValidity: page.uidValidity }))).filter(({ item }) => !seen.has(item.uid) && !!seen.add(item.uid));
  }, [list.data]);
  const selection = { accountId: account.id, folderId, uidValidity, uids: selected };
  const destinations = ctx.folders.filter((f) => f.id !== folderId);
  const failed = (error: unknown) => {
    if (!isUidValidityChanged(error)) return;
    setSelected([]);
    ctx.onUidValidityChanged();
  };
  const actionError = flags.error ?? move.error ?? remove.error;
  const busy = flags.isPending || move.isPending || remove.isPending;
  const showCheckbox = !ctx.narrow || selecting;
  const clear = () => {
    setSelected([]);
    setSelecting(false);
  };

  const setFlag = (name: "seen" | "flagged", on: boolean) => flags.mutate({ ...selection, add: on ? [name] : [], remove: on ? [] : [name] }, { onError: failed });
  const moveTo = (to: MoveTarget) => {
    setMoveAnchor(null);
    move.mutate({ ...selection, to }, { onSuccess: () => { ctx.notify({ severity: "success", text: t("mail.notice.movedCount", { count: selected.length }) }); clear(); }, onError: failed });
  };
  const doDelete = () => {
    setConfirmDelete(false);
    remove.mutate(selection, { onSuccess: (r) => { ctx.notify({ severity: "success", text: t(r.permanent ? "mail.notice.deletedForGoodCount" : "mail.notice.deletedCount", { count: selected.length }) }); clear(); }, onError: failed });
  };

  const bulk = [
    { key: "read", label: t("mail.bulk.markRead"), icon: <MarkEmailReadOutlinedIcon />, onClick: () => setFlag("seen", true) },
    { key: "unread", label: t("mail.bulk.markUnread"), icon: <MarkEmailUnreadOutlinedIcon />, onClick: () => setFlag("seen", false) },
    { key: "flag", label: t("mail.bulk.flag"), icon: <StarIcon />, onClick: () => setFlag("flagged", true) },
    { key: "unflag", label: t("mail.bulk.unflag"), icon: <StarBorderIcon />, onClick: () => setFlag("flagged", false) },
    ...(folder?.role === "archive" || folder?.role === "all" ? [] : [{ key: "archive", label: t("mail.bulk.archive"), icon: <ArchiveOutlinedIcon />, onClick: () => moveTo({ role: "archive" }) }]),
    { key: "delete", label: t("mail.bulk.delete"), icon: <DeleteOutlinedIcon />, onClick: () => (folder?.role === "trash" ? setConfirmDelete(true) : doDelete()) },
  ];

  const header =
    selected.length > 0 ? (
      <Box role="toolbar" aria-label={t("mail.bulk.label")} sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.5, mb: 2 }}>
        <Typography variant="subtitle1" component="p" sx={{ flex: "1 1 120px", minWidth: 0 }}>
          {t("mail.bulk.count", { count: selected.length })}
        </Typography>
        {bulk.map((a) => (
          <RowActionIconButton key={a.key} aria-label={a.label} title={a.label} disabled={busy} onClick={a.onClick}>
            {a.icon}
          </RowActionIconButton>
        ))}
        <RowActionIconButton aria-label={t("mail.bulk.moveTo")} title={t("mail.bulk.moveTo")} aria-haspopup="menu" disabled={busy || destinations.length === 0} onClick={(e) => setMoveAnchor(e.currentTarget)}>
          <DriveFileMoveOutlinedIcon />
        </RowActionIconButton>
        <RowActionIconButton aria-label={t("mail.bulk.clear")} title={t("mail.bulk.clear")} onClick={clear}>
          <CloseIcon />
        </RowActionIconButton>
      </Box>
    ) : (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2, minWidth: 0 }}>
        {onOpenFolders && (
          <IconButton aria-label={t("mail.folders.open")} onClick={onOpenFolders}>
            <MenuIcon />
          </IconButton>
        )}
        <Typography variant="h4" component="h2" sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
          {folder ? folderName(folder) : t("mail.title")}
        </Typography>
        {ctx.narrow && rows.length > 0 && (
          <Button variant="outlined" aria-pressed={selecting} onClick={() => setSelecting(!selecting)}>
            {t("mail.bulk.select")}
          </Button>
        )}
      </Box>
    );

  return (
    <>
      {header}
      <TextField
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("mail.search.placeholder")}
        slotProps={{ htmlInput: { "aria-label": t("mail.search.label"), maxLength: 200 } }}
        fullWidth
        sx={{ mb: 2 }}
      />
      {actionError && !isUidValidityChanged(actionError) && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {mailErrorMessage(t, actionError)}
        </Alert>
      )}
      {list.isPending ? (
        <LoadingState />
      ) : list.isError && !list.data ? (
        isUidValidityChanged(list.error) ? null : <ErrorState error={list.error} message={mailErrorMessage(t, list.error)} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 && !list.hasNextPage ? (
        <Paper>
          <EmptyState title={q ? t("mail.search.empty", { q }) : t("mail.list.empty")} />
        </Paper>
      ) : (
        <Paper>
          <List aria-label={folder ? folderName(folder) : t("mail.title")}>
            {rows.map((row) => (
              <MailRow
                key={row.item.uid}
                ctx={ctx}
                row={row}
                selected={row.item.uid === selectedUid}
                checked={selected.includes(row.item.uid)}
                showCheckbox={showCheckbox}
                onToggle={() => setSelected((old) => (old.includes(row.item.uid) ? old.filter((u) => u !== row.item.uid) : old.length >= 100 ? old : [...old, row.item.uid]))}
              />
            ))}
          </List>
          {list.hasNextPage && (
            <Box sx={{ textAlign: "center", pb: 1 }}>
              <Button onClick={() => void list.fetchNextPage()} loading={list.isFetchingNextPage}>
                {t(q ? "mail.search.older" : "mail.list.loadMore")}
              </Button>
            </Box>
          )}
          {list.isFetchNextPageError && (
            <Box sx={{ p: 1 }}>
              <ErrorState error={list.error} message={mailErrorMessage(t, list.error)} onRetry={() => void list.fetchNextPage()} />
            </Box>
          )}
        </Paper>
      )}
      <Menu anchorEl={moveAnchor} open={moveAnchor !== null} onClose={() => setMoveAnchor(null)} slotProps={{ paper: { sx: { maxHeight: "60vh", maxWidth: "100%" } } }}>
        {destinations.map((f) => (
          <MenuItem key={f.id} onClick={() => moveTo({ folderId: f.id })}>
            {folderName(f)}
          </MenuItem>
        ))}
      </Menu>
      <ConfirmDialog
        open={confirmDelete}
        title={t("mail.deleteForGood.title")}
        message={t("mail.deleteForGood.message", { count: selected.length })}
        confirmLabel={t("mail.deleteForGood.confirm")}
        destructive
        onConfirm={doDelete}
        onClose={() => setConfirmDelete(false)}
      />
    </>
  );
}
