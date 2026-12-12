import type { Conversation } from "@philotes/shared";
import { TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { PersonPicker, type PersonOption } from "../../components/PersonPicker";
import { useCreatePerson } from "../people/api";
import { useLinkPerson } from "./api";

/** Link the conversation's contact to an existing person. */
export function LinkPersonDialog({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const { t } = useTranslation();
  const link = useLinkPerson(conversation.id);
  const [person, setPerson] = useState<PersonOption | null>(null);
  return (
    <FormDialog
      open
      title={t("conversations.person.linkTitle")}
      submitLabel={t("conversations.person.link")}
      loading={link.isPending}
      error={link.isError ? apiErrorMessage(t, link.error, "conversations") : undefined}
      onSubmit={() => person && link.mutate(person.id, { onSuccess: onClose })}
      onClose={onClose}
    >
      <PersonPicker label={t("conversations.person.person")} value={person} onChange={setPerson} />
    </FormDialog>
  );
}

/** Create a person from the contact (name and phone as the channel knows them) and link it. */
export function CreatePersonDialog({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const { t } = useTranslation();
  const create = useCreatePerson();
  const link = useLinkPerson(conversation.id);
  const [name, setName] = useState(conversation.identity.displayName ?? "");
  const [touched, setTouched] = useState(false);
  const phone = conversation.identity.phone;
  const failed = create.error ?? link.error;
  const submit = () => {
    setTouched(true);
    if (!name.trim()) return;
    create.mutate(
      { displayName: name.trim(), contactPoints: phone ? [{ kind: "phone", value: phone, isPrimary: true }] : [] },
      { onSuccess: (person) => link.mutate(person.id, { onSuccess: onClose }) },
    );
  };
  return (
    <FormDialog
      open
      title={t("conversations.person.createTitle")}
      submitLabel={t("conversations.person.create")}
      loading={create.isPending || link.isPending}
      error={failed ? apiErrorMessage(t, failed, "conversations") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        label={t("conversations.person.name")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={touched && !name.trim()}
        helperText={touched && !name.trim() ? t("conversations.person.nameRequired") : phone ? t("conversations.person.withPhone", { phone }) : undefined}
        fullWidth
        autoFocus
      />
    </FormDialog>
  );
}
