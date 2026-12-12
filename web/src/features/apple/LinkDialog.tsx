import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import { IconButton, InputAdornment, TextField } from "@mui/material";
import { appleBridgeLinkInputSchema } from "@philotes/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { FormDialog } from "../../components/FormDialog";
import { invalidFields } from "../../components/formErrors";
import { useSaveAppleBridge } from "./api";

/** The link to the iCloud bridge: its address and its token. The token is never prefilled, shown back, stored here or cached. */
export function LinkDialog({ url: current, onClose }: { url: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(current ?? "");
  const [token, setToken] = useState("");
  const [show, setShow] = useState(false);
  const [invalid, setInvalid] = useState<Partial<Record<string, true>>>({});
  const done = () => {
    setToken("");
    onClose();
  };
  const save = useSaveAppleBridge(done);

  return (
    <FormDialog
      open
      title={t(current ? "apple.link.editTitle" : "apple.link.addTitle")}
      submitLabel={t("common.save")}
      loading={save.isPending}
      dirty={url !== (current ?? "") || token !== ""}
      error={save.error ? apiErrorMessage(t, save.error, "apple") : undefined}
      onSubmit={() => {
        const parsed = appleBridgeLinkInputSchema.safeParse({ url, token });
        if (!parsed.success) return setInvalid(invalidFields(parsed.error));
        setInvalid({});
        save.mutate(parsed.data);
      }}
      onClose={() => {
        setToken("");
        onClose();
      }}
    >
      <TextField
        label={t("apple.link.url")}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        error={!!invalid.url}
        helperText={invalid.url ? t("apple.link.urlInvalid") : t("apple.link.urlHelp")}
        placeholder="http://icloud-bridge:8080"
        autoComplete="off"
        slotProps={{ htmlInput: { maxLength: 2048, spellCheck: false, autoCapitalize: "none", inputMode: "url" } }}
        fullWidth
        autoFocus
      />
      <TextField
        type={show ? "text" : "password"}
        label={t("apple.link.token")}
        value={token}
        onChange={(e) => setToken(e.target.value)}
        error={!!invalid.token}
        helperText={invalid.token ? t("apple.link.tokenInvalid") : t("apple.link.tokenHelp")}
        autoComplete="off"
        slotProps={{
          htmlInput: { maxLength: 512, spellCheck: false, autoCapitalize: "none" },
          input: {
            endAdornment: (
              <InputAdornment position="end">
                <IconButton aria-label={t(show ? "apple.link.hideToken" : "apple.link.showToken")} aria-pressed={show} onClick={() => setShow(!show)} edge="end">
                  {show ? <VisibilityOffIcon /> : <VisibilityIcon />}
                </IconButton>
              </InputAdornment>
            ),
          },
        }}
        fullWidth
      />
    </FormDialog>
  );
}
