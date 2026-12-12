import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import type { ConnectionCapabilities, ConnectionDetail } from "@philotes/shared";
import { Alert, Box, Button, CircularProgress, Stack, Tab, Tabs, TextField, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { BaseModal } from "../../components/BaseModal";
import tokens from "../../theme/tokens.json";
import { connectionKeys, useConnectionAction, useRequestPairingCode } from "./api";

// The event stream refreshes the status; this slower poll only covers a stream that is down while pairing.
const POLL_MS = 5000;

/** Pairing a connection: its QR code or a code for a phone number, with the live status until it connects. */
export function PairingDialog({ connectionId, pairing, onClose }: { connectionId: string; pairing: ConnectionCapabilities["pairing"]; onClose: () => void }) {
  const { t } = useTranslation();
  const detail = useQuery({
    queryKey: connectionKeys.detail(connectionId),
    queryFn: () => api.get<ConnectionDetail>(`/connections/${connectionId}`),
    refetchInterval: (query) => (query.state.data?.status === "connected" ? false : POLL_MS),
  });
  const methods = pairing.filter((m): m is "qr" | "code" => m === "qr" || m === "code");
  const [method, setMethod] = useState<"qr" | "code">(methods[0] ?? "qr");
  const [phone, setPhone] = useState("");
  const code = useRequestPairingCode();
  const restart = useConnectionAction();
  const connection = detail.data;

  let body;
  if (detail.isPending) body = <CircularProgress aria-label={t("common.loading")} />;
  else if (detail.isError) body = <Alert severity="error">{apiErrorMessage(t, detail.error, "connections")}</Alert>;
  else if (connection!.status === "connected") {
    body = (
      <Stack spacing={1} sx={{ alignItems: "center", textAlign: "center" }} role="status">
        <CheckCircleOutlineIcon color="success" sx={{ fontSize: "3rem" }} />
        <Typography variant="subtitle1">{t("connections.pairing.connected")}</Typography>
      </Stack>
    );
  } else if (connection!.status === "error" || connection!.status === "disconnected") {
    body = (
      <Stack spacing={2}>
        <Alert severity={connection!.status === "error" ? "error" : "info"}>
          {connection!.statusDetail ?? t(`connections.status.${connection!.status}`)}
        </Alert>
        <Button variant="outlined" loading={restart.isPending} onClick={() => restart.mutate({ id: connectionId, action: "start" })}>
          {t("connections.pairing.restart")}
        </Button>
      </Stack>
    );
  } else {
    body = (
      <Stack spacing={2}>
        {methods.length > 1 && (
          <Tabs value={method} onChange={(_, value: "qr" | "code") => setMethod(value)} variant="fullWidth">
            <Tab value="qr" label={t("connections.pairing.byQr")} />
            <Tab value="code" label={t("connections.pairing.byCode")} />
          </Tabs>
        )}
        {method === "qr" ? (
          connection!.qr ? (
            <Stack spacing={1} sx={{ alignItems: "center" }}>
              {/* Scanners need dark modules on a light ground: the code keeps its white background in dark mode. */}
              <Box sx={{ p: 2, bgcolor: "common.white", borderRadius: `${tokens.radius.md}px`, lineHeight: 0, maxWidth: "100%" }}>
                <QRCodeSVG value={connection!.qr} size={232} title={t("connections.pairing.qrTitle")} style={{ maxWidth: "100%", height: "auto" }} />
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
                {t("connections.pairing.qrHelp")}
              </Typography>
            </Stack>
          ) : (
            <Stack spacing={1} sx={{ alignItems: "center" }} role="status">
              <CircularProgress aria-hidden />
              <Typography variant="body2" color="text.secondary">
                {t("connections.pairing.waitingQr")}
              </Typography>
            </Stack>
          )
        ) : (
          <Stack spacing={2}>
            <TextField
              label={t("connections.pairing.phone")}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              helperText={t("connections.pairing.phoneHelp")}
              slotProps={{ htmlInput: { inputMode: "tel" } }}
              fullWidth
            />
            <Button
              variant="contained"
              loading={code.isPending}
              disabled={phone.trim().length < 8}
              onClick={() => code.mutate({ id: connectionId, phone: phone.trim() })}
            >
              {t("connections.pairing.getCode")}
            </Button>
            {code.isError && <Alert severity="error">{apiErrorMessage(t, code.error, "connections")}</Alert>}
            {code.data && (
              <Box sx={{ textAlign: "center" }}>
                <Typography variant="h2" component="p" sx={{ letterSpacing: "0.2em", overflowWrap: "anywhere" }} aria-label={t("connections.pairing.code")}>
                  {code.data.code}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {t("connections.pairing.codeHelp")}
                </Typography>
              </Box>
            )}
          </Stack>
        )}
        <Typography variant="caption" color="text.secondary" role="status">
          {t(`connections.status.${connection!.status}`)}
        </Typography>
      </Stack>
    );
  }

  return (
    <BaseModal open title={t("connections.pairing.title", { name: connection?.name ?? "" })} onClose={onClose} maxWidth="xs">
      <Box sx={{ display: "flex", justifyContent: "center", py: 1 }}>{body}</Box>
    </BaseModal>
  );
}
