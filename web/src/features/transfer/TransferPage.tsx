import { Stack } from "@mui/material";
import { useTranslation } from "react-i18next";
import { MainContainer } from "../../components/MainContainer";
import { PageHeader } from "../../components/PageHeader";
import { ContactsImportSection } from "../icloud/ContactsImportSection";
import { ExportSection } from "./ExportSection";
import { ImportSection } from "./ImportSection";

/** Import (vCard or backup, with a preview) and export (vCard, or the full JSON backup). */
export default function TransferPage() {
  const { t } = useTranslation();
  return (
    <MainContainer>
      <PageHeader title={t("transfer.title")} />
      <Stack spacing={4}>
        <ImportSection />
        <ContactsImportSection />
        <ExportSection />
      </Stack>
    </MainContainer>
  );
}
