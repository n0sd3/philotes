import AddIcon from "@mui/icons-material/Add";
import CreateNewFolderOutlinedIcon from "@mui/icons-material/CreateNewFolderOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import DriveFileRenameOutlineIcon from "@mui/icons-material/DriveFileRenameOutline";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import RestoreFromTrashOutlinedIcon from "@mui/icons-material/RestoreFromTrashOutlined";
import { Alert, Box, Breadcrumbs, Button, LinearProgress, Link, List, ListItem, ListItemButton, Menu, MenuItem, Paper, Tab, Tabs, Typography, useMediaQuery, useTheme } from "@mui/material";
import { APPLE_DRIVE_ROOT, appleDriveIdSchema, type AppleDriveItem } from "@philotes/shared";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, useSearchParams } from "react-router";
import { useAccountTimeZone } from "../../app/auth";
import { EmptyState } from "../../components/EmptyState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { Title } from "../../components/Title";
import { formatInstant } from "../dates/format";
import { ActionSnackbar } from "./ActionSnackbar";
import { AppleGate, DataError } from "./AppleGate";
import { DRIVE_VIEWS, driveDownloadUrl, driveErrorText, formatBytes, iconKind, keepsFormOpen, pathOf, rowActions, type DriveView, type IconKind, type RowAction } from "./driveHelpers";
import { displayName } from "./displayName";
import { MoveDialog, NameDialog, TrashDialog } from "./DriveDialogs";
import { useAppleDriveFolder, useAppleDriveList, useAppleDriveStorage, useDriveWrite, type DriveWrite } from "./api";
import type { Notice } from "./notice";
import { UploadRows, useUploadQueue } from "./UploadQueue";

type Dialog = { kind: "newFolder" } | { kind: "rename" | "move" | "trash"; item: AppleDriveItem };

const ICONS: Record<IconKind, ReactNode> = {
  folder: <FolderOutlinedIcon />,
  image: <ImageOutlinedIcon />,
  pdf: <PictureAsPdfOutlinedIcon />,
  text: <DescriptionOutlinedIcon />,
  file: <InsertDriveFileOutlinedIcon />,
};
const ACTION_ICONS: Record<RowAction, ReactNode> = {
  download: <DownloadOutlinedIcon />,
  rename: <DriveFileRenameOutlineIcon />,
  move: <DriveFileMoveOutlinedIcon />,
  trash: <DeleteOutlinedIcon />,
  restore: <RestoreFromTrashOutlinedIcon />,
};

const folderPath = (id: string) => (id === APPLE_DRIVE_ROOT ? "/files" : `/files?folder=${encodeURIComponent(id)}`);

function RowActions({ item, view, canWrite, busy, narrow, onAction }: { item: AppleDriveItem; view: DriveView; canWrite: boolean; busy: boolean; narrow: boolean; onAction: (action: RowAction, item: AppleDriveItem) => void }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const actions = rowActions(item, view, canWrite);
  if (actions.length === 0) return null;
  const name = displayName(item.name);
  const label = (a: (typeof actions)[number]) => (a.disabled ? t("apple.files.tooLargeToDownload") : t(`apple.files.action.${a.action}`, { name }));
  const disabled = (a: (typeof actions)[number]) => busy || !!a.disabled;
  if (narrow) {
    return (
      <>
        <RowActionIconButton aria-label={t("apple.files.moreFor", { name })} aria-haspopup="menu" disabled={busy} onClick={(e) => setAnchor(e.currentTarget)}>
          <MoreVertIcon />
        </RowActionIconButton>
        <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
          {actions.map((a) =>
            a.action === "download" ? (
              <MenuItem key={a.action} component="a" {...(!disabled(a) && { href: driveDownloadUrl(item.id) })} download disabled={disabled(a)} onClick={() => setAnchor(null)}>
                {label(a)}
              </MenuItem>
            ) : (
              <MenuItem
                key={a.action}
                disabled={disabled(a)}
                onClick={() => {
                  setAnchor(null);
                  onAction(a.action, item);
                }}
              >
                {label(a)}
              </MenuItem>
            ),
          )}
        </Menu>
      </>
    );
  }
  return (
    <>
      {actions.map((a) =>
        a.action === "download" ? (
          <RowActionIconButton key={a.action} {...(!disabled(a) && { href: driveDownloadUrl(item.id), download: true })} aria-label={label(a)} disabled={disabled(a)}>
            {ACTION_ICONS.download}
          </RowActionIconButton>
        ) : (
          <RowActionIconButton key={a.action} aria-label={label(a)} disabled={disabled(a)} onClick={() => onAction(a.action, item)}>
            {ACTION_ICONS[a.action]}
          </RowActionIconButton>
        ),
      )}
    </>
  );
}

