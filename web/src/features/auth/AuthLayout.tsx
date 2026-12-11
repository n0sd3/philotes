import { Box, Paper, Stack, Typography } from "@mui/material";
import type { FormEvent, ReactNode } from "react";

/** Centered card for the screens shown before sign-in. */
export function AuthLayout({ title, intro, onSubmit, children }: {
  title: string;
  intro?: string;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", p: 2 }}>
      <Paper variant="outlined" sx={{ width: "100%", maxWidth: 420, p: { xs: 3, sm: 4 } }}>
        <Typography variant="h6" component="p" color="primary" sx={{ mb: 1 }}>
          Philotes
        </Typography>
        <Typography variant="h5" component="h1">
          {title}
        </Typography>
        {intro && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {intro}
          </Typography>
        )}
        <Stack component="form" noValidate onSubmit={submit} spacing={2} sx={{ mt: 3 }}>
          {children}
        </Stack>
      </Paper>
    </Box>
  );
}
