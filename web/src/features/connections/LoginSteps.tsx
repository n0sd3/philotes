import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import type { ConnectionLoginFlow, ConnectionLoginStep } from "@philotes/shared";
import { Alert, Box, Button, CircularProgress, List, ListItemButton, ListItemText, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { QRCodeSVG } from "qrcode.react";
import { useTranslation } from "react-i18next";
import tokens from "../../theme/tokens.json";
import { parseCookies } from "./cookies";

type Step<T extends ConnectionLoginStep["type"]> = Extract<ConnectionLoginStep, { type: T }>;

const Instructions = ({ text }: { text: string | null }) =>
  text ? (
    <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere", whiteSpace: "pre-line" }}>
      {text}
    </Typography>
  ) : null;

export function FlowChoice({ flows, channel, onPick, disabled }: { flows: ConnectionLoginFlow[]; channel: string; onPick: (flowId: string) => void; disabled: boolean }) {
  const { t } = useTranslation();
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {t([`connections.login.help.${channel}`, "connections.login.help.other"])}
      </Typography>
      {flows.length === 0 ? (
        <Alert severity="info">{t("connections.login.noFlows")}</Alert>
      ) : (
        <List aria-label={t("connections.login.chooseFlow")} disablePadding sx={{ display: "grid", gap: "8px" }}>
          {flows.map((flow) => (
            <ListItemButton key={flow.id} disabled={disabled} onClick={() => onPick(flow.id)} sx={{ bgcolor: "action.hover", borderRadius: `${tokens.radius.md}px` }}>
              <ListItemText
                primary={flow.name}
                secondary={flow.description}
                slotProps={{ primary: { sx: { overflowWrap: "anywhere" } }, secondary: { sx: { overflowWrap: "anywhere" } } }}
              />
            </ListItemButton>
          ))}
        </List>
      )}
      <Alert severity="warning">{t("connections.login.risk")}</Alert>
    </Stack>
  );
}

export function FieldsStep({
  step,
  values,
  onChange,
  invalid,
}: {
  step: Step<"fields">;
  values: Record<string, string>;
  onChange: (id: string, value: string) => void;
  invalid: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Stack spacing={2}>
      <Instructions text={step.instructions} />
      {step.fields.map((field, index) => {
        const value = values[field.id] ?? "";
        return (
          <TextField
            key={field.id}
            label={field.name}
            helperText={invalid && !value.trim() ? t("connections.login.required") : field.description}
            error={invalid && !value.trim()}
            value={value}
            onChange={(e) => onChange(field.id, e.target.value)}
            type={field.type === "password" ? "password" : field.type === "email" ? "email" : "text"}
            select={field.type === "select"}
            autoComplete={field.type === "password" ? "new-password" : field.type === "code" ? "one-time-code" : "off"}
            slotProps={{
              htmlInput: {
                maxLength: 1000,
                inputMode: field.type === "phone" ? "tel" : field.type === "code" ? "numeric" : undefined,
                spellCheck: false,
                autoCapitalize: "none",
              },
            }}
            autoFocus={index === 0}
            fullWidth
          >
            {field.type === "select" &&
              field.options.map((option) => (
                <MenuItem key={option} value={option}>
                  {option}
                </MenuItem>
              ))}
          </TextField>
        );
      })}
    </Stack>
  );
}

export function CookiesStep({
  step,
  channel,
  text,
  onChange,
  problem,
}: {
  step: Step<"cookies">;
  channel: string;
  text: string;
  onChange: (text: string) => void;
  problem: "none" | "missing" | "same" | null;
}) {
  const { t } = useTranslation();
  const parsed = parseCookies(text, step.fields);
  const required = step.fields.filter((f) => f.required).map((f) => f.id);
  const found = Object.keys(parsed.values);
  const names = (list: string[]) => list.join(", ");
  const helper = problem
    ? problem === "missing"
      ? t("connections.login.cookies.missing", { names: names(parsed.missing) })
      : t(`connections.login.cookies.${problem}`)
    : found.length > 0
      ? t("connections.login.cookies.found", { names: names(found) })
      : t("connections.login.cookies.needed", { names: names(required.length ? required : step.fields.map((f) => f.id)) });
  return (
    <Stack spacing={2}>
      <Instructions text={step.instructions} />
      <Typography variant="body2" color="text.secondary">
        {t("connections.login.cookies.steps", { domain: step.domain ?? t("connections.channels." + channel, { defaultValue: channel }) })}
      </Typography>
      <TextField
        label={t("connections.login.cookies.label")}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        error={problem !== null}
        helperText={helper}
        multiline
        minRows={4}
        maxRows={8}
        autoComplete="off"
        slotProps={{
          htmlInput: {
            spellCheck: false,
            autoCapitalize: "none",
            // A pasted cookie is a password: the field never shows it back; the line below names what was found.
            style: { WebkitTextSecurity: "disc" } as React.CSSProperties,
          },
        }}
        autoFocus
        fullWidth
      />
    </Stack>
  );
}

export function DisplayStep({ step, channel }: { step: Step<"display">; channel: string }) {
  const { t } = useTranslation();
  return (
    <Stack spacing={2} sx={{ alignItems: "center", textAlign: "center" }} role="status">
      {step.display === "qr" && step.data ? (
        <>
          {/* Scanners need dark modules on a light ground: the code keeps its white background in dark mode. */}
          <Box sx={{ p: 2, bgcolor: "common.white", borderRadius: `${tokens.radius.md}px`, lineHeight: 0, maxWidth: "100%" }}>
            <QRCodeSVG value={step.data} size={232} title={t("connections.login.qrTitle")} style={{ maxWidth: "100%", height: "auto" }} />
          </Box>
          <Typography variant="body2" color="text.secondary">
            {t([`connections.login.qrHelp.${channel}`, "connections.login.qrHelp.other"])}
          </Typography>
        </>
      ) : (step.display === "code" || step.display === "emoji") && step.data ? (
        <Typography variant="h2" component="p" sx={{ letterSpacing: "0.2em", overflowWrap: "anywhere" }} aria-label={t("connections.login.codeLabel")}>
          {step.data}
        </Typography>
      ) : (
        <CircularProgress aria-hidden />
      )}
      <Instructions text={step.instructions} />
      <Typography variant="caption" color="text.secondary">
        {t("connections.login.waiting")}
      </Typography>
    </Stack>
  );
}

export function DoneStep({ account }: { account: string | null }) {
  const { t } = useTranslation();
  return (
    <Stack spacing={1} sx={{ alignItems: "center", textAlign: "center" }} role="status">
      <CheckCircleOutlineIcon color="success" sx={{ fontSize: "3rem" }} />
      <Typography variant="subtitle1" sx={{ overflowWrap: "anywhere" }}>
        {account ? t("connections.login.doneAs", { account }) : t("connections.login.done")}
      </Typography>
    </Stack>
  );
}

export function ErrorStep({ reason, onRetry, loading }: { reason: string; onRetry: () => void; loading: boolean }) {
  const { t } = useTranslation();
  return (
    <Stack spacing={2}>
      <Alert severity="error">
        {t("connections.login.failed")}
        <Typography variant="caption" component="p" sx={{ overflowWrap: "anywhere" }}>
          {t(`connections.login.reason.${reason}`, { defaultValue: reason })}
        </Typography>
      </Alert>
      <Button variant="outlined" loading={loading} onClick={onRetry}>
        {t("connections.login.tryAgain")}
      </Button>
    </Stack>
  );
}
