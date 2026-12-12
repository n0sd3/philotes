import { Typography } from "@mui/material";
import type { ReactNode } from "react";

/**
 * The page's h1. It is visually hidden (read by screen readers, kept for the document outline) unless
 * `keepVisible`: on a page whose title is its subject, like a person's name.
 */
export function Title({ children, keepVisible = false }: { children: ReactNode; keepVisible?: boolean }) {
  return keepVisible ? (
    <Typography variant="h2" component="h1" sx={{ overflowWrap: "anywhere" }}>
      {children}
    </Typography>
  ) : (
    <Typography component="h1" className="ph-visually-hidden">
      {children}
    </Typography>
  );
}
