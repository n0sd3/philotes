import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import { IconButton, ListItemText, Menu, MenuItem } from "@mui/material";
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
        <MenuItem disabled>
          <ListItemText primary={account?.displayName} secondary={account?.email} />
        </MenuItem>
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
