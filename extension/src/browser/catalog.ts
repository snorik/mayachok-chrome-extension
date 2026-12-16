import { isRecord as record } from '../validation';
import type { Fund } from '../domain/fund';
import type { SiteRequest } from './site-operation';

interface Pagination {
  total: number;
  per_page: number;
  last_page: number;
  current_page: number;
  data: Record<string, unknown>[];
}

// Данные каталога существуют только в памяти текущей операции.
const ORIGIN = 'https://finmayak.com';
const MAX_PAGES = 100;

export async function fetchCatalog({ fetchPage = fetch, ensureSite, signal }: SiteRequest) {
  if (typeof ensureSite !== 'function') throw new Error('Не удалось проверить открытую страницу сайта.');
  const request = async (url: string, options: RequestInit) => {
    try {
      return await fetchPage(url, options);
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error('Каталог недоступен. Проверьте подключение и повторите попытку.');
    }
  };
  await ensureSite();
  const firstResponse = await request(`${ORIGIN}/funds`, { credentials: 'omit', cache: 'no-store', signal });
  if (!firstResponse.ok) throw new Error('Каталог недоступен.');
  const document = new DOMParser().parseFromString(await firstResponse.text(), 'text/html');
  let initial: unknown;
  try {
    initial = JSON.parse(document.querySelector('script[data-page]')?.textContent || '');
  } catch {
    throw new Error('Формат каталога изменился.');
  }
  if (
    !record(initial) ||
    initial.component !== 'funds/index' ||
    typeof initial.version !== 'string' ||
    !initial.version
  )
    throw new Error('Формат каталога изменился.');

  const first = record(initial.props) ? initial.props.funds : null;
  if (!validPagination(first, 1) || first.last_page > MAX_PAGES) throw new Error('Неполные данные каталога.');
  const all: Fund[] = [];
  const seen = new Set<number>();
  const append = (page: Pagination) => {
    for (const fund of page.data) {
      if (
        !fund ||
        typeof fund.id !== 'number' ||
        !Number.isSafeInteger(fund.id) ||
        fund.id <= 0 ||
        seen.has(fund.id) ||
        typeof fund.full_name !== 'string'
      )
        throw new Error('Некорректные данные каталога.');
      seen.add(fund.id);
      all.push({
        id: fund.id,
        name: fund.full_name,
        type: nullableString(fund.fund_type),
        group: nullableString(fund.rating_group),
        manager: nullableString(fund.management_company),
        managerId:
          typeof fund.management_company_id === 'number' &&
          Number.isSafeInteger(fund.management_company_id) &&
          fund.management_company_id > 0
            ? fund.management_company_id
            : null,
        status: nullableString(fund.status),
        ticker: nullableString(fund.ticker),
        isin: nullableString(fund.isin),
        return1y: nullableNumber(fund.return_1y),
        return2y: nullableNumber(fund.return_2y),
        return3y: nullableNumber(fund.return_3y),
        return4y: nullableNumber(fund.return_4y),
        returnsAsOf: date(fund.returns_as_of),
        ratingAsOf: date(fund.rating_as_of),
        stars: nullableNumber(fund.stars_overall),
        ratingDivision: nullableString(fund.rating_division),
        actualFeePercent: nullableNumber(fund.actual_ter_pct),
        limitFeePercent: nullableNumber(fund.limit_fee_pct),
        nav: nullableNumber(fund.nav),
        rulesDate: date(fund.rules_date),
        ratingReason: nullableString(fund.rating_reason),
        stars12m: nullableNumber(fund.stars_12m),
        stars24m: nullableNumber(fund.stars_24m),
        stars36m: nullableNumber(fund.stars_36m),
        stars48m: nullableNumber(fund.stars_48m),
        strategyTags: Array.isArray(fund.strategy_tags)
          ? fund.strategy_tags
              .map((tag: unknown) =>
                nullableString(tag && typeof tag === 'object' && 'label' in tag ? tag.label : null),
              )
              .filter((s) => s !== null)
          : [],
        // Сырые поля страницы нужны только в текущем запросе; их нельзя считать инструкциями модели.
        sourceFields: fund,
        url: `${ORIGIN}/funds/${fund.id}`,
      });
    }
  };
  append(first);
  for (let pageNumber = 2; pageNumber <= first.last_page; pageNumber++) {
    await ensureSite();
    const response = await request(`${ORIGIN}/funds?page=${pageNumber}`, {
      credentials: 'omit',
      cache: 'no-store',
      signal,
      headers: { 'X-Inertia': 'true', 'X-Requested-With': 'XMLHttpRequest', 'X-Inertia-Version': initial.version },
    });
    if (!response.ok) throw new Error('Каталог недоступен или изменился.');
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new Error('Формат каталога изменился.');
    }
    if (!record(data)) throw new Error('Формат каталога изменился.');
    const page = record(data.props) ? data.props.funds : null;
    if (
      data.component !== initial.component ||
      data.version !== initial.version ||
      !validPagination(page, pageNumber) ||
      page.total !== first.total ||
      page.last_page !== first.last_page ||
      page.per_page !== first.per_page
    )
      throw new Error('Каталог изменился во время загрузки.');
    append(page);
  }
  await ensureSite();
  if (all.length !== first.total) throw new Error('Каталог загружен не полностью.');
  return all;
}

function validPagination(page: unknown, number: number): page is Pagination {
  return (
    record(page) &&
    typeof page.total === 'number' &&
    typeof page.per_page === 'number' &&
    Number.isSafeInteger(page.total) &&
    page.total >= 0 &&
    Number.isSafeInteger(page.per_page) &&
    page.per_page > 0 &&
    Number.isSafeInteger(page.last_page) &&
    page.last_page === Math.max(1, Math.ceil(page.total / page.per_page)) &&
    page.current_page === number &&
    Array.isArray(page.data) &&
    page.data.every(record) &&
    page.data.length === Math.min(page.per_page, Math.max(0, page.total - (number - 1) * page.per_page))
  );
}
function nullableString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null;
}
function nullableNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function date(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}
