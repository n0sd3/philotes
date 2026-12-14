import { Alert, Box, Button, Typography } from "@mui/material";
import type { AppleService, AppleState } from "@philotes/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { Title } from "../../components/Title";
import { ApiError } from "../../api/client";
import { appleKeys, useAppleStatus } from "./api";
import { gateOf, SESSION_ERRORS } from "./helpers";
import { useAppleLiveRefresh } from "./useAppleLiveRefresh";

const CONNECTIONS = "/connections#apple";

const ConnectionsLink = () => {
  const { t } = useTranslation();
  return (
    <Button component={Link} to={CONNECTIONS} variant="outlined">
      {t("apple.gate.open")}
    </Button>
  );
};

/** First copy still running: the page fills in by itself (the heartbeat keeps asking the bridge). */
export function FirstSyncState({ service }: { service: AppleService }) {
  const { t } = useTranslation();
  return (
    <Box aria-live="polite">
      <EmptyState title={t("apple.gate.firstSync", { service: t(`apple.services.${service}`) })} description={t("apple.gate.firstSyncHint")} />
    </Box>
  );
}

/** What a failed data call shows: the first copy not ready is a state, not an error; a session problem asks the status again. */
export function DataError({ error, service, onRetry }: { error: unknown; service: AppleService; onRetry: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const code = error instanceof ApiError ? error.code : null;
  useEffect(() => {
    if (code && SESSION_ERRORS.includes(code)) void queryClient.invalidateQueries({ queryKey: appleKeys.status });
  }, [code, queryClient]);
  if (code === "APPLE_NOT_SYNCED") return <FirstSyncState service={service} />;
  return <ErrorState error={error} message={apiErrorMessage(t, error, "apple")} onRetry={onRetry} />;
}

type Props = {
  service: AppleService;
  /** A whole page (Notes): the blocking states get the page container and its hidden title. */
  title?: string;
  /** `canWrite`: the session is alive, so a write that must reach Apple during the request (notes) can succeed. */
  children: ReactNode | ((notices: ReactNode, canWrite: boolean) => ReactNode);
};

/**
 * What every Apple data page shows above its content: the bridge's state, from the status. The data is asked for only
 * when the bridge can give it (`children` renders then); the notices (stale session, pending and refused changes) go
 * to where the page wants them.
 */
export function AppleGate({ service, title, children }: Props) {
  const { t } = useTranslation();
  const status = useAppleStatus();
  const alive = status.data?.state === "alive";
  useAppleLiveRefresh(service, alive);

  const block = (content: ReactNode) =>
    title ? (
      <MainContainer>
        <Title>{title}</Title>
        {content}
      </MainContainer>
    ) : (
      content
    );

  if (status.isPending) return block(<LoadingState />);
  if (status.isError) return block(<ErrorState error={status.error} message={apiErrorMessage(t, status.error, "apple")} onRetry={() => void status.refetch()} />);

  const data = status.data;
  const gate = gateOf(data, service);
  if (gate.kind === "not_linked")
    return block(
      <EmptyState
        title={t("apple.gate.notLinked")}
        action={
          <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 1 }}>
            <Button component={Link} to="/settings#components" variant="contained">
              {t("apple.link.install")}
            </Button>
            <ConnectionsLink />
          </Box>
        }
      />,
    );
  if (gate.kind === "blocked") return block(<EmptyState title={t(`apple.state.${gate.state}`, { url: data.link?.url ?? "" })} action={<ConnectionsLink />} />);
  if (gate.kind === "not_offered") return block(<EmptyState title={t("apple.gate.notOffered", { service: t(`apple.services.${service}`) })} />);
  if (gate.kind === "first_sync") return block(<FirstSyncState service={service} />);

  const sync = data.sync[service];
  const notices = (
    <>
      {gate.warn && (
        <Alert severity="warning" sx={{ mb: 2 }} action={<ConnectionsLink />}>
          {t(`apple.gate.stale.${gate.warn satisfies AppleState}`)}
          {service === "reminders" && ` ${t("apple.gate.changesWait")}`}
        </Alert>
      )}
      {data.advancedProtection && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t("apple.state.advancedProtection")}
        </Alert>
      )}
      {sync && sync.refused > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t("apple.gate.refused", { count: sync.refused })}
        </Alert>
      )}
      {sync && sync.pending > 0 && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 2 }}>
          {t("apple.gate.pending", { count: sync.pending })}
        </Typography>
      )}
    </>
  );
  return typeof children === "function" ? children(notices, alive) : <>{notices}{children}</>;
}
