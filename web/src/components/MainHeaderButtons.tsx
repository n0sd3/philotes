import { Box } from "@mui/material";
import type { ReactNode } from "react";

/**
 * The controls of a page header, in this order: search, filters, outlined buttons, the primary contained button
 * last. They wrap instead of overflowing. With `searchFirst`, the first child (the search field) grows and, below
 * 600px, takes a line of its own; the last control then sits on the right.
 */
export function MainHeaderButtons({ children, searchFirst = false }: { children: ReactNode; searchFirst?: boolean }) {
  return (
    <Box
      sx={(theme) => ({
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 1,
        ml: "auto",
        // ":not(* + *)" is the first child, without the selector emotion warns about.
        ...(searchFirst && {
          flex: "1 1 auto",
          "& > :not(* + *)": { flex: "1 1 240px" },
          [theme.breakpoints.down("sm")]: {
            justifyContent: "flex-start",
            "& > :not(* + *)": { flexBasis: "100%" },
            "& > :last-child": { ml: "auto" },
          },
        }),
      })}
    >
      {children}
    </Box>
  );
}
