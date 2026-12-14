import FavoriteIcon from "@mui/icons-material/Favorite";
import ImageNotSupportedOutlinedIcon from "@mui/icons-material/ImageNotSupportedOutlined";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import { Box, Button, MenuItem, Skeleton, TextField, Typography } from "@mui/material";
import { applePhotoAlbumIdSchema, applePhotoIdSchema, applePhotoViewSchema, type ApplePhoto } from "@philotes/shared";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { useAccountTimeZone } from "../../app/auth";
import { EmptyState } from "../../components/EmptyState";
import { MainContainer } from "../../components/MainContainer";
import { Title } from "../../components/Title";
import { formatInstant } from "../dates/format";
import { AppleGate, DataError } from "./AppleGate";
import { useApplePhotoCounts, useApplePhotos } from "./api";
import { displayName } from "./displayName";
import { PhotoViewer } from "./PhotoViewer";
import { durationText, groupByMonth, photoThumbUrl, scopeCount, type PhotoScope } from "./photoHelpers";

const GRID = { xs: "repeat(3, 1fr)", sm: "repeat(4, 1fr)", md: "repeat(5, 1fr)", lg: "repeat(auto-fill, minmax(180px, 1fr))" };

/** One square tile. A thumbnail that fails (a HEIC the browser cannot draw, a photo Apple has no thumbnail for) becomes a neutral tile, never a broken image. */
function Tile({ photo, alt, onOpen }: { photo: ApplePhoto; alt: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  return (
    <Box
      component="button"
      type="button"
      onClick={onOpen}
      aria-label={[alt, photo.kind === "video" && photo.takenAt && t("apple.photos.video"), photo.favorite && t("apple.photos.favorite")].filter(Boolean).join(", ")}
      sx={{ position: "relative", aspectRatio: "1", p: 0, border: "none", cursor: "pointer", overflow: "hidden", borderRadius: "6px", bgcolor: "action.hover", color: "text.secondary", display: "block", width: "100%" }}
    >
      {failed ? (
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
          <ImageNotSupportedOutlinedIcon aria-hidden />
        </Box>
      ) : (
        <Box component="img" src={photoThumbUrl(photo.id, "s")} alt="" loading="lazy" onError={() => setFailed(true)} sx={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      )}
      {photo.kind === "video" && (
        <Box sx={{ position: "absolute", right: "4px", bottom: "4px", display: "flex", alignItems: "center", px: "4px", borderRadius: "4px", bgcolor: "background.paper", color: "text.primary" }}>
          <PlayArrowIcon fontSize="small" titleAccess={t("apple.photos.video")} />
          {photo.durationMs !== null && <Typography variant="caption">{durationText(photo.durationMs)}</Typography>}
        </Box>
      )}
      {photo.favorite && (
        <Box sx={{ position: "absolute", left: "4px", bottom: "4px", display: "flex", color: "error.main" }}>
          <FavoriteIcon fontSize="small" titleAccess={t("apple.photos.favorite")} />
        </Box>
      )}
    </Box>
  );
}

function Photos({ notices, canWrite }: { notices: ReactNode; canWrite: boolean }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const [search, setSearch] = useSearchParams();
  // A hand-edited address never reaches the server as a bad request: an unusable view is the library.
  const album = applePhotoAlbumIdSchema.safeParse(search.get("album")).data;
  const view = applePhotoViewSchema.safeParse(search.get("view")).data ?? "all";
  const photoId = applePhotoIdSchema.safeParse(search.get("photo")).data;
  const scope: PhotoScope = album ? { album } : { view };
  const counts = useApplePhotoCounts();
  const photos = useApplePhotos(scope);
  const items = useMemo(() => photos.data?.pages.flatMap((p) => p.items) ?? [], [photos.data]);
  const total = scopeCount(counts.data, scope);
  const index = photoId ? items.findIndex((p) => p.id === photoId) : -1;
  const { fetchNextPage, hasNextPage, isFetchingNextPage, isError } = photos;

  // The viewer opens on any loaded page: a photo from a link is looked for page by page until it is found or the pages end.
  useEffect(() => {
    // A failed page stops the walk: asking again at once would only repeat the failure until the owner presses Retry.
    if (photoId && index < 0 && hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [photoId, index, hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  // The photo is not in the view (or no longer exists): close the viewer instead of waiting for it.
  useEffect(() => {
    if (photoId && index < 0 && photos.isSuccess && !hasNextPage && !isFetchingNextPage) setPhoto(null, true);
    // `setPhoto` only writes the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoId, index, photos.isSuccess, hasNextPage, isFetchingNextPage]);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasNextPage || isError || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && !isFetchingNextPage && void fetchNextPage(), { rootMargin: "400px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage, items.length]);

  const choose = (value: string) =>
    setSearch(() => {
      const next = new URLSearchParams();
      if (value.startsWith("album:")) next.set("album", value.slice(6));
      else if (value !== "view:all") next.set("view", value.slice(5));
      return next;
    });
  const setPhoto = (id: string | null, replace: boolean) =>
    setSearch(
      (old) => {
        const next = new URLSearchParams(old);
        if (id) next.set("photo", id);
        else next.delete("photo");
        return next;
      },
      { replace },
    );
  const selected = album ? `album:${album}` : `view:${view}`;
  const known = album ? counts.data?.albums.some((a) => a.id === album) : true;
  const groups = useMemo(() => (album ? [{ key: "album", label: null, items }] : groupByMonth(items, i18n.language, timeZone)), [album, items, i18n.language, timeZone]);
  const altOf = (p: ApplePhoto) => (p.takenAt ? formatInstant(p.takenAt, i18n.language, timeZone, { dateStyle: "long" }) : t(p.kind === "video" ? "apple.photos.video" : "apple.photos.photo"));
  const emptyKey = album ? "emptyAlbum" : `empty.${view}`;
  const current = index >= 0 ? items[index] : undefined;
  const step = async (delta: 1 | -1) => {
    if (index < 0) return;
    const target = items[index + delta];
    if (target) return setPhoto(target.id, true);
    if (delta === 1 && hasNextPage) {
      const more = await fetchNextPage();
      const flat = more.data?.pages.flatMap((p) => p.items) ?? [];
      const next = flat[index + 1];
      if (next) setPhoto(next.id, true);
    }
  };

  return (
    <MainContainer>
      <Title>{t("apple.photos.title")}</Title>
      {notices}
      {!canWrite && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 2 }}>
          {t("apple.photos.needsSession")}
        </Typography>
      )}
      <Box sx={{ mb: 2 }}>
        <TextField select fullWidth label={t("apple.photos.show")} value={known ? selected : "view:all"} onChange={(e) => choose(e.target.value)}>
          {(["all", "favorites", "videos", "screenshots"] as const).map((v) => (
            <MenuItem key={v} value={`view:${v}`}>
              {t(`apple.photos.view.${v}`)}
              {counts.data ? ` (${counts.data[v]})` : ""}
            </MenuItem>
          ))}
          {counts.data?.albums.map((a) => (
            <MenuItem key={a.id} value={`album:${a.id}`} sx={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>
              {displayName(a.name)} ({a.count})
            </MenuItem>
          ))}
        </TextField>
      </Box>
      {photos.isPending ? (
        <Box aria-busy sx={{ display: "grid", gridTemplateColumns: GRID, gap: 0.5 }}>
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} variant="rectangular" sx={{ aspectRatio: "1", height: "auto" }} />
          ))}
        </Box>
      ) : isError && items.length === 0 ? (
        <DataError error={photos.error} service="photos" onRetry={() => void photos.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={t(`apple.photos.${emptyKey}`)} />
      ) : (
        groups.map((group) => (
          <Box key={group.key} component="section" sx={{ mb: 2 }}>
            {group.label !== null || !album ? (
              <Typography variant="subtitle2" component="h2" sx={{ mb: 1 }}>
                {group.label ?? t("apple.photos.unknownDate")}
              </Typography>
            ) : null}
            <Box sx={{ display: "grid", gridTemplateColumns: GRID, gap: 0.5 }}>
              {group.items.map((p) => (
                <Tile key={p.id} photo={p} alt={altOf(p)} onOpen={() => setPhoto(p.id, false)} />
              ))}
            </Box>
          </Box>
        ))
      )}
      {hasNextPage && (
        <Box ref={sentinel} sx={{ mt: 2, textAlign: "center" }}>
          <Button variant="outlined" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {t("apple.loadMore")}
          </Button>
        </Box>
      )}
      {isError && items.length > 0 && <DataError error={photos.error} service="photos" onRetry={() => void (photos.isFetchNextPageError ? fetchNextPage() : photos.refetch())} />}
      {current && (
        <PhotoViewer
          photo={current}
          position={index + 1}
          total={total}
          canWrite={canWrite}
          hasPrevious={index > 0}
          hasNext={index + 1 < items.length || hasNextPage}
          onPrevious={() => void step(-1)}
          onNext={() => void step(1)}
          onClose={() => setPhoto(null, true)}
        />
      )}
    </MainContainer>
  );
}

/** /photos: iCloud Photos, read only, through the iCloud bridge. The open photo is in the address (`?photo=`), so Back closes the viewer. */
export default function PhotosPage() {
  const { t } = useTranslation();
  return (
    <AppleGate service="photos" title={t("apple.photos.title")}>
      {(notices, canWrite) => <Photos notices={notices} canWrite={canWrite} />}
    </AppleGate>
  );
}
