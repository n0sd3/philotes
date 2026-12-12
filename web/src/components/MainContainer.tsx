import { Box } from "@mui/material";
import type { ReactNode } from "react";
import tokens from "../theme/tokens.json";

const { pillHeight, pillMargin } = tokens.nav;

/**
 * The scroll owner of a page: it fills the space below the top bar and scrolls (never hides) what does not fit.
 * Below 900px it keeps room at the bottom for the floating navigation pill.
 */
export function MainContainer({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={(theme) => ({
        flex: 1,
        minHeight: 0,
        overflowY: "auto",
        px: { xs: 2, md: 3 },
        pt: { xs: 2, md: 3 },
        pb: { xs: `calc(${pillHeight + pillMargin + 16}px + max(${pillMargin}px, env(safe-area-inset-bottom)))`, md: 3 },
        scrollbarWidth: "thin",
        scrollbarColor: `${theme.palette.text.disabled} transparent`,
      })}
    >
      {children}
    </Box>
  );
}
