import AddIcon from "@mui/icons-material/Add";
import SearchIcon from "@mui/icons-material/Search";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import { peopleSorts, type PeopleSort } from "@philotes/shared";
import { Box, Button, InputAdornment, List, MenuItem, Paper, TextField, ToggleButton } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import { useGroups } from "../groups/api";
import { type PeopleFilters, usePeopleList } from "./api";
import { PersonFormDialog } from "./PersonFormDialog";
import { PersonRow } from "./PersonRow";
import { useDebouncedValue } from "./useDebouncedValue";

// Filters keep their width beside the search; they wrap below it when the line is full.
const filterSx = { width: "180px", maxWidth: "100%" } as const;

export default function PeopleListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const groups = useGroups();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim());
  const [groupId, setGroupId] = useState("");
  const [favorite, setFavorite] = useState(false);
  const [sort, setSort] = useState<PeopleSort>("name");
  const [creating, setCreating] = useState(false);

  const filters: PeopleFilters = { q: q || undefined, groupId: groupId || undefined, favorite: favorite || undefined, sort };
  const filtered = !!(filters.q || filters.groupId || filters.favorite);
  const list = usePeopleList(filters);
  const people = list.data?.pages.flatMap((page) => page.items) ?? [];

  const newButton = (
    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
      {t("people.new")}
    </Button>
  );

  return (
    <MainContainer>
      <PageHeader
        title={t("people.title")}
        searchFirst
        actions={
          <>
            <TextField
              type="search"
              label={t("people.list.search")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              size="small"
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon />
                    </InputAdornment>
                  ),
                },
              }}
            />
            <TextField
              select
              label={t("people.list.group")}
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              size="small"
              sx={filterSx}
            >
              <MenuItem value="">{t("people.list.allGroups")}</MenuItem>
              {(groups.data?.items ?? []).map((group) => (
                <MenuItem key={group.id} value={group.id}>
                  {group.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label={t("people.list.sort")}
              value={sort}
              onChange={(e) => setSort(e.target.value as PeopleSort)}
              size="small"
              sx={filterSx}
            >
              {peopleSorts.map((value) => (
                <MenuItem key={value} value={value}>
                  {t(`people.list.sorts.${value}`)}
                </MenuItem>
              ))}
            </TextField>
            <ToggleButton
              value="favorite"
              size="small"
              selected={favorite}
              onChange={() => setFavorite(!favorite)}
              aria-label={t("people.list.favoritesOnly")}
              title={t("people.list.favoritesOnly")}
            >
              {favorite ? <StarIcon color="warning" /> : <StarBorderIcon />}
            </ToggleButton>
            {newButton}
          </>
        }
      />

      {list.isPending ? (
        <LoadingState />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : people.length === 0 ? (
        filtered ? (
          <EmptyState title={t("people.noResults.title")} description={t("people.noResults.description")} />
        ) : (
          <EmptyState title={t("people.empty.title")} description={t("people.empty.description")} action={newButton} />
        )
      ) : (
        <>
          <Paper>
            <List aria-label={t("people.title")} sx={{ p: 0.5 }}>
              {people.map((person) => (
                <PersonRow key={person.id} person={person} />
              ))}
            </List>
          </Paper>
          {list.hasNextPage && (
            <Box sx={{ display: "flex", justifyContent: "center", mt: 2 }}>
              <Button variant="outlined" onClick={() => void list.fetchNextPage()} loading={list.isFetchingNextPage}>
                {t("people.list.loadMore")}
              </Button>
            </Box>
          )}
        </>
      )}

      {creating && (
        <PersonFormDialog
          person={null}
          onClose={() => setCreating(false)}
          onSaved={(person) => navigate(`/people/${person.id}`)}
        />
      )}
    </MainContainer>
  );
}
