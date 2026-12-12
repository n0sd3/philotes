import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { appleCodeInputSchema, appleSignInInputSchema, appleSignInStates, type AppleChallenge, type AppleStatus } from "@philotes/shared";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useAppleCode, useAppleResend, useAppleSignIn, useAppleSignOut } from "./api";
import { unknownChallenge } from "./helpers";
import { SyncLines } from "./SyncLines";

const errorCode = (error: unknown) => (error instanceof ApiError ? error.code : null);

/** What the sign-in is, said before the owner types the Apple Account password. */
function Explanation() {
  const { t } = useTranslation();
  return (
    <Alert severity="info">
      <Stack spacing={1}>
        {["p1", "p2", "p3", "p4"].map((key) => (
          <Typography key={key} variant="body2" sx={{ overflowWrap: "anywhere" }}>
            {t(`apple.explain.${key}`)}
          </Typography>
        ))}
      </Stack>
    </Alert>
  );
}

type Props = { status: AppleStatus; onBusy: (busy: boolean) => void; onRefetch: () => void };

/** Apple sign-in through the bridge: e-mail and password, then the code (devices, or SMS), then sign-out. Nothing typed here is kept anywhere. */
export function SignInPanel({ status, onBusy, onRefetch }: Props) {
  const { t } = useTranslation();
  const [appleId, setAppleId] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState<AppleChallenge | null>(null);
  // The phone the code went to, when it came by SMS; Confirm sends it back so the bridge knows which code to check.
  const [phone, setPhone] = useState<{ id: number; masked: string } | null>(null);
  const [resent, setResent] = useState(false);
  const [startAgain, setStartAgain] = useState(false);
  // Each step has its own "touched": the code field is not born red because the password step was submitted.
  const [touched, setTouched] = useState(false);
  const [codeTouched, setCodeTouched] = useState(false);
  // The sign-in went through; the status still has to say so. Until it does, no step form is offered.
  const [accepted, setAccepted] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const backToSignIn = () => {
    setChallenge(null);
    setPhone(null);
    setResent(false);
    setCode("");
    setCodeTouched(false);
    setAccepted(false);
    setStartAgain(true);
  };
  const failed = (error: Error) => {
    const c = errorCode(error);
    if (c === "APPLE_NO_SIGN_IN") backToSignIn();
    if (c === "APPLE_ALREADY_SIGNED_IN") onRefetch();
  };
  const signIn = useAppleSignIn((result) => {
    if (result.state === "alive") {
      setAccepted(true);
      return setStartAgain(false);
    }
    setCodeTouched(false);
    setChallenge(result.challenge);
    setPhone(null);
    setResent(false);
    setStartAgain(false);
  }, failed);
  const submitCode = useAppleCode(() => {
    setAccepted(true);
    setChallenge(null);
    setPhone(null);
    setStartAgain(false);
  }, failed);
  const resend = useAppleResend((input) => {
    const picked = challenge?.phones.find((p) => p.id === input.phoneId) ?? null;
    setPhone(picked);
    setResent(!picked);
  }, failed);
  const signOut = useAppleSignOut();
  // "Accepted" ends when the status catches up (or the owner starts over).
  useEffect(() => {
    if (status.state === "alive") setAccepted(false);
  }, [status.state]);
  const busy = signIn.isPending || submitCode.isPending || resend.isPending;
  useEffect(() => onBusy(busy), [busy, onBusy]);

  const state = status.state;
  // "Start again" over a sign-in that still waits for its code: the next sign-in replaces the pending one.
  const canSignIn = !accepted && (startAgain || (appleSignInStates as readonly string[]).includes(state));
  const codeStage = !accepted && !startAgain && (challenge !== null || state === "awaiting_code");
  const shownChallenge = challenge ?? unknownChallenge;
  const canSignOut = ["alive", "away", "needs_code", "needs_sign_in", "awaiting_code"].includes(state);
  const hasSession = state !== "signed_out" && state !== "awaiting_code";
  const error = signIn.error ?? submitCode.error ?? resend.error;
  const pendingChanges = status.sync.reminders?.pending ?? 0;

  const closeSignOut = () => {
    setSigningOut(false);
    signOut.reset();
  };

  const signInForm = (
    <Box
      component="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        const parsed = appleSignInInputSchema.safeParse({ appleId, password });
        if (!parsed.success || busy) return;
        // The password leaves the field as the request leaves: nothing of it stays in this component.
        setPassword("");
        signIn.mutate(parsed.data);
      }}
    >
      <Stack spacing={2}>
        <TextField
          type="email"
          label={t("apple.signIn.appleId")}
          value={appleId}
          onChange={(e) => setAppleId(e.target.value)}
          error={touched && appleId.trim() === ""}
          helperText={touched && appleId.trim() === "" ? t("apple.signIn.appleIdRequired") : undefined}
          autoComplete="off"
          slotProps={{ htmlInput: { maxLength: 320, spellCheck: false, autoCapitalize: "none" } }}
          fullWidth
        />
        <TextField
          type="password"
          label={t("apple.signIn.password")}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={touched && password === ""}
          helperText={touched && password === "" ? t("apple.signIn.passwordRequired") : undefined}
          autoComplete="off"
          slotProps={{ htmlInput: { maxLength: 512 } }}
          fullWidth
        />
        <Box>
          <Button type="submit" variant="contained" loading={signIn.isPending}>
            {t("apple.signIn.submit")}
          </Button>
        </Box>
        {signIn.isPending && (
          <Typography variant="caption" color="text.secondary" role="status">
            {t("apple.signIn.wait")}
          </Typography>
        )}
      </Stack>
    </Box>
  );

  const codeForm = (
    <Box
      component="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const parsed = appleCodeInputSchema.safeParse({ code: code.trim(), ...(phone && { phoneId: phone.id }) });
        if (!parsed.success || busy) return setCodeTouched(true);
        setCode("");
        submitCode.mutate(parsed.data);
      }}
    >
      <Stack spacing={2}>
        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
          {phone ? t("apple.code.sms", { masked: phone.masked }) : shownChallenge.trustedDevices > 0 ? t("apple.code.devices", { count: shownChallenge.trustedDevices }) : t("apple.code.noDevice")}
        </Typography>
        {resent && (
          <Typography variant="body2" color="text.secondary" role="status">
            {t("apple.code.sentAgain")}
          </Typography>
        )}
        {shownChallenge.tooManyCodes && <Alert severity="warning">{t("apple.code.tooMany")}</Alert>}
        {shownChallenge.securityKey && <Alert severity="warning">{t("apple.code.securityKey")}</Alert>}
        <TextField
          label={t("apple.code.label")}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          error={codeTouched && !/^\d{6}$/.test(code)}
          helperText={codeTouched && !/^\d{6}$/.test(code) ? t("apple.code.invalid") : undefined}
          autoComplete="one-time-code"
          slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 6, pattern: "[0-9]*" } }}
          fullWidth
          autoFocus
        />
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
          <Button type="submit" variant="contained" loading={submitCode.isPending}>
            {t("apple.code.confirm")}
          </Button>
          <Button variant="outlined" disabled={busy} onClick={backToSignIn}>
            {t("apple.code.startAgain")}
          </Button>
        </Box>
        <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
          <Typography variant="subtitle2">{t("apple.code.noCode")}</Typography>
          <Button variant="text" disabled={busy} onClick={() => resend.mutate({})}>
            {t("apple.code.resend")}
          </Button>
          {shownChallenge.phones.map((p) => (
            <Button key={p.id} variant="text" disabled={busy} onClick={() => resend.mutate({ phoneId: p.id })} sx={{ maxWidth: "100%", overflowWrap: "anywhere", textAlign: "left" }}>
              {t("apple.code.sendSms", { masked: p.masked })}
            </Button>
          ))}
        </Stack>
      </Stack>
    </Box>
  );

  return (
    <Stack spacing={2}>
      <Explanation />
      {status.advancedProtection && <Alert severity="warning">{t("apple.state.advancedProtection")}</Alert>}
      {hasSession && <SyncLines status={status} />}
      {error && <Alert severity="error">{apiErrorMessage(t, error, "apple")}</Alert>}
      {codeStage ? codeForm : canSignIn ? signInForm : null}
      {canSignOut && (
        <Box>
          <Button variant="outlined" color="inherit" disabled={busy} onClick={() => setSigningOut(true)}>
            {t("apple.signOut.action")}
          </Button>
        </Box>
      )}
      <ConfirmDialog
        open={signingOut}
        title={t("apple.signOut.title")}
        message={t("apple.signOut.message") + (pendingChanges > 0 ? ` ${t("apple.signOut.pending", { count: pendingChanges })}` : "")}
        confirmLabel={t("apple.signOut.action")}
        destructive
        loading={signOut.isPending}
        error={signOut.isError ? apiErrorMessage(t, signOut.error, "apple") : undefined}
        onConfirm={() =>
          signOut.mutate(undefined, {
            onSuccess: () => {
              closeSignOut();
              backToSignIn();
              setStartAgain(false);
              setAppleId("");
            },
          })
        }
        onClose={closeSignOut}
      />
    </Stack>
  );
}
