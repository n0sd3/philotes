import type { ListParams, ListResult } from "@philotes/shared";

/** Runs the page query and the count in parallel and returns the `{ items, total }` list shape. */
export async function paginate<T>(
  params: ListParams,
  rows: (page: ListParams) => Promise<T[]>,
  total: () => Promise<number>,
): Promise<ListResult<T>> {
  const [items, count] = await Promise.all([rows(params), total()]);
  return { items, total: count };
}
