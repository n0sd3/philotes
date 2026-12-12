import { Box } from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import tokens from "../../theme/tokens.json";
import { buildFrameDocument, fitFrame, measureDocument } from "./frameDocument";

/** Without scripts, forms or same-origin: the document inside cannot reach the app, and links open in a new tab. */
export const FRAME_SANDBOX = "allow-popups allow-popups-to-escape-sandbox";
// Used while the content could not be measured: the frame scrolls by itself.
const FALLBACK_HEIGHT = 480;

/** The sanitised HTML of a message, on white paper, fitted to the pane (taller to its height, scaled down when wider). */
export function MessageFrame({ html, loadImages }: { html: string; loadImages: boolean }) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const srcdoc = useMemo(() => buildFrameDocument(html, loadImages), [html, loadImages]);
  const [paneWidth, setPaneWidth] = useState(0);
  const [content, setContent] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const read = () => setPaneWidth(Math.floor(node.clientWidth));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (paneWidth <= 0 || !host.current) return;
    let current = true;
    void measureDocument(srcdoc, paneWidth, host.current).then((size) => current && setContent(size));
    return () => {
      current = false;
    };
  }, [srcdoc, paneWidth]);

  const fit = content ? fitFrame(paneWidth, content.width, content.height) : null;
  return (
    // overflow is hidden here on purpose: a scaled frame keeps its unscaled box, and what lies outside the pane is empty paper.
    <Box ref={host} sx={{ width: "100%", maxWidth: "100%", minWidth: 0, overflow: "hidden", borderRadius: `${tokens.radius.md}px`, bgcolor: "common.white" }}>
      <Box sx={{ height: fit ? `${Math.ceil(fit.height * fit.scale)}px` : `${FALLBACK_HEIGHT}px`, maxWidth: "100%" }}>
        <iframe
          title={t("mail.reader.bodyFrame")}
          sandbox={FRAME_SANDBOX}
          referrerPolicy="no-referrer"
          srcDoc={srcdoc}
          style={{
            display: "block",
            border: "0",
            width: fit ? `${fit.width}px` : "100%",
            height: fit ? `${fit.height}px` : `${FALLBACK_HEIGHT}px`,
            transform: fit && fit.scale < 1 ? `scale(${fit.scale})` : undefined,
            transformOrigin: "0 0",
          }}
        />
      </Box>
    </Box>
  );
}
