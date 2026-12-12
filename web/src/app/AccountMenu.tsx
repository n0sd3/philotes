import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import { Box, IconButton, Menu, MenuItem, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useMe, useSignOut } from "./auth";

export function AccountMenu() {
  const { t } = useTranslation();
  const { data: account } = useMe();
  const signOut = useSignOut();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  return (
    <>
      <IconButton aria-label={t("common.account")} onClick={(e) => setAnchor(e.currentTarget)}>
        <AccountCircleIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close}>
        {/* Who is signed in: plain text, not a disabled item (MUI fades those to 38 %), wrapping long addresses. */}
        <Box component="li" role="presentation" sx={{ px: 1.5, py: 1, maxWidth: "320px", overflowWrap: "anywhere" }}>
          <Typography variant="body1">{account?.displayName}</Typography>
          <Typography variant="body2" color="text.secondary">
            {account?.email}
          </Typography>
        </Box>
        <MenuItem component={Link} to="/settings" onClick={close}>
          {t("settings.title")}
        </MenuItem>
        <MenuItem
          onClick={() => {
            close();
            signOut.mutate();
          }}
        >
          {t("auth.signOut")}
        </MenuItem>
      </Menu>
    </>
  );
}
