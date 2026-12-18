import { isRecord, isUnknownArray } from '../validation';
import type { SiteRequest } from '../browser/site-operation';
const ORIGIN = 'https://finmayak.com';
const count = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const date = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
};
export const groupsTool = {
  type: 'function',
  function: {
    name: 'get_fund_groups',
    description:
      'Показать актуальные категории и подгруппы фондов с сайта по прямому запросу пользователя о группах, категориях или видах фондов.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
};

export function requestsGroups(question: string) {
  return (
    typeof question === 'string' &&
    /(?:групп|категори|вид[ыов]*|тип[ыов]*)[\s\S]{0,40}(?:фонд|пиф)|(?:фонд|пиф)[\s\S]{0,40}(?:групп|категори|вид[ыов]*|тип[ыов]*)/iu.test(
      question,
    )
  );
}

export function validateGroupsCall(params: Record<string, unknown>, question: string) {
  if (!params || Object.keys(params).length || !requestsGroups(question))
    throw new Error('Уточните, хотите ли вы посмотреть группы фондов.');
}

export function normalizeGroupsPage(page: unknown) {
  const p = isRecord(page) && isRecord(page.props) ? page.props : null;
  if (!isRecord(page) || page.component !== 'groups/index' || !p || !isUnknownArray(p.categories))
    throw new Error('Формат групп фондов изменился.');
  const item = (row: unknown): Group => {
    if (
      !isRecord(row) ||
      typeof row.title !== 'string' ||
      !row.title.trim() ||
      typeof row.slug !== 'string' ||
      !/^[a-z0-9-]+$/.test(row.slug)
    )
      throw new Error('Формат групп фондов изменился.');
    return {
      title: row.title,
      slug: row.slug,
      group: typeof row.ratingGroup === 'string' ? row.ratingGroup : null,
      total: count(row.total),
      rated: count(row.rated),
    };
  };
  const categories = p.categories.map((row) => {
    if (!isRecord(row) || (row.children != null && !isUnknownArray(row.children)))
      throw new Error('Формат групп фондов изменился.');
    return { ...item(row), children: (row.children || []).map(item) };
  });
  return { categories, ratingAsOf: date(p.ratingAsOf), url: `${ORIGIN}/groups` };
}

export async function fetchFundGroups({ ensureSite, fetchPage = fetch, signal }: SiteRequest) {
  if (typeof ensureSite !== 'function') throw new Error('Откройте «ФинМаяк» в текущей вкладке.');
  await ensureSite();
  let response: Response;
  try {
    response = await fetchPage(`${ORIGIN}/groups`, { credentials: 'omit', cache: 'no-store', signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Данные групп фондов недоступны.');
  }
  if (!response.ok || (response.url && response.url !== `${ORIGIN}/groups`))
    throw new Error('Данные групп фондов недоступны.');
  let page: unknown;
  let document: Document;
  try {
    document = new DOMParser().parseFromString(await response.text(), 'text/html');
    page = JSON.parse(document.querySelector('script[data-page]')?.textContent || '');
  } catch {
    throw new Error('Формат групп фондов изменился.');
  }
  const result = normalizeGroupsPage(page);
  // Ссылка разрешается только при наличии соответствующего адреса в странице.
  for (const category of result.categories)
    for (const item of [category, ...category.children])
      item.url = document.querySelectorAll?.(`a[href="/groups/${item.slug}"]`).length
        ? `${ORIGIN}/groups/${item.slug}`
        : null;
  await ensureSite();
  if (signal?.aborted) throw new Error('Проверка прервана.');
  return result;
}

export function describeFundGroups(data: ReturnType<typeof normalizeGroupsPage>) {
  if (data?.url !== `${ORIGIN}/groups` || !Array.isArray(data.categories))
    throw new Error('Формат групп фондов изменился.');
  const countText = (row: Group) => `фондов: ${row.total ?? 'неизвестно'}, имеют рейтинг: ${row.rated ?? 'неизвестно'}`;
  const lines = data.categories.flatMap((category) => [
    `${category.title} (${countText(category)})${category.url ? `: ${category.url}` : ''}`,
    ...category.children.map((child) => `• ${child.title} (${countText(child)})${child.url ? `: ${child.url}` : ''}`),
  ]);
  return [
    `Группы фондов ФинМаяка. Дата рейтинга: ${data.ratingAsOf || 'неизвестна'}; отдельная дата числа фондов не указана.`,
    ...lines,
    'Звёзды сравниваются внутри сопоставимых групп и дивизионов. Источник: https://finmayak.com/groups',
    'Не является инвестиционной рекомендацией',
  ].join('\n');
}
interface Group {
  title: string;
  slug: string;
  total: number | null;
  rated: number | null;
  group: string | null;
  url?: string | null;
}
