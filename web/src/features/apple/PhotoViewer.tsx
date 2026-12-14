import ArrowBackIosNewIcon from "@mui/icons-material/ArrowBackIosNew";
import ArrowForwardIosIcon from "@mui/icons-material/ArrowForwardIos";
import BrokenImageOutlinedIcon from "@mui/icons-material/BrokenImageOutlined";
import CloseIcon from "@mui/icons-material/Close";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import { Box, Button, Dialog, Typography } from "@mui/material";
import type { ApplePhoto } from "@philotes/shared";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccountTimeZone } from "../../app/auth";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import { formatInstant } from "../dates/format";
import { durationText, photoFullUrl, photoOriginalUrl, photoThumbUrl } from "./photoHelpers";

const SWIPE_PX = 50;

type Props = {
  photo: ApplePhoto;
  /** 1-based place among the photos of the view, and how many the view has (null while unknown). */
  position: number;
  total: number | null;
  canWrite: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
};

/**
 * A full-screen dialog (the one place a `Dialog` is used raw: it shows a picture, not a form). The picture is a plain
 * `<img>` of the byte routes; a video is never played, only its still and a download.
 */
export function PhotoViewer({ photo, position, total, canWrite, hasPrevious, hasNext, onPrevious, onNext, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const video = photo.kind === "video";
  // What is tried, in order: the full image (only in a live session, never for a video), the `m` thumbnail, the small one the grid
  // already has. `failed` counts the sources that did not load for this photo; Next and Previous keep the dialog and only reset it.
  const [fail, setFail] = useState({ id: photo.id, count: 0 });
  const failed = fail.id === photo.id ? fail.count : 0;
  const sources = [...(canWrite && !video ? [photoFullUrl(photo.id)] : []), photoThumbUrl(photo.id, "m"), photoThumbUrl(photo.id, "s")];
  const src = sources[failed];
  const fullFailed = canWrite && !video && failed > 0;
  const touch = useRef<number | null>(null);
  const date = photo.takenAt ? formatInstant(photo.takenAt, i18n.language, timeZone, { dateStyle: "long", timeStyle: "short" }) : null;
  const alt = date ?? t(video ? "apple.photos.video" : "apple.photos.photo");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && hasPrevious) onPrevious();
      else if (e.key === "ArrowRight" && hasNext) onNext();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hasPrevious, hasNext, onPrevious, onNext]);

  return (
    <Dialog open fullScreen onClose={onClose} aria-label={alt}>
      <Box sx={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, bgcolor: "background.default" }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, py: 1, pt: "max(8px, env(safe-area-inset-top))" }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle2" component="h2" sx={{ overflowWrap: "anywhere" }}>
              {alt}
            </Typography>
            <Typography variant="caption" color="text.secondary" aria-live="polite">
              {total !== null ? t("apple.photos.position", { position, total }) : String(position)}
              {video && photo.durationMs !== null && ` · ${durationText(photo.durationMs)}`}
            </Typography>
          </Box>
          <RowActionIconButton aria-label={t("common.close")} onClick={onClose} autoFocus>
            <CloseIcon />
          </RowActionIconButton>
        </Box>
        <Box
          sx={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", justifyContent: "center", px: 2 }}
          onTouchStart={(e) => {
            touch.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            const start = touch.current;
            const end = e.changedTouches[0]?.clientX;
            touch.current = null;
            if (start === null || end === undefined) return;
            if (end - start > SWIPE_PX && hasPrevious) onPrevious();
            else if (start - end > SWIPE_PX && hasNext) onNext();
          }}
        >
          {src === undefined ? (
            <Box role="img" aria-label={alt} sx={{ display: "flex", color: "text.secondary" }}>
              <BrokenImageOutlinedIcon sx={{ fontSize: "64px" }} />
            </Box>
          ) : (
            <Box
              key={src}
              component="img"
              src={src}
              alt={alt}
              onError={() => setFail({ id: photo.id, count: failed + 1 })}
              sx={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
            />
          )}
        </Box>
        <Box sx={{ px: 2, pb: "max(16px, env(safe-area-inset-bottom))", pt: 1, display: "flex", flexDirection: "column", gap: 1 }}>
          {(video || fullFailed) && canWrite && (
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
              {t(video ? "apple.photos.videoHint" : "apple.photos.noFull")}
            </Typography>
          )}
          {!canWrite && (
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
              {t("apple.photos.needsSession")}
            </Typography>
          )}
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
            <RowActionIconButton aria-label={t("apple.photos.previous")} disabled={!hasPrevious} onClick={onPrevious}>
              <ArrowBackIosNewIcon />
            </RowActionIconButton>
            <Button
              variant="outlined"
              startIcon={<DownloadOutlinedIcon />}
              disabled={!canWrite}
              {...(canWrite && { component: "a", href: photoOriginalUrl(photo.id), download: true })}
            >
              {t(video ? "apple.photos.downloadVideo" : "apple.photos.download")}
            </Button>
            <RowActionIconButton aria-label={t("apple.photos.next")} disabled={!hasNext} onClick={onNext}>
              <ArrowForwardIosIcon />
            </RowActionIconButton>
          </Box>
        </Box>
      </Box>
    </Dialog>
  );
}