function Row({ item, view, canWrite, busy, narrow, onAction }: { item: AppleDriveItem; view: DriveView; canWrite: boolean; busy: boolean; narrow: boolean; onAction: (action: RowAction, item: AppleDriveItem) => void }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const day = (iso: string) => formatInstant(iso, i18n.language, timeZone, { dateStyle: "medium" });
  const parts =
    view === "trash"
      ? [item.expiresAt && t("apple.files.expires", { date: day(item.expiresAt) }), item.size !== null && formatBytes(item.size, i18n.language)]
      : view === "recents"
        ? [item.openedAt && t("apple.files.opened", { date: day(item.openedAt) }), item.size !== null && formatBytes(item.size, i18n.language)]
        : [item.modifiedAt && day(item.modifiedAt), item.size !== null && formatBytes(item.size, i18n.language)];
  const body = (
    <>
      <Box aria-hidden sx={{ display: "flex", flexShrink: 0, color: "text.secondary" }}>
        {ICONS[iconKind(item)]}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body1" sx={{ overflowWrap: "anywhere" }}>
          {displayName(item.name) || t("apple.files.noName")}
        </Typography>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: "anywhere" }}>
          {parts.filter(Boolean).join(" · ")}
        </Typography>
      </Box>
    </>
  );
  const bodySx = { display: "flex", alignItems: "center", gap: 2, minWidth: 0, flex: 1, py: 1 } as const;
  const opensFolder = view === "browse" && item.kind === "folder";
  return (
    <ListItem disablePadding sx={{ alignItems: "center" }}>
      {opensFolder ? (
        <ListItemButton component={RouterLink} to={folderPath(item.id)} sx={bodySx}>
          {body}
        </ListItemButton>
      ) : (
        <Box sx={{ ...bodySx, px: 2 }}>{body}</Box>
      )}
      <Box sx={{ display: "flex", flexShrink: 0, pr: 1 }}>
        <RowActions item={item} view={view} canWrite={canWrite} busy={busy} narrow={narrow} onAction={onAction} />
      </Box>
    </ListItem>
  );
}

function Storage({ canWrite }: { canWrite: boolean }) {
  const { t, i18n } = useTranslation();
  const storage = useAppleDriveStorage(canWrite);
  if (!canWrite || storage.isPending) return null;
  if (storage.isError || storage.data.usedBytes === null || storage.data.totalBytes === null || storage.data.totalBytes === 0) {
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2 }}>
        <Typography variant="caption" color="text.secondary">
          {t("apple.files.storageFailed")}
        </Typography>
        <Button size="small" onClick={() => void storage.refetch()}>
          {t("common.retry")}
        </Button>
      </Box>
    );
  }
  const { usedBytes, totalBytes } = storage.data;
  const text = t("apple.files.storage", { used: formatBytes(usedBytes, i18n.language), total: formatBytes(totalBytes, i18n.language) });
  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="caption" color="text.secondary" component="p">
        {text}
      </Typography>
      <LinearProgress variant="determinate" value={Math.min(100, (usedBytes / totalBytes) * 100)} aria-label={text} />
    </Box>
  );
}

