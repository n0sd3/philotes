import { Box } from "@mui/material";
import type { ReactNode } from "react";

/** The header row of a page: title block on the left, controls (MainHeaderButtons) wrapping on the right. */
export function MainHeader({ children }: { children: ReactNode }) {
  return (
    <Box
      component="header"
      sx={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 2,
        mb: 2,
        "& > *": { minWidth: 0, overflowWrap: "anywhere" },
      }}
    >
      {children}
    </Box>
  );
}
