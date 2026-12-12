import { List, Paper, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { usePersonConversations } from "./api";
import { ConversationRow } from "./ConversationRow";

/** Section of the Person page: the conversations linked to this person, each a link to the conversation. */
export default function PersonSection({ personId }: { personId: string }) {
  const { t } = useTranslation();
  const conversations = usePersonConversations(personId);

  return (
    <Paper component="section" aria-labelledby="conversations-section-title" sx={{ p: 2 }}>
      <Typography variant="h6" component="h2" id="conversations-section-title" sx={{ mb: 1 }}>
        {t("conversations.personSection.title")}
      </Typography>
      {conversations.isPending ? (
        <LoadingState />
      ) : conversations.isError ? (
        <ErrorState error={conversations.error} onRetry={() => void conversations.refetch()} />
      ) : conversations.data.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t("conversations.personSection.empty")}
        </Typography>
      ) : (
        <List disablePadding>
          {conversations.data.map((c) => (
            <ConversationRow key={c.id} conversation={c} selected={false} />
          ))}
        </List>
      )}
    </Paper>
  );
}
