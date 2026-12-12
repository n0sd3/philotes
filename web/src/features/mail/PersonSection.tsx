import CallMadeIcon from "@mui/icons-material/CallMade";
import CallReceivedIcon from "@mui/icons-material/CallReceived";
import { Box, List, ListItemButton, ListItemIcon, ListItemText, Paper, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";
import { useAccountTimeZone } from "../../app/auth";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { listTime } from "../conversations/format";
import { displayAddress } from "./address";
import { useMailAccounts, usePersonMail } from "./api";
import { mailErrorMessage } from "./errors";
import { mailPath } from "./paths";

/**
 * The recent e-mail exchanged with a person, searched live by their addresses. It shows only for a person who has an
 * e-mail address while at least one account exists; otherwise the Person page has nothing to say about e-mail.
 */
export default function PersonSection({ personId, hasEmail }: { personId: string; hasEmail: boolean }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const accounts = useMailAccounts();
  const list = accounts.data?.items ?? [];
  const shown = hasEmail && list.length > 0;
  const mail = usePersonMail(personId, shown);
  if (!shown) return null;
  const addressOf = (id: string) => list.find((a) => a.id === id)?.address ?? "";

  return (
    <Paper component="section" aria-labelledby="mail-section-title" sx={{ p: 2 }}>
      <Typography variant="h6" component="h2" id="mail-section-title" sx={{ mb: 1 }}>
        {t("mail.person.title")}
      </Typography>
      {mail.isPending ? (
        <LoadingState />
      ) : mail.isError ? (
        <ErrorState error={mail.error} message={mailErrorMessage(t, mail.error)} onRetry={() => void mail.refetch()} />
      ) : (
        <>
          {mail.data.items.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("mail.person.empty")}
            </Typography>
          ) : (
            <List disablePadding aria-label={t("mail.person.title")}>
              {mail.data.items.map((m) => {
                const other = m.direction === "in" ? m.from : (m.to[0] ?? null);
                const weight = m.seen ? undefined : 600;
                return (
                  <ListItemButton
                    key={`${m.accountId}:${m.folderId}:${m.uid}`}
                    component={RouterLink}
                    to={mailPath(m.accountId, m.folderId, { uidValidity: m.uidValidity, uid: m.uid })}
                    sx={{ gap: 1, alignItems: "flex-start" }}
                  >
                    <ListItemIcon sx={{ minWidth: "32px", mt: 0.5 }}>
                      {m.direction === "in" ? <CallReceivedIcon titleAccess={t("mail.person.received")} /> : <CallMadeIcon titleAccess={t("mail.person.sent")} />}
                    </ListItemIcon>
                    <ListItemText
                      sx={{ minWidth: 0 }}
                      primary={m.subject || t("mail.noSubject")}
                      secondary={[displayAddress(other), list.length > 1 ? addressOf(m.accountId) : ""].filter(Boolean).join(" · ")}
                      slotProps={{ primary: { sx: { overflowWrap: "anywhere", fontWeight: weight } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                    />
                    {m.date && (
                      <Typography variant="caption" color="text.secondary" component="time" dateTime={m.date} sx={{ flexShrink: 0, mt: 0.5 }}>
                        {listTime(m.date, i18n.language, timeZone)}
                      </Typography>
                    )}
                  </ListItemButton>
                );
              })}
            </List>
          )}
          {mail.data.failures.length > 0 && (
            <Box sx={{ mt: 1 }}>
              {mail.data.failures.map((f) => (
                <Typography key={f.accountId} variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: "anywhere" }}>
                  {t("mail.person.failure", { address: addressOf(f.accountId) })}
                </Typography>
              ))}
            </Box>
          )}
        </>
      )}
    </Paper>
  );
}
