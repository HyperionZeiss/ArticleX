export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

export function parsePagination(query: Record<string, unknown>): PaginationParams {
  const pageValue = Number(query.page ?? 1);
  const limitValue = Number(query.limit ?? 10);

  const page = Number.isNaN(pageValue) ? 1 : Math.max(1, pageValue);
  const limit = Number.isNaN(limitValue) ? 10 : Math.min(50, Math.max(1, limitValue));

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

export function buildPaginationMeta(
  pagination: PaginationParams,
  totalItems: number,
): PaginationMeta {
  return {
    page: pagination.page,
    limit: pagination.limit,
    totalItems,
    totalPages: Math.max(1, Math.ceil(totalItems / pagination.limit)),
  };
}
