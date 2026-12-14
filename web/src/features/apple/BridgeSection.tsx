import { Alert, Box, Button, Paper, Stack, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { useAppleStatus, useRemoveAppleBridge } from "./api";
import { LinkDialog } from "./LinkDialog";
import { SignInPanel } from "./SignInPanel";

const SESSION_STATES = ["signed_out", "awaiting_code", "alive", "away", "needs_code", "needs_sign_in"];

/** Apple Reminders and Notes through the iCloud bridge: the link, then the Apple sign-in, on the Connections page. */
export default function BridgeSection() {
  const { t } = useTranslation();
  const { hash } = useLocation();
  const section = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const status = useAppleStatus(busy);
  const remove = useRemoveAppleBridge();
  const [dialog, setDialog] = useState(false);
  const [removing, setRemoving] = useState(false);
  const data = status.data;

  // Arrived from a data page ("/connections#apple"): bring the section into view once it exists.
  useEffect(() => {
    if (hash === "#apple" && data) section.current?.scrollIntoView?.();
  }, [hash, data]);

  const closeRemove = () => {
    setRemoving(false);
    remove.reset();
  };
  const state = data?.state;
  const linked = data !== undefined && state !== "not_linked";

  return (
    <Box component="section" id="apple" ref={section} aria-labelledby="apple-title" sx={{ mt: 4 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 2 }}>
        <Typography id="apple-title" variant="h6" component="h2" sx={{ flex: "1 1 200px", minWidth: 0 }}>
          {t("apple.section.title")}
        </Typography>
      </Box>
      {status.isPending ? (
        <LoadingState />
      ) : status.isError ? (
        <ErrorState error={status.error} message={apiErrorMessage(t, status.error, "apple")} onRetry={() => void status.refetch()} />
      ) : !linked ? (
        <Paper>
          <EmptyState
            title={t("apple.section.empty")}
            action={
              <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 1 }}>
                <Button component={Link} to="/settings#components" variant="contained">
                  {t("apple.link.install")}
                </Button>
                <Button variant="outlined" onClick={() => setDialog(true)}>
                  {t("apple.link.add")}
                </Button>
              </Box>
            }
          />
        </Paper>
      ) : (
        <Paper sx={{ p: 2 }}>
          <Stack spacing={2}>
            <Box>
              <Typography variant="body1" sx={{ overflowWrap: "anywhere" }}>
                {data.link?.url}
              </Typography>
              <Typography variant="body2" color="text.secondary" role="status" sx={{ overflowWrap: "anywhere" }}>
                {t(`apple.state.${state === "alive" && !data.accountName ? "aliveNoName" : state!}`, { url: data.link?.url ?? "", name: data.accountName ?? "" })}
              </Typography>
            </Box>
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              {(state === "unreachable" || state === "away") && (
                <Button variant="outlined" loading={status.isFetching} onClick={() => void status.refetch()}>
                  {t("common.retry")}
                </Button>
              )}
              <Button variant="outlined" onClick={() => setDialog(true)}>
                {t("apple.link.edit")}
              </Button>
              <Button variant="outlined" onClick={() => setRemoving(true)}>
                {t("apple.link.remove")}
              </Button>
            </Box>
            {state === "link_unreadable" && <Alert severity="warning">{t("apple.link.unreadableHint")}</Alert>}
            {state && SESSION_STATES.includes(state) && <SignInPanel status={data} onBusy={setBusy} onRefetch={() => void status.refetch()} />}
          </Stack>
        </Paper>
      )}

      {dialog && <LinkDialog url={data?.link?.url ?? null} onClose={() => setDialog(false)} />}
      <ConfirmDialog
        open={removing}
        title={t("apple.link.removeTitle")}
        message={t("apple.link.removeMessage")}
        confirmLabel={t("apple.link.remove")}
        destructive
        loading={remove.isPending}
        error={remove.isError ? apiErrorMessage(t, remove.error, "apple") : undefined}
        onConfirm={() => remove.mutate(undefined, { onSuccess: closeRemove })}
        onClose={closeRemove}
      />
    </Box>
  );
}
