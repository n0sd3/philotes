import { Button, Chip, List, ListItem, ListItemText } from "@mui/material";
import { useTranslation } from "react-i18next";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { useAccountTimeZone } from "../../app/auth";
import { useRevokeSession, useSessions } from "./api";

export function SessionsList() {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const sessions = useSessions();
  const revoke = useRevokeSession();
  if (sessions.isPending) return <LoadingState />;
  if (sessions.isError) return <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />;
  if (sessions.data.items.length === 0) return <EmptyState title={t("settings.sessions.empty")} />;
  const format = (iso: string) => new Date(iso).toLocaleString(i18n.language, { timeZone });
  return (
    <List disablePadding>
      {sessions.data.items.map((session) => (
        <ListItem
          key={session.id}
          divider
          disableGutters
          sx={{ flexWrap: "wrap", gap: 1 }}
        >
          <ListItemText
            primary={session.userAgent ?? t("settings.sessions.unknownDevice")}
            secondary={t("settings.sessions.lastSeen", { date: format(session.lastSeenAt) })}
            slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
            sx={{ flex: "1 1 240px", minWidth: 0 }}
          />
          {session.current ? (
            <Chip label={t("settings.sessions.current")} size="small" />
          ) : (
            <Button
              size="small"
              color="error"
              loading={revoke.isPending && revoke.variables === session.id}
              onClick={() => revoke.mutate(session.id)}
            >
              {t("settings.sessions.revoke")}
            </Button>
          )}
        </ListItem>
      ))}
    </List>
  );
}
