import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { MAIL_INBOX_FOLDER_ID, mailFolderIdSchema, mailUidSchema, mailUidValiditySchema, type MailAccount } from "@philotes/shared";
import { Alert, Box, Button, Drawer, Fab, MenuItem, Snackbar, TextField, useMediaQuery, type Theme } from "@mui/material";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { useNavSurface } from "../../app/navigation";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { Title } from "../../components/Title";
import tokens from "../../theme/tokens.json";
import { AccountDialog } from "./AccountDialog";
import { mailKeys, useMailAccounts, useMailFolders, useTestAccount } from "./api";
import { Composer } from "./Composer";
import { isAccountProblem, mailErrorMessage } from "./errors";
import { FolderPane } from "./FolderPane";
import { LoginTestResult } from "./LoginTestResult";
import { MailList } from "./MailList";
import { mailPath } from "./paths";
import { Reader } from "./Reader";
import type { ComposeSpec, MailCtx, Notice } from "./types";

const { pillHeight, pillMargin } = tokens.nav;
/** Above the floating pill of the phone navigation. */
const ABOVE_PILL = `calc(${pillHeight + pillMargin + 16}px + env(safe-area-inset-bottom))`;
const FOLDER_PANE = "220px";
const LIST_PANE = "360px";

const column = { minHeight: 0, display: "flex", flexDirection: "column" } as const;

/** An account the provider refused: nothing is fetched until the owner fixes or retests it. */
function AccountProblem({ account, accounts, onAccount }: { account: MailAccount; accounts: MailAccount[]; onAccount: (id: string) => void }) {
  const { t } = useTranslation();
  const test = useTestAccount();
  const [updating, setUpdating] = useState(false);
  const reason = account.lastErrorCode === "SECRET_UNREADABLE" ? t("mail.problem.unreadable") : t("mail.problem.refused", { address: account.address });
  return (
    <MainContainer>
      <Title>{t("mail.title")}</Title>
      {accounts.length > 1 && (
        <TextField select fullWidth label={t("mail.accounts.switch")} value={account.id} onChange={(e) => onAccount(e.target.value)} sx={{ mb: 2, maxWidth: "420px" }}>
          {accounts.map((a) => (
            <MenuItem key={a.id} value={a.id} sx={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>
              {a.address}
            </MenuItem>
          ))}
        </TextField>
      )}
      <Alert
        severity="warning"
        action={
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            <Button color="inherit" size="small" onClick={() => setUpdating(true)}>
              {t("mail.problem.update")}
            </Button>
            <Button color="inherit" size="small" loading={test.isPending} onClick={() => test.mutate(account.id)}>
              {t("mail.problem.test")}
            </Button>
          </Box>
        }
      >
        {reason} {t("mail.problem.todo")}
      </Alert>
      {test.isError && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {mailErrorMessage(t, test.error)}
        </Alert>
      )}
      {test.data && (
        <Box sx={{ mt: 2 }}>
          <LoginTestResult test={test.data} />
        </Box>
      )}
      {updating && <AccountDialog mode="password" account={account} onClose={() => setUpdating(false)} />}
    </MainContainer>
  );
}

