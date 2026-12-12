import AttachFileIcon from "@mui/icons-material/AttachFile";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import PushPinOutlinedIcon from "@mui/icons-material/PushPinOutlined";
import AddIcon from "@mui/icons-material/Add";
import { Box, Button, List, ListItem, ListItemButton, MenuItem, Paper, TextField, Typography } from "@mui/material";
import { APPLE_NOTE_LIMITS, appleNoteFolderIdSchema, appleNoteIdSchema, type AppleNoteFolder, type AppleNoteItem } from "@philotes/shared";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { useAccountTimeZone } from "../../app/auth";
import { useNavSurface } from "../../app/navigation";
import { EmptyState } from "../../components/EmptyState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { Title } from "../../components/Title";
import { formatInstant } from "../dates/format";
import { useDebouncedValue } from "../people/useDebouncedValue";
import { AppleGate, DataError } from "./AppleGate";
import { useAppleNoteFolders, useAppleNotes } from "./api";
import { folderLabel, folderRows } from "./helpers";
import { NewNoteDialog } from "./NewNoteDialog";
import { NoteReader } from "./NoteReader";

const LIST_PANE = "360px";
const ALL = "";
const column = { minHeight: 0, display: "flex", flexDirection: "column" } as const;

const notePath = (id: string | undefined, folder: string, q: string) => {
  const search = new URLSearchParams();
  if (folder) search.set("folder", folder);
  if (q) search.set("q", q);
  const text = search.toString();
  return `${id ? `/notes/${encodeURIComponent(id)}` : "/notes"}${text ? `?${text}` : ""}`;
};

function Row({ note, selected, to }: { note: AppleNoteItem; selected: boolean; to: string }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  return (
    <ListItem disablePadding>
      <ListItemButton component={RouterLink} to={to} selected={selected} aria-current={selected ? "page" : undefined} sx={{ flexDirection: "column", alignItems: "stretch", gap: 0.5, minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
          <Typography variant="body1" sx={{ flex: 1, minWidth: 0, fontWeight: selected ? 600 : undefined, overflowWrap: "anywhere" }}>
            {note.title || t("apple.notes.noTitle")}
          </Typography>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, flexShrink: 0, color: "text.secondary", "& svg": { fontSize: "1rem" } }}>
            {note.pinned && <PushPinOutlinedIcon titleAccess={t("apple.notes.pinned")} />}
            {note.locked && <LockOutlinedIcon titleAccess={t("apple.notes.locked")} />}
            {note.hasAttachments && <AttachFileIcon titleAccess={t("apple.notes.hasAttachments")} />}
          </Box>
        </Box>
        {note.snippet && (
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
            {note.snippet}
          </Typography>
        )}
        {note.modifiedAt && (
          <Typography variant="caption" color="text.secondary" component="time" dateTime={note.modifiedAt}>
            {formatInstant(note.modifiedAt, i18n.language, timeZone, { dateStyle: "medium" })}
          </Typography>
        )}
      </ListItemButton>
    </ListItem>
  );
}

