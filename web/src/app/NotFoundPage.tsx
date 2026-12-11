import { Button } from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { EmptyState } from "../components/EmptyState";

export default function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <EmptyState
      title={t("common.notFound")}
      action={
        <Button component={Link} to="/">
          {t("today.title")}
        </Button>
      }
    />
  );
}
