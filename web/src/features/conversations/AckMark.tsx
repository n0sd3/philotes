import AccessTimeIcon from "@mui/icons-material/AccessTime";
import DoneAllIcon from "@mui/icons-material/DoneAll";
import DoneIcon from "@mui/icons-material/Done";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlined";
import { MESSAGE_ACK } from "@philotes/shared";
import { Box } from "@mui/material";
import { useTranslation } from "react-i18next";

/** Delivery mark of our own messages. */
export function AckMark({ ack }: { ack: number }) {
  const { t } = useTranslation();
  const label = t(`conversations.ack.${ack < 0 ? "failed" : Math.min(ack, MESSAGE_ACK.played)}`);
  const sx = { fontSize: "1rem", verticalAlign: "middle" };
  const icon =
    ack < 0 ? (
      <ErrorOutlineIcon color="error" sx={sx} />
    ) : ack === MESSAGE_ACK.pending ? (
      <AccessTimeIcon sx={sx} />
    ) : ack < MESSAGE_ACK.delivered ? (
      <DoneIcon sx={sx} />
    ) : (
      <DoneAllIcon sx={{ ...sx, ...(ack >= MESSAGE_ACK.read && { color: "brand.text" }) }} />
    );
  return (
    <Box component="span" role="img" aria-label={label} title={label} sx={{ display: "inline-flex" }}>
      {icon}
    </Box>
  );
}
