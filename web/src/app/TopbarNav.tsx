import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { Box, ButtonBase, ListItemIcon, ListItemText, Menu, MenuItem, useMediaQuery } from "@mui/material";
import type { Theme } from "@mui/material/styles";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { isActivePath, TOPBAR_ICONS, TOPBAR_WIDE, topbarItems } from "./navigation";

// Rendered inside the top bar's dark theme: palette values here are the dark ones in both modes.
const linkSx = (theme: Theme) => ({
  display: "inline-flex",
  alignItems: "center",
  gap: 0.75,
  flexShrink: 0,
  minHeight: "44px",
  px: 1,
  borderRadius: `${theme.shape.borderRadius}px`,
  ...theme.typography.button,
  whiteSpace: "nowrap",
  color: theme.palette.text.secondary,
  "&:hover": { bgcolor: theme.palette.action.hover, color: theme.palette.text.primary },
  "&[aria-current='page']": { bgcolor: theme.palette.action.selected, color: theme.palette.text.primary },
  // The link fills the bar's height: a ring outside it would lose its top and bottom edges.
  "&.Mui-focusVisible": { outlineOffset: "-2px" },
  // MUI's "small" icon size: the nav icons are shared ReactNodes, so the size is set here.
  "& svg": { fontSize: "1.25rem" },
  [`@media (min-width:${TOPBAR_ICONS}px)`]: { px: 1.5 },
  // Narrower than that, the seven labels fit only without their icons (a badge on an icon stays, beside the label).
  [`@media (max-width:${TOPBAR_ICONS - 0.05}px)`]: { "& svg:not(.ph-keep)": { display: "none" } },
});

/** Desktop links (pages marked "topbar", fewer below TOPBAR_WIDE) and a "more" menu with every other page. */
export function TopbarNav() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { links: pinned, more: rest } = topbarItems(useMediaQuery(`(min-width:${TOPBAR_WIDE}px)`, { noSsr: true }));
  const restActive = rest.some((item) => isActivePath(pathname, item.to));

  return (
    <Box component="nav" aria-label={t("common.nav.label")} sx={{ display: "flex", alignItems: "center", gap: 0.5, minWidth: 0 }}>
      {pinned.map((item) => {
        const active = isActivePath(pathname, item.to);
        return (
          <ButtonBase key={item.to} component={Link} to={item.to} aria-current={active ? "page" : undefined} sx={linkSx}>
            {item.icon}
            {t(item.labelKey)}
          </ButtonBase>
        );
      })}
      <ButtonBase
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-current={restActive ? "page" : undefined}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={linkSx}
      >
        {t("common.nav.more")}
        <ExpandMoreIcon className="ph-keep" />
      </ButtonBase>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        {rest.map((item) => (
          <MenuItem
            key={item.to}
            component={Link}
            to={item.to}
            selected={isActivePath(pathname, item.to)}
            onClick={() => setAnchor(null)}
          >
            <ListItemIcon>{item.icon}</ListItemIcon>
            <ListItemText primary={t(item.labelKey)} />
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );
}
