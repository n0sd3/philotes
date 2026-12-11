import { createTheme } from "@mui/material";

/** The only place colours are defined; screens use theme tokens (`text.secondary`, `primary.main`...). */
export function createAppTheme(mode: "light" | "dark") {
  return createTheme({
    palette: { mode },
    shape: { borderRadius: 8 },
  });
}
