/** Slice baris untuk `ResourceDataTable` manualPagination (client-side). */
export type TablePaginationState = {
  pageIndex: number
  pageSize: number
}

export function pageSlice<T>(
  rows: readonly T[],
  pagination: TablePaginationState,
): T[] {
  const size = Math.max(1, pagination.pageSize)
  const start = Math.max(0, pagination.pageIndex) * size
  return rows.slice(start, start + size)
}
