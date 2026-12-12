import { IconButton, type IconButtonProps } from "@mui/material";
import tokens from "../theme/tokens.json";

const target = `${tokens.control.touchTarget}px`;

/** Icon action of a list or table row: a 44px target on every screen, the icon at the small size. */
export function RowActionIconButton({ sx, ...props }: IconButtonProps) {
  return <IconButton size="small" {...props} sx={[{ minWidth: target, minHeight: target }, ...(Array.isArray(sx) ? sx : [sx])]} />;
}
