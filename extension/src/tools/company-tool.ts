import { isRecord, isUnknownArray } from '../validation';
import type { SiteRequest } from '../browser/site-operation';
import type { Fund } from '../domain/fund';
const ORIGIN = 'https://finmayak.com';
const clean = (value: unknown) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .trim();
const finite = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
const count = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const date = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
};
export const companyTool = {
  type: 'function',
  function: {
    name: 'get_company_details',
    description:
      'Информация об управляющей компании по явно названному имени: число фондов, рейтинг, СЧА и список фондов. Не угадывай компанию.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
};

export function requestsCompany(question: string) {
  return /(управляющ|компани|(?<![а-яё])ук(?![а-яё]))/iu.test(question);
}

export function resolveCompany(catalog: Fund[], query: string, question: string) {
  if (
    !Array.isArray(catalog) ||
    typeof query !== 'string' ||
    !clean(query) ||
    typeof question !== 'string' ||
    !clean(question).includes(clean(query)) ||
    !requestsCompany(question)
  )
    throw new Error('Уточните название управляющей компании.');
  const managers = new Map<number, string>();
  for (const fund of catalog)
    if (
      fund.managerId !== null &&
      Number.isSafeInteger(fund.managerId) &&
      fund.managerId > 0 &&
      typeof fund.manager === 'string' &&
      clean(fund.manager).includes(clean(query))
    ) {
      if (managers.has(fund.managerId) && managers.get(fund.managerId) !== fund.manager)
        throw new Error('Данные управляющих компаний неоднозначны.');
      managers.set(fund.managerId, fund.manager);
    }
  if (managers.size !== 1)
    return {
      company: null,
      message: managers.size
        ? 'Найдено несколько управляющих компаний. Уточните полное название.'
        : 'Управляющая компания не найдена в актуальном каталоге.',
    };
  const [[id, name]] = managers;
  return { company: { id, name } };
}

export function normalizeCompanyPage(page: unknown, id: number) {
  const p = isRecord(page) && isRecord(page.props) ? page.props : null;
  if (
    !isRecord(page) ||
    page.component !== 'companies/show' ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    !p ||
    !isRecord(p.company) ||
    p.company.id !== id ||
    typeof p.company.name !== 'string' ||
    !p.company.name.trim() ||
    !isUnknownArray(p.funds) ||
    !isRecord(p.summary)
  )
    throw new Error('Формат данных управляющей компании изменился.');
  const seen = new Set<number>();
  const funds = p.funds.map((f) => {
    if (
      !isRecord(f) ||
      typeof f.id !== 'number' ||
      !Number.isSafeInteger(f.id) ||
      f.id <= 0 ||
      seen.has(f.id) ||
      typeof f.full_name !== 'string' ||
      !f.full_name.trim()
    )
      throw new Error('Формат данных управляющей компании изменился.');
    seen.add(f.id);
    return { id: f.id, name: f.full_name, url: `${ORIGIN}/funds/${f.id}` };
  });
  return {
    id,
    name: p.company.name,
    url: `${ORIGIN}/companies/${id}`,
    ratingAsOf: date(p.ratingAsOf),
    funds,
    total: count(p.summary.funds_total),
    rated: count(p.summary.funds_rated),
    aumBn: finite(p.summary.aum_bln),
  };
}

export async function fetchCompany({ id, ensureSite, fetchPage = fetch, signal }: SiteRequest & { id: number }) {
  if (!Number.isSafeInteger(id) || id <= 0 || typeof ensureSite !== 'function')
    throw new Error('Уточните управляющую компанию.');
  await ensureSite();
  let response: Response;
  try {
    response = await fetchPage(`${ORIGIN}/companies/${id}`, { credentials: 'omit', cache: 'no-store', signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Данные управляющей компании недоступны.');
  }
  if (!response.ok || (response.url && response.url !== `${ORIGIN}/companies/${id}`))
    throw new Error('Данные управляющей компании недоступны.');
  let page: unknown;
  try {
    page = JSON.parse(
      new DOMParser().parseFromString(await response.text(), 'text/html').querySelector('script[data-page]')
        ?.textContent || '',
    );
  } catch {
    throw new Error('Формат данных управляющей компании изменился.');
  }
  await ensureSite();
  if (signal?.aborted) throw new Error('Проверка прервана.');
  return normalizeCompanyPage(page, id);
}

export function describeCompany(company: ReturnType<typeof normalizeCompanyPage>) {
  if (!company || company.url !== `${ORIGIN}/companies/${company.id}` || !Array.isArray(company.funds))
    throw new Error('Формат данных управляющей компании изменился.');
  const fmt = (value: number | null) =>
    value == null ? 'нет данных' : value.toLocaleString('ru-RU', { maximumFractionDigits: 3 });
  return [
    `${company.name}. В карточке указано фондов: ${company.total ?? 'неизвестно'}, из них с рейтингом: ${company.rated ?? 'неизвестно'}; дата рейтинга: ${company.ratingAsOf || 'неизвестна'}. СЧА фондов: ${fmt(company.aumBn)} млрд ₽; отдельная дата СЧА не указана.`,
    `В списке карточки ${company.funds.length} фондов${company.total !== null && company.total !== company.funds.length ? '; список может быть неполным' : ''}.`,
    ...company.funds.map((fund) => `${fund.name}\n${fund.url}`),
    `Источник: ${company.url}`,
    'Не является инвестиционной рекомендацией',
  ].join('\n\n');
}
