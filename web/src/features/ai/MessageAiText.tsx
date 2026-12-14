import type { Message } from "@philotes/shared";
import { Box, Button, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { useAiSettings, useMessageAi } from "./api";
import { aiErrorMessage } from "./errors";

/**
 * Under an audio or image bubble (`message.kind`): the saved transcription or description, or the button that makes it. The button
 * exists only while the capability is available and the file is ready; otherwise nothing is offered.
 */
export function MessageAiText({ message }: { message: Message }) {
  const { t } = useTranslation();
  const kind = message.kind === "audio" ? "transcribe" : "describe";
  const settings = useAiSettings();
  const run = useMessageAi(kind, message.conversationId, message.id);
  if (message.isDeleted || message.media?.state !== "ready") return null;
  const text = run.data?.text ?? message.media.aiText ?? null;
  const available = settings.data?.capabilities[kind === "transcribe" ? "audio" : "image"].available === true;
  return (
    <Box sx={{ minWidth: 0 }}>
      {text !== null && (
        <Typography variant="body2" dir="auto" aria-label={t(`ai.message.${kind}.label`)} sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {text === "" ? t("ai.message.emptyResult") : text}
        </Typography>
      )}
      {run.isError && (
        <Typography variant="caption" color="error" component="p" role="alert" sx={{ overflowWrap: "anywhere" }}>
          {aiErrorMessage(t, run.error)}
        </Typography>
      )}
      {text === null && available && (
        <Button size="small" loading={run.isPending} onClick={() => run.mutate()}>
          {t(run.isError ? "ai.message.retry" : `ai.message.${kind}.action`)}
        </Button>
      )}
    </Box>
  );
}