function MailView({ account, accounts }: { account: MailAccount; accounts: MailAccount[] }) {
  const { t } = useTranslation();
  const params = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useSearchParams();
  const narrow = useNavSurface() === "pill";
  const wideFolders = useMediaQuery((theme: Theme) => theme.breakpoints.up("lg"), { noSsr: true });
  const blocked = account.status !== "active";
  const folderId = params.folderId ?? MAIL_INBOX_FOLDER_ID;
  const uidValidity = mailUidValiditySchema.safeParse(params.uidValidity);
  const uid = mailUidSchema.safeParse(params.uid);
  const open = uidValidity.success && uid.success ? { uidValidity: uidValidity.data, uid: uid.data } : null;
  const q = search.get("q") ?? "";
  const folders = useMailFolders(account.id, !blocked);
  const folderList = folders.data?.items ?? [];
  const [drawer, setDrawer] = useState(false);
  const [compose, setCompose] = useState<ComposeSpec | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [changed, setChanged] = useState(false);

  // A refusal learned from any answer (folders, list, reader, actions, send): the account list says what state the account is in now.
  useEffect(() => {
    const refresh = (error: unknown) => isAccountProblem(error) && void queryClient.invalidateQueries({ queryKey: mailKeys.accounts });
    const stopQueries = queryClient.getQueryCache().subscribe((event) => event.type === "updated" && event.action.type === "error" && refresh(event.action.error));
    const stopMutations = queryClient.getMutationCache().subscribe((event) => event.type === "updated" && event.action.type === "error" && refresh(event.action.error));
    return () => {
      stopQueries();
      stopMutations();
    };
  }, [queryClient]);
  useEffect(() => setChanged(false), [folderId, account.id]);

  const toFolder = (message?: { uidValidity: string; uid: number }) => mailPath(account.id, folderId, message, q);
  const ctx: MailCtx = {
    account,
    accounts,
    folders: folderList,
    folderId,
    folder: folderList.find((f) => f.id === folderId),
    narrow,
    q,
    compose: setCompose,
    notify: setNotice,
    leave: () => navigate(toFolder()),
    onUidValidityChanged: () => {
      setChanged(true);
      queryClient.removeQueries({ queryKey: ["mail", "message", account.id, folderId] });
      void queryClient.invalidateQueries({ queryKey: mailKeys.folders(account.id) });
      void queryClient.invalidateQueries({ queryKey: ["mail", "list", account.id] });
      if (open) navigate(toFolder(), { replace: true });
    },
  };
  const switchAccount = (id: string) => navigate(mailPath(id));
  const onSearch = (value: string) =>
    setSearch((old) => {
      const next = new URLSearchParams(old);
      if (value) next.set("q", value);
      else next.delete("q");
      return next;
    }, { replace: true });

  if (blocked) return <AccountProblem account={account} accounts={accounts} onAccount={switchAccount} />;

  const folderPane = (inDrawer: boolean) => (
    <FolderPane
      accounts={accounts}
      account={account}
      folders={folders.data?.items}
      loading={folders.isPending}
      error={folders.error}
      onRetry={() => void folders.refetch()}
      folderId={folderId}
      onAccount={switchAccount}
      onCompose={() => {
        setDrawer(false);
        setCompose({ mode: "new", account });
      }}
      onNavigate={inDrawer ? () => setDrawer(false) : undefined}
    />
  );
  const list = (
    <MainContainer>
      <Title>{t("mail.title")}</Title>
      {changed && (
        <Alert severity="info" onClose={() => setChanged(false)} sx={{ mb: 2 }}>
          {t("mail.errors.MAIL_UIDVALIDITY_CHANGED")}
        </Alert>
      )}
      <MailList ctx={ctx} selectedUid={open?.uid} onSearch={onSearch} onOpenFolders={wideFolders ? undefined : () => setDrawer(true)} />
    </MainContainer>
  );
  const reader = open && (
    <MainContainer>
      {narrow && <Title>{t("mail.title")}</Title>}
      <Reader key={`${folderId}:${open.uidValidity}:${open.uid}`} ctx={ctx} uidValidity={open.uidValidity} uid={open.uid} onBack={narrow ? ctx.leave : undefined} />
    </MainContainer>
  );

  // Shown wherever the folder pane (which holds the "Write" button) is behind the drawer.
  const composeFab = (bottom: string) => (
    <Fab
      color="primary"
      aria-label={t("mail.compose.write")}
      onClick={() => setCompose({ mode: "new", account })}
      // 44px touch target below 600px.
      sx={{ position: "fixed", right: "16px", bottom, width: "44px", height: "44px", minHeight: "44px" }}
    >
      <EditOutlinedIcon />
    </Fab>
  );

  return (
    <>
      {narrow ? (
        reader || (
          <>
            {list}
            {composeFab(ABOVE_PILL)}
          </>
        )
      ) : (
        <Box sx={{ flex: 1, minHeight: 0, display: "flex" }}>
          {wideFolders && (
            <Box sx={{ ...column, width: FOLDER_PANE, maxWidth: "100%", flexShrink: 0 }}>
              <MainContainer>{folderPane(false)}</MainContainer>
            </Box>
          )}
          <Box sx={{ ...column, width: LIST_PANE, maxWidth: "45%", flexShrink: 0 }}>{list}</Box>
          <Box sx={{ ...column, flex: 1, minWidth: 0, bgcolor: "background.default" }}>{reader || <EmptyState title={t("mail.reader.pick")} />}</Box>
          {!wideFolders && composeFab("16px")}
        </Box>
      )}
      <Drawer anchor="left" open={drawer && !wideFolders} onClose={() => setDrawer(false)} slotProps={{ paper: { "aria-label": t("mail.folders.label"), sx: { width: "280px", maxWidth: "85vw", p: 2 } } }}>
        {folderPane(true)}
      </Drawer>
      {compose && (
        <Composer
          spec={compose}
          accounts={accounts}
          onClose={() => setCompose(null)}
          onSent={(result) => {
            setCompose(null);
            setNotice(
              result.rejected.length > 0
                ? { severity: "warning", text: t("mail.notice.sentRejected", { addresses: result.rejected.join(", ") }) }
                : { severity: "success", text: t("mail.notice.sent") },
            );
          }}
        />
      )}
      <Snackbar
        open={notice !== null}
        autoHideDuration={8000}
        onClose={(_, reason) => reason !== "clickaway" && setNotice(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        sx={narrow ? { bottom: ABOVE_PILL } : undefined}
      >
        {notice ? (
          <Alert severity={notice.severity} onClose={() => setNotice(null)} sx={{ width: "100%" }}>
            {notice.text}
          </Alert>
        ) : undefined}
      </Snackbar>
    </>
  );
}

/** /email, /email/:accountId, /email/:accountId/:folderId and /email/:accountId/:folderId/:uidValidity/:uid. */
export default function MailPage() {
  const { t } = useTranslation();
  const { accountId, folderId } = useParams();
  const accounts = useMailAccounts();
  const [adding, setAdding] = useState(false);

  if (accounts.isPending) {
    return (
      <MainContainer>
        <Title>{t("mail.title")}</Title>
        <LoadingState />
      </MainContainer>
    );
  }
  if (accounts.isError) {
    return (
      <MainContainer>
        <Title>{t("mail.title")}</Title>
        <ErrorState error={accounts.error} message={mailErrorMessage(t, accounts.error)} onRetry={() => void accounts.refetch()} />
      </MainContainer>
    );
  }
  const { items, providers } = accounts.data;
  if (items.length === 0) {
    return (
      <MainContainer>
        <Title>{t("mail.title")}</Title>
        <EmptyState
          title={t("mail.noAccount.title")}
          description={t("mail.noAccount.description")}
          action={
            <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 1 }}>
              <Button variant="contained" onClick={() => setAdding(true)} disabled={providers.length === 0}>
                {t("mail.accounts.add")}
              </Button>
              <Button variant="outlined" component={RouterLink} to="/connections">
                {t("mail.noAccount.connections")}
              </Button>
            </Box>
          }
        />
        {adding && <AccountDialog mode="add" providers={providers} onClose={() => setAdding(false)} />}
      </MainContainer>
    );
  }
  const account = items.find((a) => a.id === accountId);
  if (!accountId) return <Navigate to={mailPath(items[0]!.id)} replace />;
  if (!account) return <Navigate to="/email" replace />;
  if (!folderId || !mailFolderIdSchema.safeParse(folderId).success) return <Navigate to={mailPath(account.id)} replace />;
  return <MailView key={account.id} account={account} accounts={items} />;
}
