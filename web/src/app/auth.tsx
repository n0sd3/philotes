// Auth state lives in the TanStack Query cache: `useAuth()` reads it, pages update it with setQueryData.
import type { Account, SetupStatus } from "@philotes/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router";
import { api, ApiError } from "../api/client";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import { clearDrafts } from "../features/conversations/drafts";
import { resetOutbox } from "../features/conversations/outbox";

export const authKeys = {
  status: ["auth", "status"] as const,
  me: ["auth", "me"] as const,
  sessions: ["auth", "sessions"] as const,
};

export function useSetupStatus() {
  return useQuery({ queryKey: authKeys.status, queryFn: () => api.get<SetupStatus>("/setup/status"), staleTime: Infinity });
}

/** The signed-in owner, or null when signed out. */
export function useMe() {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: async () => {
      try {
        return await api.get<Account>("/auth/me");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 5 * 60 * 1000,
  });
}

/** The account's IANA timezone, for "today" and timestamps; undefined (browser) only while loading. */
export function useAccountTimeZone(): string | undefined {
  return useMe().data?.timezone;
}

export type AuthState =
  | { kind: "loading" }
  | { kind: "error"; error: unknown; retry: () => void }
  | { kind: "needsSetup" }
  | { kind: "signedOut" }
  | { kind: "signedIn"; account: Account };

export function useAuth(): AuthState {
  const status = useSetupStatus();
  const me = useMe();
  if (status.isError) return { kind: "error", error: status.error, retry: () => void status.refetch() };
  if (status.isPending) return { kind: "loading" };
  if (status.data.needsSetup) return { kind: "needsSetup" };
  if (me.isError) return { kind: "error", error: me.error, retry: () => void me.refetch() };
  if (me.isPending) return { kind: "loading" };
  return me.data ? { kind: "signedIn", account: me.data } : { kind: "signedOut" };
}

/** Layout route guarding the app: /setup while no account exists, /login when signed out. */
export function RequireOwner() {
  const auth = useAuth();
  const location = useLocation();
  switch (auth.kind) {
    case "loading":
      return <LoadingState />;
    case "error":
      return <ErrorState error={auth.error} onRetry={auth.retry} />;
    case "needsSetup":
      return <Navigate to="/setup" replace />;
    case "signedOut":
      return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
    case "signedIn":
      return <Outlet />;
  }
}

export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: () => api.post("/auth/logout"),
    onSettled: () => {
      // Nothing of the owner stays behind on a shared computer: cached data, unsent texts and drafts.
      resetOutbox();
      clearDrafts();
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
      queryClient.setQueryData(authKeys.me, null);
      void navigate("/login", { replace: true });
    },
  });
}
