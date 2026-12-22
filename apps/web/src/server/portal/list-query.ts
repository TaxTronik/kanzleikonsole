import { firstListParam, parseListPage, clampListPage, searchTerm } from '@/lib/list-page';

export const PORTAL_LIST_PAGE_SIZE = 25;
export const PORTAL_LIST_QUERY_MAX_LENGTH = 120;

type SearchParam = string | string[] | undefined;

export { firstListParam as firstPortalSearchParam, parseListPage as parsePortalListPage };

export function normalizePortalListQuery(value: SearchParam): string {
  return searchTerm(value, PORTAL_LIST_QUERY_MAX_LENGTH);
}

export function clampPortalListPage(page: number, totalCount: number): number {
  return clampListPage(page, totalCount, PORTAL_LIST_PAGE_SIZE);
}
