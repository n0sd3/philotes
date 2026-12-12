import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import type { Person } from "@philotes/shared";
import { Alert, Box, Button, IconButton, Paper, Stack, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError } from "../../api/client";
import { useAccountTimeZone } from "../../app/auth";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import { formatInstant } from "../dates/format";
import ConversationsSection from "../conversations/PersonSection";
import DatesSection from "../dates/PersonSection";
import JournalSection from "../journal/PersonSection";
import MailSection from "../mail/PersonSection";
import RelationshipsSection from "../relationships/PersonSection";
import { useDeletePerson, useMarkPersonContacted, usePerson, useUpdatePerson } from "./api";
import { PersonDetails } from "./PersonDetails";
import { PersonFormDialog } from "./PersonFormDialog";

export default function PersonPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const person = usePerson(id);

  if (person.isPending) {
    return (
      <MainContainer>
        <LoadingState />
      </MainContainer>
    );
  }
  if (person.isError) {
    return (
      <MainContainer>
        {person.error instanceof ApiError && person.error.status === 404 ? (
          <EmptyState
            title={t("people.notFound.title")}
            description={t("people.notFound.description")}
            action={
              <Button variant="outlined" component={Link} to="/people">
                {t("people.notFound.back")}
              </Button>
            }
          />
        ) : (
          <ErrorState error={person.error} onRetry={() => void person.refetch()} />
        )}
      </MainContainer>
    );
  }
  return <PersonView person={person.data} />;
}

function PersonView({ person }: { person: Person }) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const navigate = useNavigate();
  const update = useUpdatePerson();
  const contacted = useMarkPersonContacted();
  const remove = useDeletePerson();
  const [editing, setEditing] = useState(false);
  const [trashing, setTrashing] = useState(false);

  const closeTrash = () => {
    setTrashing(false);
    remove.reset();
  };

  const actions = (
    <>
      <IconButton
        aria-label={t(person.favorite ? "people.person.removeFavorite" : "people.person.addFavorite")}
        aria-pressed={person.favorite}
        onClick={() => update.mutate({ id: person.id, input: { favorite: !person.favorite } })}
        disabled={update.isPending}
      >
        {person.favorite ? <StarIcon color="warning" /> : <StarBorderIcon />}
      </IconButton>
      <Button variant="outlined" startIcon={<EditOutlinedIcon />} onClick={() => setEditing(true)}>
        {t("people.person.edit")}
      </Button>
      <Button variant="outlined" color="error" startIcon={<DeleteOutlinedIcon />} onClick={() => setTrashing(true)}>
        {t("people.person.trash")}
      </Button>
    </>
  );

  return (
    <MainContainer>
      <PageHeader
        keepVisible
        title={person.displayName}
        subtitle={[person.nickname, person.pronouns].filter(Boolean).join(" · ") || undefined}
        actions={actions}
      />
      <Stack spacing={3}>
        {(update.isError || contacted.isError) && (
          <Alert severity="error">{apiErrorMessage(t, update.error ?? contacted.error, "people")}</Alert>
        )}
        <Paper sx={{ p: 2, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
          <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
            <Typography variant="body2">
              {person.keepInTouchDays
                ? t("people.person.keepInTouch", { count: person.keepInTouchDays })
                : t("people.person.noKeepInTouch")}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {person.lastContactAt
                ? t("people.lastContact", { date: formatInstant(person.lastContactAt, i18n.language, timeZone) })
                : t("people.neverContacted")}
            </Typography>
          </Box>
          <Button variant="outlined" onClick={() => contacted.mutate(person.id)} loading={contacted.isPending}>
            {t("people.person.markContacted")}
          </Button>
        </Paper>
        <PersonDetails person={person} />
        <RelationshipsSection personId={person.id} />
        <DatesSection personId={person.id} />
        <JournalSection personId={person.id} />
        <ConversationsSection personId={person.id} />
        <MailSection personId={person.id} hasEmail={person.contactPoints.some((c) => c.kind === "email")} />
      </Stack>

      {editing && <PersonFormDialog person={person} onClose={() => setEditing(false)} />}
      <ConfirmDialog
        open={trashing}
        title={t("people.trashDialog.title")}
        message={t("people.trashDialog.message", { name: person.displayName })}
        confirmLabel={t("people.person.trash")}
        destructive
        loading={remove.isPending}
        error={remove.isError ? apiErrorMessage(t, remove.error, "people") : undefined}
        onConfirm={() => remove.mutate(person.id, { onSuccess: () => navigate("/people") })}
        onClose={closeTrash}
      />
    </MainContainer>
  );
}