function Notes({ notices, canWrite }: { notices: ReactNode; canWrite: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { noteId } = useParams();
  const [search, setSearch] = useSearchParams();
  const narrow = useNavSurface() === "pill";
  // A hand-edited address never reaches the server as a bad request: an unusable folder is "All notes".
  const folder = appleNoteFolderIdSchema.safeParse(search.get("folder")).data ?? ALL;
  const q = (search.get("q") ?? "").slice(0, APPLE_NOTE_LIMITS.query);
  const folders = useAppleNoteFolders();
  const folderList: AppleNoteFolder[] = useMemo(() => folders.data?.items ?? [], [folders.data]);
  const rows = folderRows(folderList);
  const current = folderList.find((f) => f.id === folder);
  const notes = useAppleNotes({ ...(folder && { folder }), ...(q && { q }) });
  const [creating, setCreating] = useState(false);
  const [text, setText] = useState(q);
  const typed = useDebouncedValue(text.trim());
  // The last ?q= this box wrote itself: a q that differs came from outside (Back/Forward) and the box follows it.
  const written = useRef(q);
  useEffect(() => {
    if (typed !== q && typed === text.trim()) {
      written.current = typed;
      setSearch((old) => {
        const next = new URLSearchParams(old);
        if (typed) next.set("q", typed);
        else next.delete("q");
        return next;
      }, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);
  useEffect(() => {
    if (q !== written.current) {
      written.current = q;
      setText(q);
    }
  }, [q]);

  const setFolder = (id: string) =>
    setSearch((old) => {
      const next = new URLSearchParams(old);
      if (id) next.set("folder", id);
      else next.delete("folder");
      return next;
    });
  const items = notes.data?.pages.flatMap((p) => p.items) ?? [];
  const leave = () => void navigate(notePath(undefined, folder, q));

  const list = (
    <MainContainer>
      <Title>{t("apple.notes.title")}</Title>
      {notices}
      {!canWrite && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 2 }}>
          {t("apple.notes.needsSession")}
        </Typography>
      )}
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mb: 2 }}>
        <TextField type="search" label={t("apple.notes.search")} value={text} onChange={(e) => setText(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} fullWidth />
        <TextField select label={t("apple.notes.folder")} value={rows.some((r) => r.folder.id === folder) ? folder : ALL} onChange={(e) => setFolder(e.target.value)} sx={{ flex: "1 1 160px", minWidth: 0 }}>
          <MenuItem value={ALL}>{t("apple.notes.allNotes")}</MenuItem>
          {rows.map(({ folder: f, depth }) => (
            <MenuItem key={f.id} value={f.id} sx={{ pl: 2 + depth * 2, whiteSpace: "normal", overflowWrap: "anywhere" }}>
              {folderLabel(t, f)} ({f.count})
            </MenuItem>
          ))}
        </TextField>
        <Button variant="contained" startIcon={<AddIcon />} disabled={!folders.isSuccess || current?.isTrash || !canWrite} onClick={() => setCreating(true)} sx={{ flexShrink: 0 }}>
          {t("apple.notes.new")}
        </Button>
      </Box>
      {notes.isPending ? (
        <LoadingState />
      ) : notes.isError ? (
        <DataError error={notes.error} service="notes" onRetry={() => void notes.refetch()} />
      ) : items.length === 0 ? (
        <Paper>
          <EmptyState title={t(q ? "apple.notes.emptySearch" : current?.isTrash ? "apple.notes.emptyTrash" : "apple.notes.empty")} />
        </Paper>
      ) : (
        <Paper>
          <List aria-label={t("apple.notes.listLabel")} sx={{ p: 0.5 }}>
            {items.map((n) => (
              <Row key={n.id} note={n} selected={n.id === noteId} to={notePath(n.id, folder, q)} />
            ))}
          </List>
        </Paper>
      )}
      {notes.hasNextPage && (
        <Box sx={{ mt: 2, textAlign: "center" }}>
          <Button variant="outlined" loading={notes.isFetchingNextPage} onClick={() => void notes.fetchNextPage()}>
            {t("apple.loadMore")}
          </Button>
        </Box>
      )}
    </MainContainer>
  );
  const reader = noteId && (
    <MainContainer>
      {narrow && <Title>{t("apple.notes.title")}</Title>}
      <NoteReader key={noteId} id={noteId} folders={folderList} canWrite={canWrite} onBack={narrow ? leave : undefined} onLeave={leave} />
    </MainContainer>
  );

  if (noteId && !appleNoteIdSchema.safeParse(noteId).success) return <Navigate to="/notes" replace />;
  return (
    <>
      {narrow ? (
        (reader || list)
      ) : (
        <Box sx={{ flex: 1, minHeight: 0, display: "flex" }}>
          <Box sx={{ ...column, width: LIST_PANE, maxWidth: "45%", flexShrink: 0 }}>{list}</Box>
          <Box sx={{ ...column, flex: 1, minWidth: 0, bgcolor: "background.default" }}>{reader || <EmptyState title={t("apple.notes.pick")} />}</Box>
        </Box>
      )}
      {creating && (
        <NewNoteDialog
          folders={folderList}
          folderId={current && !current.isTrash ? current.id : null}
          onCreated={(note) => {
            setCreating(false);
            void navigate(notePath(note.id, folder, q));
          }}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}

/** /notes and /notes/:noteId: Apple Notes through the iCloud bridge. A wide screen shows list and reader side by side; a phone shows one. */
export default function NotesPage() {
  const { t } = useTranslation();
  return (
    <AppleGate service="notes" title={t("apple.notes.title")}>
      {(notices, canWrite) => <Notes notices={notices} canWrite={canWrite} />}
    </AppleGate>
  );
}
