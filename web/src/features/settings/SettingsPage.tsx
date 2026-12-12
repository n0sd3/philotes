import { Paper, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMe } from "../../app/auth";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import RelationshipTypesSettings from "../relationships/SettingsSection";
import { PasswordForm } from "./PasswordForm";
import { ProfileForm } from "./ProfileForm";
import { SessionsList } from "./SessionsList";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper component="section" sx={{ p: { xs: 2, sm: 3 } }}>
      <Typography variant="h6" component="h2" sx={{ mb: 2 }}>
        {title}
      </Typography>
      {children}
    </Paper>
  );
}

export default function SettingsPage() {
  const { t } = useTranslation();
  const { data: account } = useMe();
  return (
    <MainContainer>
      <PageHeader title={t("settings.title")} />
      <Stack spacing={3} sx={{ maxWidth: "720px" }}>
        <Section title={t("settings.profile.title")}>{account ? <ProfileForm account={account} /> : <LoadingState />}</Section>
        <Section title={t("settings.password.title")}>
          <PasswordForm />
        </Section>
        <Section title={t("settings.sessions.title")}>
          <SessionsList />
        </Section>
        <RelationshipTypesSettings />
      </Stack>
    </MainContainer>
  );
}
