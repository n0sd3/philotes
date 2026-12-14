import type { SystemInfo } from "@philotes/shared";
import { Box, Button, Dialog, DialogContent, Typography } from "@mui/material";
import { onlineManager, useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";

/** Covers the whole page once Philotes has stopped. No query or mutation goes out afterwards (the app is offline for TanStack Query). */
function StoppedScreen() {
  const { t } = useTranslation();
  return (
    <Dialog open fullScreen aria-labelledby="stopped-title">
      <DialogContent sx={{ display: "grid", placeItems: "center", textAlign: "center" }}>
        <Box>
          <Typography id="stopped-title" variant="h2" component="h1" sx={{ overflowWrap: "anywhere" }}>
            {t("system.stopped.title")}
          </Typography>
          <Typography variant="body1" color="text.secondary" sx={{ mt: 2, overflowWrap: "anywhere" }}>
            {t("system.stopped.message")}
          </Typography>
        </Box>
      </DialogContent>
    </Dialog>
  );
}

/** Settings → Sistema: how this installation runs, and (portable folder only) the way to stop it. */
export default function SystemSection() {
  const { t } = useTranslation();
  const info = useQuery({ queryKey: ["system", "info"], queryFn: () => api.get<SystemInfo>("/system/info") });
  const [asking, setAsking] = useState(false);
  const [stopped, setStopped] = useState(false);
  const halt = () => {
    onlineManager.setOnline(false);
    setStopped(true);
  };
  const stop = useMutation({
    mutationFn: () => api.post("/system/shutdown"),
    onSuccess: halt,
    // The server may close the connection while answering: a dropped connection after the click is the stop itself.
    onError: (error) => error instanceof ApiError && error.status === 0 && halt(),
  });

  if (stopped) return <StoppedScreen />;
  if (info.isPending) return <LoadingState />;
  if (info.isError) return <ErrorState error={info.error} onRetry={() => void info.refetch()} />;
  const { mode, version, dataDir, canShutdown } = info.data;
  const rows: [string, string][] = [
    [t("system.mode"), t(`system.modes.${mode}`)],
    [t("system.version"), version],
    ...(dataDir ? ([[t("system.dataDir"), dataDir]] as [string, string][]) : []),
  ];
  return (
    <>
      <Box component="dl" sx={{ m: 0, display: "grid", gap: 1 }}>
        {rows.map(([label, value]) => (
          <Box key={label}>
            <Typography variant="caption" color="text.secondary" component="dt">
              {label}
            </Typography>
            <Typography variant="body1" component="dd" sx={{ m: 0, overflowWrap: "anywhere" }}>
              {value}
            </Typography>
          </Box>
        ))}
      </Box>
      {canShutdown && (
        <Button variant="outlined" sx={{ mt: 2 }} onClick={() => setAsking(true)}>
          {t("system.shutdown.action")}
        </Button>
      )}
      <ConfirmDialog
        open={asking && !stopped}
        title={t("system.shutdown.title")}
        message={t("system.shutdown.message")}
        confirmLabel={t("system.shutdown.confirm")}
        destructive
        loading={stop.isPending}
        error={stop.isError ? apiErrorMessage(t, stop.error, "system") : undefined}
        onConfirm={() => stop.mutate()}
        onClose={() => {
          setAsking(false);
          stop.reset();
        }}
      />
    </>
  );
}
