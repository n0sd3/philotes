import { CssBaseline, ThemeProvider } from "@mui/material";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { vi } from "vitest";
import { createAppTheme } from "../theme/createTheme";

/**
 * Renders a page inside the app providers: `path` is the route pattern, `url` the address it starts on
 * (e.g. `renderPage(<Page />, "/people/:id", "/people/123?tab=x")`). Other paths render their name, to assert navigation.
 */
export function renderPage(element: ReactElement, path = "/", url = path) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path, element },
      { path: "*", Component: NavigatedTo },
    ],
    { initialEntries: [url] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider theme={createAppTheme("light")}>
        <CssBaseline />
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return { router, queryClient };
}

function NavigatedTo() {
  return <p>navigated:{useLocation().pathname}</p>;
}

type Route = { method?: string; path: string; status?: number; body?: unknown };

/** Stubs fetch with canned API answers; returns the mock to inspect calls. Unmatched calls answer 404. */
export function mockApi(routes: Route[]) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const route = routes.find((r) => (r.method ?? "GET") === method && url === `/api/v1${r.path}`);
    const status = route?.status ?? (route ? 200 : 404);
    const body = route ? route.body : { error: { code: "NOT_FOUND", message: "not mocked" } };
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
