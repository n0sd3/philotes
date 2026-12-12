import { Box } from "@mui/material";

/**
 * The owner's colour for a calendar, as a 6 px mark. Like a group's colour it is user data, never text or fill;
 * a calendar without one gets the neutral disabled tone. Colour is never the only signal: the name travels with it.
 */
export function CalendarDot({ color }: { color: string | null | undefined }) {
  return <Box component="span" aria-hidden sx={{ display: "inline-block", flexShrink: 0, width: "6px", height: "6px", borderRadius: "50%", bgcolor: color ?? "action.disabled" }} />;
}
