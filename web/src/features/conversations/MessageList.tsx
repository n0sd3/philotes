import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import type { ConnectionCapabilities, Conversation, Message } from "@philotes/shared";
import { Alert, Box, Button, Fab, Skeleton, Stack, Typography } from "@mui/material";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAccountTimeZone } from "../../app/auth";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import tokens from "../../theme/tokens.json";
import { useMarkRead, useMessages, useMessagesAround } from "./api";
import { dayLabel, dayOf } from "./format";
import { MessageBubble, OutboxBubble, type BubbleAction } from "./MessageBubble";
import { messageActions } from "./messageActions";
import type { OutboxItem } from "./outbox";

/** Pixels from the bottom within which new messages keep the view pinned to the latest. */
const NEAR_BOTTOM = 120;
/** Pixels from the top at which the next older page loads. */
const NEAR_TOP = 200;
const HIGHLIGHT_MS = 2000;

type Props = {
  conversation: Conversation;
  capabilities: ConnectionCapabilities | null;
  outbox: OutboxItem[];
  onRetry: (clientId: string) => void;
  onDiscard: (clientId: string) => void;
  onAction: (action: BubbleAction) => void;
  /** A message to show (search hit); `onJumped` clears it once handled. */
  jumpTo: string | null;
  onJumped: () => void;
};

/** Pages arrive newest first: one chronological list without the repeats a refetch can shift between pages. */
function chronological(pages: { items: Message[] }[] | undefined): Message[] {
  const seen = new Set<string>();
  const out: Message[] = [];
  for (const page of pages ?? []) {
    for (const m of page.items) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
  }
  return out.reverse();
}

