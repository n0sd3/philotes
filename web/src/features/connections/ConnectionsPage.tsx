import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import LinkOffIcon from "@mui/icons-material/LinkOff";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import QrCode2Icon from "@mui/icons-material/QrCode2";
import StopIcon from "@mui/icons-material/Stop";
import type { Connection, ConnectionChannel, ConnectionStatus } from "@philotes/shared";
import { Alert, Box, Button, List, ListItem, ListItemText, MenuItem, Paper, TextField, Typography } from "@mui/material";
import { Link } from "react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { FormDialog } from "../../components/FormDialog";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import { RowActionIconButton } from "../../components/RowActionIconButton";
import BridgeSection from "../apple/BridgeSection";
import IcloudAccountsSection from "../icloud/AccountsSection";
import AccountsSection from "../mail/AccountsSection";
import { ChannelMark, useChannelLabel } from "../conversations/ConversationAvatar";
import { useConnectionAction, useConnections, useCreateConnection, useDeleteConnection } from "./api";
import { LoginDialog } from "./LoginDialog";
import { PairingDialog } from "./PairingDialog";

const STATUS_COLOR: Record<ConnectionStatus, string> = {
  connected: "success.main",
  pairing: "warning.main",
  connecting: "text.secondary",
  disconnected: "text.secondary",
  error: "error.main",
};

const isAvailable = (c: ConnectionChannel) => c.available !== false;

