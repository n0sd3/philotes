import { Box, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { MainHeader } from "./MainHeader";
import { MainHeaderButtons } from "./MainHeaderButtons";
import { Title } from "./Title";

type Props = {
  title: string;
  subtitle?: string;
  /** Header controls, in order: search, filters, outlined buttons, primary contained button last. */
  actions?: ReactNode;
  /** Show the title (it is screen-reader only otherwise): for pages whose title is their subject. */
  keepVisible?: boolean;
  /** The first action is a search field: it grows, and takes its own line below 600px. */
  searchFirst?: boolean;
};

/** The header of a page: MainHeader with the Title, an optional subtitle and the MainHeaderButtons. */
export function PageHeader({ title, subtitle, actions, keepVisible = false, searchFirst = false }: Props) {
  // A hidden title alone must not leave an empty row.
  if (!subtitle && !actions && !keepVisible) return <Title>{title}</Title>;
  return (
    <MainHeader>
      {keepVisible || subtitle ? (
        <Box sx={{ flex: "1 1 auto" }}>
          <Title keepVisible={keepVisible}>{title}</Title>
          {subtitle && (
            <Typography variant="body2" color="text.secondary">
              {subtitle}
            </Typography>
          )}
        </Box>
      ) : (
        <Title>{title}</Title>
      )}
      {actions && <MainHeaderButtons searchFirst={searchFirst}>{actions}</MainHeaderButtons>}
    </MainHeader>
  );
}
