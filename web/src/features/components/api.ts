import type { ComponentId, ComponentsAnswer } from "@philotes/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, toQuery } from "../../api/client";

export const componentKeys = { all: ["components"] as const };

/** The catalog for this system. Events (`component`) refetch it; the interval is only a fallback while a job runs and the stream is down. */
export function useComponents() {
  return useQuery({
    queryKey: componentKeys.all,
    queryFn: () => api.get<ComponentsAnswer>("/components"),
    refetchInterval: (query) => (query.state.data?.items.some((i) => i.state === "installing" || i.state === "queued") ? 5000 : false),
  });
}

/** Every write answers with the whole catalog: it replaces the cache at once. */
export function useComponentWrites() {
  const queryClient = useQueryClient();
  const done = (answer: ComponentsAnswer) => {
    queryClient.setQueryData(componentKeys.all, answer);
    // A model installed or removed changes what serves each capability.
    void queryClient.invalidateQueries({ queryKey: ["ai"] });
  };
  return {
    install: useMutation({ mutationFn: (id: ComponentId) => api.post<ComponentsAnswer>(`/components/${id}/install`), onSuccess: done }),
    cancel: useMutation({ mutationFn: (id: ComponentId) => api.post<ComponentsAnswer>(`/components/${id}/cancel`), onSuccess: done }),
    remove: useMutation({
      mutationFn: ({ id, deleteData }: { id: ComponentId; deleteData: boolean }) =>
        api.delete<ComponentsAnswer>(`/components/${id}${toQuery({ deleteData: deleteData || undefined })}`),
      onSuccess: done,
    }),
  };
}
