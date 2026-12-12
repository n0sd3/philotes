import AttachFileIcon from "@mui/icons-material/AttachFile";
import { MAIL_SEND_LIMITS, type MailAccount, type MailRecipient, type MailSendInput, type MailSendMode, type MailSendResult } from "@philotes/shared";
import { Alert, Box, Button, Chip, MenuItem, TextField, Typography } from "@mui/material";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client";
import { useAccountTimeZone } from "../../app/auth";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormDialog } from "../../components/FormDialog";
import { fileSize } from "../conversations/format";
import { newClientId } from "../conversations/outbox";
import { formatAddress, type ParsedRecipient } from "./address";
import { useSendMail } from "./api";
import { forwardBlock, forwardSubject, replyBody, replySubject, replyTargets } from "./compose";
import { mailErrorMessage } from "./errors";
import { fullDate } from "./format";
import { RecipientField } from "./RecipientField";
import type { ComposeSpec } from "./types";

const asRecipients = (list: Array<{ name: string; address: string }>): ParsedRecipient[] => list.map((a) => ({ name: a.name, address: a.address, valid: true }));

type Draft = { to: ParsedRecipient[]; cc: ParsedRecipient[]; bcc: ParsedRecipient[]; subject: string; text: string };

/** What a reply, reply all or forward starts with; the texts follow the interface language. */
export function initialDraft(spec: ComposeSpec, t: TFunction, locale: string, timeZone: string | undefined): Draft {
  const { mode, source, account } = spec;
  const empty: Draft = { to: [], cc: [], bcc: [], subject: "", text: "" };
  if (!source || mode === "new") return empty;
  const when = source.date ? fullDate(source.date, locale, timeZone) : "";
  const sender = source.from ? formatAddress(source.from) : t("mail.unknownSender");
  if (mode === "forward") {
    const labels = { title: t("mail.compose.forwarded"), from: t("mail.compose.from"), date: t("mail.compose.date"), subject: t("mail.compose.subject"), to: t("mail.compose.to"), attachments: t("mail.compose.attachmentsNotIncluded") };
    return {
      ...empty,
      subject: forwardSubject(source.subject),
      text: forwardBlock(labels, {
        from: sender,
        date: when,
        subject: source.subject,
        to: source.to.map(formatAddress).join(", "),
        attachmentNames: source.attachments.filter((a) => !a.embedded).map((a) => a.filename || t("mail.reader.unnamed")),
        text: source.text,
      }),
    };
  }
  const targets = replyTargets(source, account.address, mode === "replyAll");
  return { ...empty, to: asRecipients(targets.to), cc: asRecipients(targets.cc), subject: replySubject(source.subject), text: replyBody(t("mail.compose.wrote", { date: when, sender }), source.text) };
}

/** The body may have gone out (or is still going): the message is never sent again by itself. */
const isUncertain = (error: unknown) => error instanceof ApiError && (error.code === "MAIL_SEND_UNCERTAIN" || error.code === "MAIL_SEND_IN_PROGRESS");

const sendRecipient = (r: ParsedRecipient): MailRecipient => ({ name: r.name, address: r.address });

type Props = { spec: ComposeSpec; accounts: MailAccount[]; onClose: () => void; onSent: (result: MailSendResult, rejectedText: string) => void };

