import { Paper, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { useMe } from "../../app/auth";
import { LoadingState } from "../../components/LoadingState";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import AiSection from "../ai/AiSection";
import ComponentsSection from "../components/ComponentsSection";
import RelationshipTypesSettings from "../relationships/SettingsSection";
import { PasswordForm } from "./PasswordForm";
import { ProfileForm } from "./ProfileForm";
import { SessionsList } from "./SessionsList";
import SystemSection from "../system/SystemSection";

function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <Paper component="section" id={id} sx={{ p: { xs: 2, sm: 3 } }}>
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
  const { hash } = useLocation();
  // "/settings#components": bring the section into view once the page exists.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView?.();
  }, [hash]);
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
        <Section id="ai" title={t("ai.title")}>
          <AiSection />
        </Section>
        <Section id="components" title={t("components.title")}>
          <ComponentsSection />
        </Section>
        <Section id="system" title={t("system.title")}>
          <SystemSection />
        </Section>
      </Stack>
    </MainContainer>
  );
}
