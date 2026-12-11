import type {
  ListResult,
  Relationship,
  RelationshipCreateInput,
  RelationshipType,
  RelationshipTypeCreateInput,
  RelationshipUpdateInput,
} from "@philotes/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { api } from "../../api/client";

export const relationshipKeys = {
  all: ["relationships"] as const,
  types: ["relationships", "types"] as const,
  person: (personId: string) => ["relationships", "person", personId] as const,
};

/** System types are translated by key; custom types carry their own name. */
export function relationshipTypeLabel(t: TFunction, type: Pick<RelationshipType, "key" | "name">): string {
  return type.key ? t(`relationships.systemTypes.${type.key}`, { defaultValue: type.key }) : (type.name ?? "");
}

// shortcut: no paging; the server returns every type and every edge of a person, which stay in the dozens.
export function useRelationshipTypes() {
  return useQuery({
    queryKey: relationshipKeys.types,
    queryFn: () => api.get<ListResult<RelationshipType>>("/relationship-types"),
  });
}

export function usePersonRelationships(personId: string) {
  return useQuery({
    queryKey: relationshipKeys.person(personId),
    queryFn: () => api.get<ListResult<Relationship>>(`/people/${personId}/relationships`),
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: relationshipKeys.all });
}

export function useCreateRelationship() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: (input: RelationshipCreateInput) => api.post<Relationship>("/relationships", input),
    onSuccess,
  });
}

export function useUpdateRelationship() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: RelationshipUpdateInput }) =>
      api.patch<Relationship>(`/relationships/${id}`, input),
    onSuccess,
  });
}

export function useDeleteRelationship() {
  const onSuccess = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.delete(`/relationships/${id}`), onSuccess });
}

export function useCreateRelationshipType() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: (input: RelationshipTypeCreateInput) => api.post<RelationshipType>("/relationship-types", input),
    onSuccess,
  });
}

export function useRenameRelationshipType() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.patch<RelationshipType>(`/relationship-types/${id}`, { name }),
    onSuccess,
  });
}

export function useDeleteRelationshipType() {
  const onSuccess = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.delete(`/relationship-types/${id}`), onSuccess });
}
