import { Box, List, ListItemButton, ListItemText, Paper, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import { formatDay } from "../dates/format";
import { isSearchable, useSearch } from "./api";
import { GROUPS_PATH, journalLabel, journalPath, personPath } from "./links";

type Row = { key: string; to: string; primary: string; secondary?: string };

function Category({ title, rows }: { title: string; rows: Row[] }) {
  if (rows.length === 0) return null;
  return (
    <Box component="section" aria-label={title} sx={{ mb: 3 }}>
      <Typography variant="subtitle2" component="h2" color="text.secondary" sx={{ mb: 1 }}>
        {title}
      </Typography>
      <Paper>
        <List aria-label={title} sx={{ p: 0.5 }}>
          {rows.map((row) => (
            <ListItemButton key={row.key} component={Link} to={row.to}>
              <ListItemText
                primary={row.primary}
                secondary={row.secondary}
                slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
              />
            </ListItemButton>
          ))}
        </List>
      </Paper>
    </Box>
  );
}

/** Results of `/search?q=` by category: people, groups and journal entries. */
export default function SearchPage() {
  const { t, i18n } = useTranslation();
  const q = (useSearchParams()[0].get("q") ?? "").trim();
  const results = useSearch(q, 20);

  let body;
  if (!isSearchable(q)) {
    body = <EmptyState title={t("search.tooShort.title")} description={t("search.tooShort.description")} />;
  } else if (results.isPending) {
    body = <LoadingState />;
  } else if (results.isError) {
    body = <ErrorState error={results.error} onRetry={() => void results.refetch()} />;
  } else if (!results.data.people.length && !results.data.groups.length && !results.data.journal.length) {
    body = <EmptyState title={t("search.empty.title", { q })} description={t("search.empty.description")} />;
  } else {
    const { people, groups, journal } = results.data;
    body = (
      <>
        <Category
          title={t("search.categories.people")}
          rows={people.map((p) => ({ key: p.id, to: personPath(p.id), primary: p.displayName }))}
        />
        <Category
          title={t("search.categories.groups")}
          rows={groups.map((g) => ({ key: g.id, to: GROUPS_PATH, primary: g.name }))}
        />
        <Category
          title={t("search.categories.journal")}
          rows={journal.map((e) => ({
            key: e.id,
            to: journalPath(q),
            primary: journalLabel(e, i18n.language),
            secondary: e.title && e.snippet ? `${formatDay(e.happenedOn, i18n.language, { dateStyle: "medium" })} · ${e.snippet}` : formatDay(e.happenedOn, i18n.language, { dateStyle: "medium" }),
          }))}
        />
      </>
    );
  }

  return (
    <MainContainer>
      <PageHeader title={t("search.title")} subtitle={isSearchable(q) ? t("search.resultsFor", { q }) : undefined} />
      {body}
    </MainContainer>
  );
}
