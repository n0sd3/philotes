import { conversationStartInputSchema } from "@philotes/shared";
import { Alert, FormControlLabel, MenuItem, Radio, RadioGroup, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { PersonPicker, type PersonOption } from "../../components/PersonPicker";
import { useConnections } from "../connections/api";
import { useStartConversation } from "./api";

/** Pick a connection, then a person (one of their phones is used) or a typed number. */
export function NewConversationDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const connections = useConnections();
  const start = useStartConversation();
  const usable = (connections.data?.items ?? []).filter((c) => c.available);
  const [connectionId, setConnectionId] = useState("");
  const [by, setBy] = useState<"person" | "address">("person");
  const [person, setPerson] = useState<PersonOption | null>(null);
  const [address, setAddress] = useState("");
  const [invalid, setInvalid] = useState(false);
  const chosen = connectionId || (usable.length === 1 ? usable[0]!.id : "");

  const submit = () => {
    const input = { connectionId: chosen, ...(by === "person" ? { personId: person?.id } : { address: address.trim() || undefined }) };
    const parsed = conversationStartInputSchema.safeParse(input);
    setInvalid(!parsed.success);
    if (!parsed.success) return;
    start.mutate(parsed.data, {
      onSuccess: (conversation) => {
        onClose();
        navigate(`/conversations/${conversation.id}`);
      },
    });
  };

  return (
    <FormDialog
      open
      title={t("conversations.new.title")}
      submitLabel={t("conversations.new.start")}
      loading={start.isPending}
      error={start.isError ? apiErrorMessage(t, start.error, "conversations") : undefined}
      onSubmit={submit}
      onClose={onClose}
    >
      {connections.isSuccess && usable.length === 0 && <Alert severity="info">{t("conversations.new.noConnections")}</Alert>}
      <TextField
        select
        label={t("conversations.new.connection")}
        value={chosen}
        onChange={(e) => setConnectionId(e.target.value)}
        error={invalid && !chosen}
        fullWidth
      >
        {usable.map((c) => (
          <MenuItem key={c.id} value={c.id}>
            {c.name}
          </MenuItem>
        ))}
      </TextField>
      <RadioGroup row value={by} onChange={(e) => setBy(e.target.value as "person" | "address")} aria-label={t("conversations.new.to")}>
        <FormControlLabel value="person" control={<Radio />} label={t("conversations.new.byPerson")} />
        <FormControlLabel value="address" control={<Radio />} label={t("conversations.new.byAddress")} />
      </RadioGroup>
      {by === "person" ? (
        <PersonPicker label={t("conversations.person.person")} value={person} onChange={setPerson} />
      ) : (
        <TextField
          label={t("conversations.new.address")}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          error={invalid && !address.trim()}
          helperText={t("conversations.new.addressHelp")}
          slotProps={{ htmlInput: { inputMode: "tel" } }}
          fullWidth
        />
      )}
      {invalid && <Alert severity="warning">{t("conversations.new.incomplete")}</Alert>}
    </FormDialog>
  );
}