/** New message, reply, reply all and forward in one dialog. The body is plain text; a client-made key makes a retry safe. */
export function Composer({ spec, accounts, onClose, onSent }: Props) {
  const { t, i18n } = useTranslation();
  const timeZone = useAccountTimeZone();
  const [initial] = useState(() => initialDraft(spec, t, i18n.language, timeZone));
  const [accountId, setAccountId] = useState(spec.account.id);
  const [to, setTo] = useState(initial.to);
  const [cc, setCc] = useState(initial.cc);
  const [bcc, setBcc] = useState(initial.bcc);
  const [showCc, setShowCc] = useState(initial.cc.length > 0);
  const [subject, setSubject] = useState(initial.subject);
  const [text, setText] = useState(initial.text);
  const [files, setFiles] = useState<File[]>([]);
  const [touched, setTouched] = useState(false);
  const [clientId, setClientId] = useState(newClientId);
  // The last send failed for certain: the same key may be tried again, until the message is edited.
  const retryable = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [askAgain, setAskAgain] = useState(false);
  const send = useSendMail(
    (result) => onSent(result, result.rejected.join(", ")),
    (error) => {
      const code = error instanceof ApiError ? error.code : "";
      if (isUncertain(error)) {
        // It may have gone out: never retried with this key; sending again is a new message the owner confirms.
        setUncertain(true);
        retryable.current = false;
        setClientId(newClientId());
      } else if (code === "MAIL_SEND_CONFLICT") setClientId(newClientId());
      else retryable.current = true;
    },
  );
  const picker = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  // The cursor starts above the quote of a reply or forward.
  useEffect(() => {
    if (spec.mode !== "new") body.current?.setSelectionRange(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const fixedAccount = spec.mode !== "new";
  const account = accounts.find((a) => a.id === accountId) ?? spec.account;

  /** Any edit after a failed send is another message: it gets its own key (the same key with other content is refused). */
  const edited = <V,>(set: (value: V) => void) => (value: V) => {
    if (retryable.current) {
      retryable.current = false;
      setClientId(newClientId());
    }
    set(value);
  };

  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  const recipients = to.length + cc.length + bcc.length;
  const problems = {
    noRecipient: to.length === 0,
    invalid: [...to, ...cc, ...bcc].some((r) => !r.valid),
    tooMany: recipients > MAIL_SEND_LIMITS.recipients,
    subject: subject.trim().length > MAIL_SEND_LIMITS.subjectChars,
    text: text.length > MAIL_SEND_LIMITS.textChars,
    files: files.length > MAIL_SEND_LIMITS.files || totalBytes > MAIL_SEND_LIMITS.attachmentBytes,
  };
  const blocked = Object.values(problems).some(Boolean);
  const dirty =
    JSON.stringify([to, cc, bcc, subject, text]) !== JSON.stringify([initial.to, initial.cc, initial.bcc, initial.subject, initial.text]) || files.length > 0;

  const doSend = () => {
    const payload: MailSendInput = {
      clientId,
      mode: spec.mode as MailSendMode,
      to: to.map(sendRecipient),
      cc: cc.map(sendRecipient),
      bcc: bcc.map(sendRecipient),
      subject: subject.trim(),
      text,
      ...(spec.source ? { source: { folderId: spec.source.folderId, uidValidity: spec.source.uidValidity, uid: spec.source.uid } } : {}),
    };
    send.mutate({ accountId, payload, files });
  };

  const submit = () => {
    setTouched(true);
    if (blocked) return;
    if (uncertain) setAskAgain(true);
    else doSend();
  };

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (chosen.length > 0) edited(setFiles)([...files, ...chosen]);
  };

  const errorText = send.error && !isUncertain(send.error) ? mailErrorMessage(t, send.error) : undefined;
  const title = t(`mail.compose.title.${spec.mode}`);

  return (
    <>
      <FormDialog
        open
        title={title}
        submitLabel={t("mail.compose.send")}
        loading={send.isPending}
        dirty={dirty}
        maxWidth="md"
        error={errorText}
        onSubmit={submit}
        onClose={onClose}
      >
        {send.isPending && <Alert severity="info" role="status">{t("mail.compose.sending")}</Alert>}
        {uncertain && <Alert severity="warning">{t("mail.compose.uncertain")}</Alert>}
        {fixedAccount || accounts.length < 2 ? (
          <TextField label={t("mail.compose.from")} value={account.address} disabled fullWidth slotProps={{ htmlInput: { readOnly: true } }} />
        ) : (
          <TextField select label={t("mail.compose.from")} value={accountId} onChange={(e) => edited(setAccountId)(e.target.value)} fullWidth>
            {accounts.map((a) => (
              <MenuItem key={a.id} value={a.id} disabled={a.status !== "active"} sx={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>
                {a.address}
              </MenuItem>
            ))}
          </TextField>
        )}
        <RecipientField label={t("mail.compose.to")} value={to} onChange={edited(setTo)} autoFocus={spec.mode === "new"} />
        {touched && problems.noRecipient && <Typography variant="caption" color="error">{t("mail.compose.noRecipient")}</Typography>}
        {!showCc && (
          <Box>
            <Button size="small" onClick={() => setShowCc(true)}>
              {t("mail.compose.showCc")}
            </Button>
          </Box>
        )}
        {showCc && (
          <>
            <RecipientField label={t("mail.compose.cc")} value={cc} onChange={edited(setCc)} />
            <RecipientField label={t("mail.compose.bcc")} value={bcc} onChange={edited(setBcc)} />
          </>
        )}
        {problems.tooMany && <Typography variant="caption" color="error">{t("mail.compose.tooManyRecipients", { max: MAIL_SEND_LIMITS.recipients })}</Typography>}
        <TextField
          label={t("mail.compose.subject")}
          value={subject}
          onChange={(e) => edited(setSubject)(e.target.value)}
          error={problems.subject}
          helperText={problems.subject ? t("mail.compose.subjectTooLong", { max: MAIL_SEND_LIMITS.subjectChars }) : undefined}
          fullWidth
        />
        <TextField
          label={t("mail.compose.body")}
          value={text}
          onChange={(e) => edited(setText)(e.target.value)}
          error={problems.text}
          helperText={problems.text ? t("mail.compose.textTooLong", { max: MAIL_SEND_LIMITS.textChars.toLocaleString(i18n.language) }) : t("mail.compose.plainText")}
          multiline
          minRows={8}
          fullWidth
          autoFocus={spec.mode !== "new"}
          inputRef={body}
        />
        <Box sx={{ display: "grid", gap: 1 }}>
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
            <Button variant="outlined" startIcon={<AttachFileIcon />} onClick={() => picker.current?.click()}>
              {t("mail.compose.attach")}
            </Button>
            <input ref={picker} type="file" multiple hidden onChange={pick} aria-label={t("mail.compose.attach")} data-testid="mail-attach" />
            <Typography variant="caption" color={problems.files ? "error" : "text.secondary"} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
              {t("mail.compose.attachmentLimits", {
                files: files.length,
                maxFiles: MAIL_SEND_LIMITS.files,
                size: fileSize(totalBytes, i18n.language),
                maxSize: fileSize(MAIL_SEND_LIMITS.attachmentBytes, i18n.language),
              })}
            </Typography>
          </Box>
          {files.length > 0 && (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              {files.map((f, index) => (
                <Chip
                  key={`${f.name}-${index}`}
                  label={`${f.name} (${fileSize(f.size, i18n.language)})`}
                  onDelete={() => edited(setFiles)(files.filter((_, i) => i !== index))}
                  sx={{ maxWidth: "100%", "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere" } }}
                />
              ))}
            </Box>
          )}
        </Box>
      </FormDialog>
      <ConfirmDialog
        open={askAgain}
        title={t("mail.compose.sendAgainTitle")}
        message={t("mail.compose.sendAgainMessage")}
        confirmLabel={t("mail.compose.sendAgain")}
        onConfirm={() => {
          setAskAgain(false);
          doSend();
        }}
        onClose={() => setAskAgain(false)}
      />
    </>
  );
}