function AddConnectionDialog({ channels, onClose, onCreated }: { channels: ConnectionChannel[]; onClose: () => void; onCreated: (c: Connection) => void }) {
  const { t } = useTranslation();
  const label = useChannelLabel();
  const create = useCreateConnection();
  const [channel, setChannel] = useState(channels.find(isAvailable)?.channel ?? "");
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  return (
    <FormDialog
      open
      title={t("connections.add.title")}
      submitLabel={t("connections.add.submit")}
      loading={create.isPending}
      error={create.isError ? apiErrorMessage(t, create.error, "connections") : undefined}
      onSubmit={() => {
        setTouched(true);
        if (channel && name.trim()) create.mutate({ channel, name: name.trim() }, { onSuccess: onCreated });
      }}
      onClose={onClose}
    >
      <TextField select label={t("connections.add.channel")} value={channel} onChange={(e) => setChannel(e.target.value)} fullWidth>
        {channels.map((c) => (
          <MenuItem key={c.channel} value={c.channel} disabled={!isAvailable(c)} sx={{ whiteSpace: "normal", alignItems: "flex-start", flexDirection: "column" }}>
            {label(c.channel)}
            {!isAvailable(c) && (
              <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                {t([`connections.unavailableReason.${c.unavailableReason ?? "matrix_not_configured"}`, "connections.unavailableReason.matrix_not_configured"])}
              </Typography>
            )}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label={t("connections.add.name")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={touched && !name.trim()}
        helperText={touched && !name.trim() ? t("connections.add.nameRequired") : t("connections.add.nameHelp")}
        slotProps={{ htmlInput: { maxLength: 100 } }}
        fullWidth
        autoFocus
      />
    </FormDialog>
  );
}

export default function ConnectionsPage() {
  const { t } = useTranslation();
  const label = useChannelLabel();
  const connections = useConnections();
  const action = useConnectionAction();
  const remove = useDeleteConnection();
  const [adding, setAdding] = useState(false);
  const [pairing, setPairing] = useState<Connection | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "logout" | "delete"; connection: Connection } | null>(null);
  const channels = connections.data?.channels ?? [];
  const pairingOf = (c: Connection) => channels.find((ch) => ch.channel === c.channel)?.capabilities.pairing ?? [];
  const usesLogin = (c: Connection) => pairingOf(c).includes("login");

  // A channel that pairs (QR, code) and holds no credentials yet must be paired after it starts. A login channel
  // keeps its Matrix token from the first start, so it asks for the login whenever it comes up in "pairing".
  const needsPairing = (c: Connection) => pairingOf(c).some((m) => m !== "login") && !c.hasSecret;
  const start = (c: Connection) =>
    action.mutate(
      { id: c.id, action: "start" },
      { onSuccess: (detail) => detail.status !== "connected" && (needsPairing(c) || (usesLogin(c) && detail.status === "pairing")) && setPairing(c) },
    );

  const closeConfirm = () => {
    setConfirm(null);
    action.reset();
    remove.reset();
  };

  return (
    <MainContainer>
      <PageHeader
        title={t("connections.title")}
        actions={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)} disabled={!channels.some(isAvailable)}>
            {t("connections.add.action")}
          </Button>
        }
      />
      {connections.data && !channels.some((c) => c.channel === "whatsapp" && isAvailable(c)) && (
        <Alert severity="info" sx={{ mb: 2 }} action={<Button component={Link} to="/settings#components" color="inherit" size="small">{t("connections.whatsappMissing.action")}</Button>}>
          {t("connections.whatsappMissing.message")}
        </Alert>
      )}
      {action.isError && confirm === null && (
        <Alert severity="error" onClose={() => action.reset()} sx={{ mb: 2 }}>
          {apiErrorMessage(t, action.error, "connections")}
        </Alert>
      )}
      {connections.isPending ? (
        <LoadingState />
      ) : connections.isError ? (
        <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />
      ) : connections.data.items.length === 0 ? (
        <Paper>
          <EmptyState
            title={t("connections.empty.title")}
            description={t(!channels.some(isAvailable) ? "connections.empty.noChannels" : "connections.empty.description")}
          />
        </Paper>
      ) : (
        <Paper>
          <List aria-label={t("connections.title")}>
            {connections.data.items.map((c) => (
              <ListItem key={c.id} sx={{ flexWrap: "wrap", gap: 1 }}>
                <ChannelMark channel={c.channel} size="1.5rem" />
                <ListItemText
                  sx={{ flex: "1 1 160px", minWidth: 0 }}
                  primary={c.name}
                  secondary={
                    <>
                      <Typography component="span" variant="body2" sx={{ color: STATUS_COLOR[c.status], fontWeight: 600 }}>
                        {t(`connections.status.${c.status}`)}
                      </Typography>
                      {` · ${label(c.channel)}`}
                      {!c.available && ` · ${t("connections.unavailable")}`}
                      {c.statusDetail && (c.status === "error" || c.status === "connecting") && ` · ${t(`connections.statusDetail.${c.statusDetail}`, { defaultValue: c.statusDetail })}`}
                    </>
                  }
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                />
                <Box sx={{ display: "flex", flexShrink: 0 }}>
                  {c.available && c.enabled && c.status === "pairing" && (
                    <RowActionIconButton aria-label={t("connections.actions.pair", { name: c.name })} onClick={() => setPairing(c)}>
                      <QrCode2Icon />
                    </RowActionIconButton>
                  )}
                  {c.available &&
                    (c.enabled ? (
                      <RowActionIconButton aria-label={t("connections.actions.stop", { name: c.name })} onClick={() => action.mutate({ id: c.id, action: "stop" })}>
                        <StopIcon />
                      </RowActionIconButton>
                    ) : needsPairing(c) ? (
                      <RowActionIconButton aria-label={t("connections.actions.pair", { name: c.name })} onClick={() => start(c)}>
                        <QrCode2Icon />
                      </RowActionIconButton>
                    ) : (
                      <RowActionIconButton aria-label={t("connections.actions.start", { name: c.name })} onClick={() => start(c)}>
                        <PlayArrowIcon />
                      </RowActionIconButton>
                    ))}
                  {c.available && (c.hasSecret || c.status === "connected") && (
                    <RowActionIconButton aria-label={t("connections.actions.logout", { name: c.name })} onClick={() => setConfirm({ kind: "logout", connection: c })}>
                      <LinkOffIcon />
                    </RowActionIconButton>
                  )}
                  <RowActionIconButton aria-label={t("connections.actions.delete", { name: c.name })} onClick={() => setConfirm({ kind: "delete", connection: c })}>
                    <DeleteOutlinedIcon />
                  </RowActionIconButton>
                </Box>
              </ListItem>
            ))}
          </List>
        </Paper>
      )}

      <AccountsSection />
      <IcloudAccountsSection />
      <BridgeSection />

      {adding && (
        <AddConnectionDialog
          channels={channels}
          onClose={() => setAdding(false)}
          onCreated={(c) => {
            setAdding(false);
            start(c);
          }}
        />
      )}
      {pairing &&
        (usesLogin(pairing) ? (
          <LoginDialog connectionId={pairing.id} channel={pairing.channel} onClose={() => setPairing(null)} />
        ) : (
          <PairingDialog connectionId={pairing.id} pairing={pairingOf(pairing)} onClose={() => setPairing(null)} />
        ))}
      <ConfirmDialog
        open={confirm !== null}
        title={t(confirm?.kind === "delete" ? "connections.delete.title" : "connections.logout.title", { name: confirm?.connection.name ?? "" })}
        message={t(confirm?.kind === "delete" ? "connections.delete.message" : "connections.logout.message")}
        confirmLabel={t(confirm?.kind === "delete" ? "common.delete" : "connections.logout.confirm")}
        destructive
        loading={action.isPending || remove.isPending}
        error={(confirm?.kind === "delete" ? remove : action).isError ? apiErrorMessage(t, (confirm?.kind === "delete" ? remove : action).error, "connections") : undefined}
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.kind === "delete") remove.mutate(confirm.connection.id, { onSuccess: closeConfirm });
          else action.mutate({ id: confirm.connection.id, action: "logout" }, { onSuccess: closeConfirm });
        }}
        onClose={closeConfirm}
      />
    </MainContainer>
  );
}
