import { conversationStartInputSchema, type NetworkUser } from "@philotes/shared";
import { Alert, FormControlLabel, MenuItem, Radio, RadioGroup, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { PersonPicker, type PersonOption } from "../../components/PersonPicker";
import { useConnections } from "../connections/api";
import { NetworkUserPicker } from "./NetworkUserPicker";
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
  const [found, setFound] = useState<NetworkUser | null>(null);
  const [invalid, setInvalid] = useState(false);
  const chosen = connectionId || (usable.length === 1 ? usable[0]!.id : "");
  const chosenChannel = usable.find((c) => c.id === chosen)?.channel;
  const searchable = connections.data?.channels.find((ch) => ch.channel === chosenChannel)?.userSearch === true;

  const submit = () => {
    const input = { connectionId: chosen, ...(by === "person" ? { personId: person?.id } : { address: (searchable ? found?.address : address.trim()) || undefined }) };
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
        onChange={(e) => {
          setConnectionId(e.target.value);
          setFound(null);
        }}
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
        <FormControlLabel value="address" control={<Radio />} label={t(searchable ? "conversations.new.byUser" : "conversations.new.byAddress")} />
      </RadioGroup>
      {by === "person" ? (
        <PersonPicker label={t("conversations.person.person")} value={person} onChange={setPerson} />
      ) : searchable ? (
        <NetworkUserPicker key={chosen} connectionId={chosen} value={found} onChange={setFound} error={invalid && !found} />
      ) : (
        <TextField
          label={t("conversations.new.address")}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          error={invalid && !address.trim()}
          helperText={t(chosenChannel === "discord" ? "conversations.new.addressHelpDiscord" : chosenChannel === "whatsapp" || chosenChannel === undefined ? "conversations.new.addressHelp" : "conversations.new.addressHelpOther")}
          slotProps={{ htmlInput: { inputMode: chosenChannel === "whatsapp" || chosenChannel === undefined ? "tel" : "text" } }}
          fullWidth
        />
      )}
      {invalid && <Alert severity="warning">{t("conversations.new.incomplete")}</Alert>}
    </FormDialog>
  );
}
