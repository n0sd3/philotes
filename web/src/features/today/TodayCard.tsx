import { Alert, Box, Link, Paper, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { Link as RouterLink } from "react-router";

type Props = {
  title: string;
  /** Shown when `empty` is true, instead of the rows. */
  emptyText: string;
  empty: boolean;
  /** Optional "see all" link in the card header. */
  more?: { to: string; label: string };
  /** A failed quick action, shown above the rows. */
  error?: string;
  children: ReactNode;
};

/** One block of the home screen: heading, optional link, list rows or an empty message. */
export function TodayCard({ title, emptyText, empty, more, error, children }: Props) {
  return (
    <Paper variant="outlined" component="section" sx={{ p: 2, minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 1, mb: 1 }}>
        <Typography variant="h6" component="h2">
          {title}
        </Typography>
        {more && (
          <Link component={RouterLink} to={more.to} variant="body2">
            {more.label}
          </Link>
        )}
      </Box>
      {error && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {error}
        </Alert>
      )}
      {empty ? (
        <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
          {emptyText}
        </Typography>
      ) : (
        <Box component="ul" sx={{ m: 0, p: 0, listStyle: "none" }}>
          {children}
        </Box>
      )}
    </Paper>
  );
}

/** A row of a card: text on the left (may wrap), an optional action on the right. */
export function TodayRow({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <Box component="li" sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.5, minWidth: 0 }}>
      <Box sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{children}</Box>
      {action}
    </Box>
  );
}
