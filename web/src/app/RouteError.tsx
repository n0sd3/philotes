import { Box } from "@mui/material";
import { useRouteError } from "react-router";
import { ErrorState } from "../components/ErrorState";

/** Route error boundary, e.g. a lazy page that failed to load after an update: retry reloads the app. */
export default function RouteError() {
  const error = useRouteError();
  return (
    <Box sx={{ p: 3 }}>
      <ErrorState error={error} onRetry={() => window.location.reload()} />
    </Box>
  );
}
