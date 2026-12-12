import MergeIcon from "@mui/icons-material/Merge";
import type { DuplicatePair } from "@philotes/shared";
import { Box, Button, Chip, List, ListItem, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import type { PersonOption } from "../../components/PersonPicker";
import { useDuplicates } from "./api";
import { ManualMergeDialog } from "./ManualMergeDialog";
import { MergeDialog } from "./MergeDialog";

type Picked = { first: PersonOption; second: PersonOption };

function personLine(p: DuplicatePair["a"]): string {
  return [p.displayName, p.primaryEmail ?? p.primaryPhone].filter(Boolean).join(" · ");
}

export default function DuplicatesPage() {
  const { t } = useTranslation();
  const duplicates = useDuplicates();
  const [manual, setManual] = useState(false);
  const [merging, setMerging] = useState<Picked | null>(null);

  const pairs = duplicates.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <MainContainer>
      <PageHeader
        title={t("merge.title")}
        actions={
          <Button variant="contained" startIcon={<MergeIcon />} onClick={() => setManual(true)}>
            {t("merge.manual")}
          </Button>
        }
      />
      {duplicates.isPending ? (
        <LoadingState />
      ) : duplicates.isError ? (
        <ErrorState error={duplicates.error} onRetry={() => void duplicates.refetch()} />
      ) : pairs.length === 0 ? (
        <EmptyState title={t("merge.empty.title")} description={t("merge.empty.description")} />
      ) : (
        <>
          <Paper>
            <List aria-label={t("merge.listLabel")} sx={{ p: 0.5 }}>
              {pairs.map((pair) => (
                <ListItem key={`${pair.a.id}:${pair.b.id}`} sx={{ flexWrap: "wrap", gap: 1 }}>
                  <Box sx={{ flex: "1 1 200px", minWidth: 0 }}>
                    <Chip size="small" label={t(`merge.reasons.${pair.reason}`)} sx={{ mb: 0.5 }} />
                    <Typography sx={{ overflowWrap: "anywhere" }}>{personLine(pair.a)}</Typography>
                    <Typography sx={{ overflowWrap: "anywhere" }}>{personLine(pair.b)}</Typography>
                  </Box>
                  <Button
                    variant="outlined"
                    aria-label={t("merge.mergeNamed", { a: pair.a.displayName, b: pair.b.displayName })}
                    onClick={() => setMerging({ first: pair.a, second: pair.b })}
                  >
                    {t("merge.merge")}
                  </Button>
                </ListItem>
              ))}
            </List>
          </Paper>
          {duplicates.hasNextPage && (
            <Box sx={{ display: "flex", justifyContent: "center", mt: 2 }}>
              <Button variant="outlined" onClick={() => void duplicates.fetchNextPage()} loading={duplicates.isFetchingNextPage}>
                {t("merge.loadMore")}
              </Button>
            </Box>
          )}
        </>
      )}

      {manual && (
        <ManualMergeDialog
          onClose={() => setManual(false)}
          onPicked={(first, second) => {
            setManual(false);
            setMerging({ first, second });
          }}
        />
      )}
      {merging && <MergeDialog first={merging.first} second={merging.second} onClose={() => setMerging(null)} />}
    </MainContainer>
  );
}
