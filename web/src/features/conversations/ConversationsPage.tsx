import AddIcon from "@mui/icons-material/Add";
import { Box, Button, List, ListItemButton, ListItemText, Paper, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useNavSurface } from "../../app/navigation";
import { useAccountTimeZone } from "../../app/auth";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import { Title } from "../../components/Title";
import { useDebouncedValue } from "../people/useDebouncedValue";
import { SEARCH_MIN, useConversationList, useMessageSearch } from "./api";
import { ConversationRow } from "./ConversationRow";
import { ConversationView } from "./ConversationView";
import { conversationName, listTime, messagePreview } from "./format";
import { NewConversationDialog } from "./NewConversationDialog";

function MessageHits({ q, selectedId }: { q: string; selectedId?: string }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const hits = useMessageSearch(q);
  if (q.length < SEARCH_MIN) return null;
  return (
    <Box component="section" aria-labelledby="conversation-message-hits" sx={{ mt: 2 }}>
      <Typography variant="subtitle2" component="h2" id="conversation-message-hits" sx={{ mb: 1 }}>
        {t("conversations.search.messages")}
      </Typography>
      {hits.isPending ? (
        <LoadingState />
      ) : hits.isError ? (
        <ErrorState error={hits.error} onRetry={() => void hits.refetch()} />
      ) : hits.data.items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t("conversations.search.noMessages")}
        </Typography>
      ) : (
        <Paper>
          <List>
            {hits.data.items.map(({ conversation, message }) => (
              <ListItemButton
                key={`${conversation.id}:${message.id}`}
                component={RouterLink}
                to={`/conversations/${conversation.id}?message=${encodeURIComponent(message.id)}`}
                selected={selectedId === conversation.id}
              >
                <ListItemText
                  sx={{ minWidth: 0 }}
                  primary={conversationName(conversation)}
                  secondary={`${listTime(message.sentAt, i18n.language, timeZone)} · ${messagePreview(t, message)}`}
                  slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
                />
              </ListItemButton>
            ))}
          </List>
        </Paper>
      )}
    </Box>
  );
}

function ConversationListPane({ selectedId }: { selectedId?: string }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const q = useDebouncedValue(text.trim());
  const list = useConversationList({ q: q || undefined, archived });
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <MainContainer>
      <PageHeader
        title={t("conversations.title")}
        searchFirst
        actions={
          <>
            <TextField
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("conversations.search.placeholder")}
              slotProps={{ htmlInput: { "aria-label": t("conversations.search.label") } }}
            />
            <Button variant="outlined" aria-pressed={archived} onClick={() => setArchived(!archived)}>
              {t(archived ? "conversations.filter.active" : "conversations.filter.archived")}
            </Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
              {t("conversations.new.action")}
            </Button>
          </>
        }
      />
      {archived && (
        <Typography variant="subtitle2" component="p" sx={{ mb: 1 }}>
          {t("conversations.filter.archivedTitle")}
        </Typography>
      )}
      {list.isPending ? (
        <LoadingState />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <Paper>
          <EmptyState
            title={t(q ? "conversations.empty.search" : archived ? "conversations.empty.archived" : "conversations.empty.title")}
            description={q || archived ? undefined : t("conversations.empty.description")}
          />
        </Paper>
      ) : (
        <Paper>
          <List aria-label={t("conversations.title")}>
            {items.map((c) => (
              <ConversationRow key={c.id} conversation={c} selected={c.id === selectedId} />
            ))}
          </List>
          {list.hasNextPage && (
            <Box sx={{ textAlign: "center", pb: 1 }}>
              <Button onClick={() => void list.fetchNextPage()} loading={list.isFetchingNextPage}>
                {t("conversations.loadMore")}
              </Button>
            </Box>
          )}
        </Paper>
      )}
      <MessageHits q={q} selectedId={selectedId} />
      {creating && <NewConversationDialog onClose={() => setCreating(false)} />}
    </MainContainer>
  );
}

/** /conversations and /conversations/:id. Desktop: list and open conversation side by side; phone: one at a time. */
export default function ConversationsPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const wide = useNavSurface() === "topbar";
  const jumpTo = params.get("message");

  const view = id && (
    <ConversationView
      key={id}
      id={id}
      jumpTo={jumpTo}
      onJumped={() => setParams({}, { replace: true })}
      // Back pops the history entry that opened the conversation; a direct link has none to pop.
      onBack={wide ? undefined : () => (location.key !== "default" ? navigate(-1) : navigate("/conversations", { replace: true }))}
    />
  );

  if (!wide) {
    if (!view) return <ConversationListPane />;
    return (
      <>
        <Title>{t("conversations.title")}</Title>
        {view}
      </>
    );
  }
  return (
    <Box sx={{ flex: 1, minHeight: 0, display: "flex" }}>
      <Box sx={{ width: "380px", maxWidth: "40%", flexShrink: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <ConversationListPane selectedId={id} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", bgcolor: "background.default" }}>
        {view || <EmptyState title={t("conversations.pick")} />}
      </Box>
    </Box>
  );
}
