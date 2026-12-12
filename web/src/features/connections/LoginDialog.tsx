import { Alert, CircularProgress, Stack } from "@mui/material";
import type { ConnectionLoginStep } from "@philotes/shared";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { BaseModal } from "../../components/BaseModal";
import { useCancelLogin, useConnectionLogin, useConnections, useStartLogin, useSubmitLoginStep } from "./api";
import { parseCookies } from "./cookies";
import { CookiesStep, DisplayStep, DoneStep, ErrorStep, FieldsStep, FlowChoice } from "./LoginSteps";

// The event stream refetches the login by itself; this slower poll only covers a stream that is down.
const POLL_MS = 5000;
const SECRET_KINDS = new Set(["password", "code"]);

/** Each draft belongs to one step: a new step (a renewed code, the next question) starts empty. */
type Draft<T> = { stepId: string; value: T };

/**
 * Logging in to a network through its bridge: pick a flow, then answer each step it asks (fields, cookies) or
 * wait for it (QR, code). Steps that arrive on their own come through the connection events.
 */
export function LoginDialog({ connectionId, channel, onClose }: { connectionId: string; channel: string; onClose: () => void }) {
  const { t } = useTranslation();
  const login = useConnectionLogin(connectionId, POLL_MS);
  const connections = useConnections();
  const start = useStartLogin(connectionId);
  const submit = useSubmitLoginStep(connectionId);
  const cancel = useCancelLogin(connectionId);
  const [fieldDraft, setFieldDraft] = useState<Draft<Record<string, string>>>({ stepId: "", value: {} });
  const [cookieDraft, setCookieDraft] = useState<Draft<string>>({ stepId: "", value: "" });
  const [invalid, setInvalid] = useState(false);
  const [cookieProblem, setCookieProblem] = useState<"none" | "missing" | "same" | null>(null);

  const connection = connections.data?.items.find((c) => c.id === connectionId);
  const step: ConnectionLoginStep | null = login.data?.step ?? null;
  const stepId = step && "stepId" in step ? step.stepId : "";
  const fieldValues = fieldDraft.stepId === stepId ? fieldDraft.value : {};
  const cookieText = cookieDraft.stepId === stepId ? cookieDraft.value : "";
  const connected = connection?.status === "connected" || step?.type === "done";
  const waiting = !connected && (step?.type === "fields" || step?.type === "cookies" || step?.type === "display");

  const close = () => {
    // The dialog is the only place a login can be finished: leaving it drops the login on the bridge.
    if (waiting) cancel.mutate();
    onClose();
  };

  const send = (values: Record<string, string>) => {
    if (!step || !("stepId" in step)) return;
    // A refused step does not cancel the login: the server restores the step after a transport error, so it can be retried.
    submit.mutate({ stepId: step.stepId, values });
  };

  const onSubmit = () => {
    submit.reset();
    if (step?.type === "fields") {
      const filled = step.fields.every((f) => (fieldValues[f.id] ?? "").trim() !== "");
      setInvalid(!filled);
      if (!filled) return;
      // Secrets go exactly as typed (a password may start or end with a space); only plain text is trimmed.
      send(Object.fromEntries(step.fields.map((f) => [f.id, SECRET_KINDS.has(f.type) ? (fieldValues[f.id] ?? "") : (fieldValues[f.id] ?? "").trim()])));
      setFieldDraft({ stepId: "", value: {} });
    } else if (step?.type === "cookies") {
      const parsed = parseCookies(cookieText, step.fields);
      const problem = Object.keys(parsed.values).length === 0 ? "none" : parsed.missing.length ? "missing" : parsed.sameValue ? "same" : null;
      setCookieProblem(problem);
      if (problem) return;
      send(parsed.values);
      // Sent: the pasted text does not stay in the field.
      setCookieDraft({ stepId: "", value: "" });
    }
  };

  let body: ReactNode = null; // a "done" step is the `connected` case above
  if (login.isPending) body = <CircularProgress aria-label={t("common.loading")} />;
  else if (login.isError) body = <Alert severity="error">{apiErrorMessage(t, login.error, "connections")}</Alert>;
  else if (connected) body = <DoneStep account={step?.type === "done" ? step.account : null} />;
  else if (!step) {
    body = <FlowChoice flows={login.data.flows} channel={channel} disabled={start.isPending} onPick={(flowId) => start.mutate(flowId)} />;
  } else if (step.type === "fields") {
    body = <FieldsStep step={step} values={fieldValues} invalid={invalid} onChange={(id, value) => setFieldDraft({ stepId, value: { ...fieldValues, [id]: value } })} />;
  } else if (step.type === "cookies") {
    body = <CookiesStep step={step} channel={channel} text={cookieText} problem={cookieProblem} onChange={(value) => { setCookieProblem(null); setCookieDraft({ stepId, value }); }} />;
  } else if (step.type === "display") body = <DisplayStep step={step} channel={channel} />;
  else if (step.type === "error") body = <ErrorStep reason={step.reason} loading={cancel.isPending} onRetry={() => cancel.mutate()} />;

  const failure = submit.error ?? start.error ?? (cancel.isError ? cancel.error : null);
  const asksInput = !connected && (step?.type === "fields" || step?.type === "cookies");

  return (
    <BaseModal
      open
      title={t("connections.login.title", { name: connection?.name ?? "" })}
      onClose={close}
      maxWidth="xs"
      confirmText={asksInput ? t("connections.login.next") : undefined}
      onSubmit={asksInput ? onSubmit : undefined}
      // A login still starting cannot be abandoned: it would finish with no dialog to cancel it.
      loading={submit.isPending || start.isPending}
    >
      <Stack spacing={2} sx={{ pt: 1 }}>
        {failure && <Alert severity="error">{apiErrorMessage(t, failure, "connections")}</Alert>}
        {body}
      </Stack>
    </BaseModal>
  );
}