function Files({ notices, canWrite }: { notices: ReactNode; canWrite: boolean }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down("sm"), { noSsr: true });
  const [search, setSearch] = useSearchParams();
  const view = DRIVE_VIEWS.find((v) => v === search.get("view")) ?? "browse";
  // A hand-edited address never reaches the server as a bad request: an unusable folder is the top.
  const parent = appleDriveIdSchema.safeParse(search.get("folder")).data ?? APPLE_DRIVE_ROOT;
  const browse = view === "browse";
  const folder = useAppleDriveFolder(parent, browse);
  const other = useAppleDriveList(browse ? "recents" : view, !browse && canWrite);
  const active = browse ? folder : other;
  const items = active.data?.items ?? [];
  const loaded = browse ? folder.isSuccess && folder.data.path.at(-1)?.id === parent : false;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const dialogOpen = useRef(false);
  dialogOpen.current = dialog !== null;
  const lastName = useRef("");
  const write = useDriveWrite(
    (w) => {
      setDialog(null);
      setNotice({ severity: "success", text: t(`apple.files.done.${w.kind}`) });
    },
    (error) => {
      if (dialogOpen.current && keepsFormOpen(error)) return;
      setDialog(null);
      setNotice({ severity: "warning", text: driveErrorText(t, error, lastName.current) });
    },
  );
  const run = (w: DriveWrite, name: string) => {
    lastName.current = name;
    write.mutate(w);
  };
  const uploads = useUploadQueue(parent, loaded ? items.map((i) => i.name) : [], canWrite);
  const fileInput = useRef<HTMLInputElement>(null);
  const canUpload = canWrite && browse && loaded;
  const closeDialog = () => {
    write.reset();
    setDialog(null);
  };

  const onAction = (action: RowAction, item: AppleDriveItem) => {
    if (action === "restore") return item.etag && run({ kind: "restore", id: item.id, input: { etag: item.etag } }, item.name);
    if (action === "rename" || action === "move" || action === "trash") {
      write.reset();
      setDialog({ kind: action, item });
    }
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    if (!canUpload) return;
    const files: File[] = [];
    let folders = 0;
    for (const entry of Array.from(e.dataTransfer.items)) {
      if (entry.kind !== "file") continue;
      if (entry.webkitGetAsEntry?.()?.isDirectory) folders++;
      else {
        const file = entry.getAsFile();
        if (file) files.push(file);
      }
    }
    if (folders > 0) setNotice({ severity: "info", text: t("apple.files.foldersSkipped") });
    uploads.add(files);
  };
  const setView = (v: DriveView) => setSearch(v === "browse" ? {} : { view: v });

  const label = t("apple.files.root");
  const steps = folder.data && loaded ? pathOf(folder.data.path, label) : [{ id: APPLE_DRIVE_ROOT, name: label }];
  const empty = t(browse ? "apple.files.empty" : view === "recents" ? "apple.files.emptyRecents" : "apple.files.emptyTrash");
  const needsSession = !browse && !canWrite;

  return (
    <MainContainer>
      <Title>{t("apple.files.title")}</Title>
      {notices}
      <Tabs value={view} onChange={(_, v: DriveView) => setView(v)} aria-label={t("apple.files.tabsLabel")} variant="scrollable" scrollButtons={false} sx={{ mb: 2 }}>
        <Tab value="browse" label={t("apple.files.root")} />
        <Tab value="recents" label={t("apple.files.recents")} />
        <Tab value="trash" label={t("apple.files.trashView")} />
      </Tabs>
      {browse && (
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mb: 2 }}>
          <Button variant="outlined" startIcon={<CreateNewFolderOutlinedIcon />} disabled={!canUpload}
            onClick={() => {
              write.reset();
              setDialog({ kind: "newFolder" });
            }}
          >
            {t("apple.files.newFolder")}
          </Button>
          <Button variant="contained" startIcon={<AddIcon />} disabled={!canUpload} onClick={() => fileInput.current?.click()}>
            {t("apple.files.uploadAction")}
          </Button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            aria-label={t("apple.files.uploadAction")}
            onChange={(e) => {
              uploads.add(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
        </Box>
      )}
      {!canWrite && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 2 }}>
          {t("apple.files.needsSession")}
        </Typography>
      )}
      {browse && (
        <Breadcrumbs aria-label={t("apple.files.pathLabel")} maxItems={narrow ? 3 : 8} itemsBeforeCollapse={narrow ? 0 : 1} itemsAfterCollapse={narrow ? 2 : 3} sx={{ mb: 2 }}>
          {steps.map((step, i) =>
            i === steps.length - 1 ? (
              <Typography key={step.id} variant="body2" aria-current="page" sx={{ overflowWrap: "anywhere" }}>
                {displayName(step.name) || t("apple.files.noName")}
              </Typography>
            ) : (
              <Link key={step.id} component={RouterLink} to={folderPath(step.id)} variant="body2" sx={{ overflowWrap: "anywhere" }}>
                {displayName(step.name) || t("apple.files.noName")}
              </Link>
            ),
          )}
        </Breadcrumbs>
      )}
      {browse && <Storage canWrite={canWrite} />}
      <UploadRows rows={uploads.rows} onDismiss={uploads.dismiss} onCancel={uploads.cancel} />
      {browse && canWrite && folder.data?.stale && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t("apple.files.stale")}
        </Alert>
      )}
      {needsSession ? (
        <Paper>
          <EmptyState title={t("apple.files.needsSessionView")} />
        </Paper>
      ) : active.isPending ? (
        <LoadingState />
      ) : active.isError ? (
        <DataError error={active.error} service="drive" onRetry={() => void active.refetch()} />
      ) : items.length === 0 ? (
        <Paper>
          <EmptyState title={empty} />
        </Paper>
      ) : (
        <Paper onDragOver={(e) => canUpload && e.preventDefault()} onDrop={drop}>
          <List aria-label={t(`apple.files.listLabel.${view}`)} sx={{ p: 0.5 }}>
            {items.map((item) => (
              <Row key={item.id} item={item} view={view} canWrite={canWrite} busy={write.busy.has(item.id)} narrow={narrow} onAction={onAction} />
            ))}
          </List>
        </Paper>
      )}
      {active.data?.truncated && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
          {t("apple.files.truncated", { count: 500 })}
        </Typography>
      )}

      {dialog?.kind === "newFolder" && (
        <NameDialog
          title={t("apple.files.newFolder")}
          label={t("apple.files.name")}
          initial=""
          submitLabel={t("apple.files.create")}
          loading={write.isPending}
          error={write.error}
          onSubmit={(name) => run({ kind: "folder", input: { parent, name } }, name)}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "rename" && dialog.item.etag && (
        <NameDialog
          key={dialog.item.id}
          title={t("apple.files.renameTitle")}
          label={t("apple.files.name")}
          initial={dialog.item.name}
          selectStem={dialog.item.kind === "file"}
          submitLabel={t("apple.files.rename")}
          loading={write.isPending}
          error={write.error}
          onSubmit={(name) => run({ kind: "rename", id: dialog.item.id, input: { etag: dialog.item.etag!, name } }, name)}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "move" && dialog.item.etag && (
        <MoveDialog
          key={dialog.item.id}
          item={dialog.item}
          startAt={parent}
          loading={write.isPending}
          error={write.error}
          onSubmit={(destination) => run({ kind: "move", id: dialog.item.id, input: { etag: dialog.item.etag!, destination } }, dialog.item.name)}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "trash" && dialog.item.etag && (
        <TrashDialog
          item={dialog.item}
          loading={write.isPending}
          error={write.error}
          onConfirm={() => run({ kind: "trash", id: dialog.item.id, input: { etag: dialog.item.etag! } }, dialog.item.name)}
          onClose={closeDialog}
        />
      )}
      <ActionSnackbar notice={notice} onClose={() => setNotice(null)} />
    </MainContainer>
  );
}

/** /files: iCloud Drive through the iCloud bridge. The view and the open folder are in the address, so Back walks the folders. */
export default function FilesPage() {
  const { t } = useTranslation();
  return (
    <AppleGate service="drive" title={t("apple.files.title")}>
      {(notices, canWrite) => <Files notices={notices} canWrite={canWrite} />}
    </AppleGate>
  );
}