export function MessageList({ conversation, capabilities, outbox, onRetry, onDiscard, onAction, jumpTo, onJumped }: Props) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const [around, setAround] = useState<string | null>(null);
  const latest = useMessages(conversation.id, around === null);
  const windowed = useMessagesAround(conversation.id, around);
  const query = around === null ? latest : windowed;
  const messages = useMemo(() => chronological(query.data?.pages), [query.data]);
  const hasNewer = around !== null && (windowed.data?.pages[0]?.hasNewer ?? false);
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const known = useMemo(() => new Set(messages.map((m) => m.clientId).filter(Boolean)), [messages]);
  const pending = outbox.filter((item) => !known.has(item.clientId));
  // A send the server's list already holds leaves the outbox (and its storage) for good.
  useEffect(() => {
    outbox.forEach((item) => known.has(item.clientId) && onDiscard(item.clientId));
  }, [outbox, known, onDiscard]);

  const scroller = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const restore = useRef<{ height: number; top: number } | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  /** Why the last jump could not open its window; null when it did. */
  const [jumpError, setJumpError] = useState<unknown>(null);

  // Opening the conversation, and every new inbound message while it is on screen, marks it read.
  const { mutate: markRead } = useMarkRead(conversation.id);
  const newestInbound = latest.data?.pages[0]?.items.find((m) => !m.fromMe)?.id;
  const loaded = latest.isSuccess;
  // Only while the owner looks at it: a visible window behind another one does not count.
  useEffect(() => {
    if (!loaded) return;
    const mark = () => document.visibilityState !== "hidden" && document.hasFocus() && markRead();
    mark();
    document.addEventListener("visibilitychange", mark);
    window.addEventListener("focus", mark);
    return () => {
      document.removeEventListener("visibilitychange", mark);
      window.removeEventListener("focus", mark);
    };
  }, [loaded, newestInbound, markRead]);

  // A photo or video without stored dimensions grows when it loads: keep the latest message in view.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const repin = () => {
      if (nearBottom.current && target === null) el.scrollTop = el.scrollHeight;
    };
    // Capture: load events do not bubble.
    el.addEventListener("load", repin, true);
    el.addEventListener("loadedmetadata", repin, true);
    return () => {
      el.removeEventListener("load", repin, true);
      el.removeEventListener("loadedmetadata", repin, true);
    };
  }, [target]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (restore.current) {
      // An older page went in above: keep the message being read where it was.
      el.scrollTop = el.scrollHeight - restore.current.height + restore.current.top;
      restore.current = null;
    } else if (nearBottom.current && target === null) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, pending.length, target]);

  // Show the target once it is in the list: highlight it and scroll it into view.
  useEffect(() => {
    if (!target || !byId.has(target)) return;
    const el = scroller.current?.querySelector(`[data-message-id="${CSS.escape(target)}"]`);
    el?.scrollIntoView?.({ block: "center" });
    setHighlighted(target);
    setTarget(null);
  }, [target, byId]);

  // Its own effect: clearing `target` above must not cancel the timer.
  useEffect(() => {
    if (highlighted === null) return;
    const timer = setTimeout(() => setHighlighted(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlighted]);

  // A quoted message that was never stored (history not synced), or a failed fetch: say so and stay on the latest
  // messages instead of an error with no way back.
  const windowError = around !== null && windowed.isError ? windowed.error : null;
  useEffect(() => {
    if (windowError === null) return;
    setAround(null);
    setTarget(null);
    nearBottom.current = true;
    setJumpError(windowError);
  }, [windowError]);
  const notStored = jumpError instanceof ApiError && jumpError.status === 404;

  const jump = (id: string) => {
    setJumpError(null);
    nearBottom.current = false;
    setTarget(id);
    // Not loaded: open a window around it.
    if (!byId.has(id)) setAround(id);
  };

  useEffect(() => {
    if (jumpTo === null) return;
    jump(jumpTo);
    onJumped();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per request
  }, [jumpTo]);

  // A new send belongs at the bottom of the latest messages.
  const outboxCount = useRef(outbox.length);
  useEffect(() => {
    if (outbox.length > outboxCount.current) {
      setAround(null);
      nearBottom.current = true;
    }
    outboxCount.current = outbox.length;
  }, [outbox.length]);

  const loadOlder = () => {
    const el = scroller.current;
    if (!query.hasNextPage || query.isFetchingNextPage) return;
    if (el) restore.current = { height: el.scrollHeight, top: el.scrollTop };
    // A failed page leaves the list as it was: the saved position must not apply to a later update.
    void query.fetchNextPage().then((result) => {
      if (result.isError) restore.current = null;
    });
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
    if (el.scrollTop < NEAR_TOP) loadOlder();
  };

  const backToLatest = () => {
    setAround(null);
    nearBottom.current = true;
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const handle = (action: BubbleAction) => (action.type === "jump" ? jump(action.id) : onAction(action));

  let body;
  if (query.isPending) {
    body = (
      <Stack spacing={1} role="status" aria-label={t("common.loading")} sx={{ p: 2 }}>
        {[0, 1, 2, 3].map((n) => (
          <Skeleton key={n} variant="rounded" height={48} width={n % 2 ? "60%" : "45%"} sx={{ alignSelf: n % 2 ? "flex-end" : "flex-start" }} />
        ))}
      </Stack>
    );
  } else if (query.isError && !query.data) {
    body = (
      <Box sx={{ p: 2 }}>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Box>
    );
  } else if (messages.length === 0 && pending.length === 0) {
    body = <EmptyState title={t("conversations.messages.empty")} />;
  } else {
    let lastDay = "";
    body = (
      <Stack component="ol" aria-label={t("conversations.messages.label")} spacing={1} sx={{ listStyle: "none", m: 0, px: { xs: 1, sm: 2 }, py: 2 }}>
        {query.hasNextPage && (
          <Box component="li" sx={{ textAlign: "center" }}>
            <Button size="small" onClick={loadOlder} loading={query.isFetchingNextPage}>
              {t("conversations.messages.loadOlder")}
            </Button>
          </Box>
        )}
        {messages.map((m) => {
          const day = dayOf(m.sentAt, timeZone);
          const separator = day !== lastDay;
          lastDay = day;
          return (
            <Fragment key={m.id}>
              {separator && (
                <Box component="li" sx={{ textAlign: "center" }}>
                  <Typography variant="caption" sx={{ display: "inline-block", px: 1.5, py: 0.25, borderRadius: `${tokens.radius.pill}px`, bgcolor: "background.paper", color: "text.secondary" }}>
                    {dayLabel(t, day, i18n.language, timeZone)}
                  </Typography>
                </Box>
              )}
              <Box component="li">
                <MessageBubble
                  message={m}
                  quoted={m.quotedId ? byId.get(m.quotedId) : undefined}
                  actions={messageActions(m, capabilities, !!conversation.blockedAt)}
                  isGroup={conversation.identity.isGroup}
                  highlighted={highlighted === m.id}
                  onAction={handle}
                />
              </Box>
            </Fragment>
          );
        })}
        {!hasNewer &&
          pending.map((item) => (
            <Box component="li" key={item.clientId}>
              <OutboxBubble item={item} onRetry={() => onRetry(item.clientId)} onDiscard={() => onDiscard(item.clientId)} />
            </Box>
          ))}
      </Stack>
    );
  }

  return (
    <Box sx={{ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      {jumpError !== null && (
        <Alert severity={notStored ? "info" : "error"} onClose={() => setJumpError(null)} sx={{ mx: 2, mt: 1 }}>
          {notStored ? t("conversations.messages.notAvailable") : apiErrorMessage(t, jumpError, "conversations")}
        </Alert>
      )}
      {/* A refetch or an older page failed: the messages already loaded stay on screen. */}
      {query.isError && query.data && (
        <Box sx={{ mx: 2, mt: 1 }}>
          <ErrorState error={query.error} onRetry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} />
        </Box>
      )}
      <Box ref={scroller} onScroll={onScroll} sx={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {body}
      </Box>
      {hasNewer && (
        <Fab
          size="small"
          color="primary"
          aria-label={t("conversations.messages.toLatest")}
          onClick={backToLatest}
          // 44px touch target below 600px.
          sx={{ position: "absolute", right: "16px", bottom: "16px", width: { xs: "44px", sm: "40px" }, height: { xs: "44px", sm: "40px" }, minHeight: { xs: "44px", sm: "40px" } }}
        >
          <KeyboardArrowDownIcon />
        </Fab>
      )}
    </Box>
  );
}
