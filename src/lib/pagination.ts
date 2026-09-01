export const DEFAULT_PAGE_SIZE = 50;

export function parsePositiveInt(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function paginationMeta(requestedPage: number, limit: number, total: number) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(Math.max(1, requestedPage), totalPages);
  return {
    page,
    limit,
    total,
    totalPages,
    skip: (page - 1) * limit,
  };
}
