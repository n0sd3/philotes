import { Button } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { EmptyState } from "../components/EmptyState";
import { MainContainer } from "../components/MainContainer";
import { Title } from "../components/Title";

export default function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <MainContainer>
      <Title>{t("common.notFound")}</Title>
      <EmptyState
        title={t("common.notFound")}
        action={
          <Button variant="outlined" component={Link} to="/">
            {t("today.title")}
          </Button>
        }
      />
    </MainContainer>
  );
}
