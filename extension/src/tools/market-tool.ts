import { isRecord, isUnknownArray } from '../validation';
import type { SiteRequest } from '../browser/site-operation';
const ORIGIN = 'https://finmayak.com';
const finite = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const date = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
};
const fmt = (value: number | null) =>
  value == null ? 'нет данных' : value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

export const marketTool = {
  type: 'function',
  function: {
    name: 'get_market_summary',
    description:
      'Показать актуальные агрегированные показатели рынка фондов ФинМаяка: размер или медианные расходы по классам. Только по прямому запросу о рынке фондов.',
    parameters: {
      type: 'object',
      properties: { topic: { type: 'string', enum: ['size', 'fees'] } },
      required: ['topic'],
      additionalProperties: false,
    },
  },
};

export function validateMarketCall(params: { topic: string }, question: string) {
  if (
    !params ||
    Object.keys(params).join(',') !== 'topic' ||
    !['size', 'fees'].includes(params.topic) ||
    typeof question !== 'string' ||
    !/рын(?:ок|ка|ке|ку|ком|ки|ков)[\s\S]{0,80}(?:фонд|пиф)|(?:фонд|пиф)[\s\S]{0,80}рын(?:ок|ка|ке|ку|ком|ки|ков)/iu.test(
      question,
    ) ||
    (params.topic === 'fees' && !/расход|комисси|ter/iu.test(question)) ||
    (params.topic === 'size' && !/объ[её]м|размер|сча|сколько|структур/iu.test(question))
  )
    throw new Error('Уточните, нужны ли размер рынка фондов или расходы по классам.');
  return params;
}

export function normalizeMarketPage(page: unknown) {
  const p = isRecord(page) && isRecord(page.props) ? page.props : null;
  if (!isRecord(page) || page.component !== 'market/index' || !p) throw new Error('Формат данных рынка изменился.');
  const nav = p.navHistory;
  const fees = p.fees;
  const marketMap = p.marketMap;
  if (nav != null && !isRecord(nav)) throw new Error('Формат данных рынка изменился.');
  if (fees != null && (!isRecord(fees) || (fees.rows != null && !isUnknownArray(fees.rows))))
    throw new Error('Формат данных рынка изменился.');
  if (marketMap != null && (!isRecord(marketMap) || (marketMap.nodes != null && !isUnknownArray(marketMap.nodes))))
    throw new Error('Формат данных рынка изменился.');
  const classes = (isUnknownArray(marketMap?.nodes) ? marketMap.nodes : []).map((row) => {
    if (!isRecord(row) || typeof row.label !== 'string' || !row.label.trim())
      throw new Error('Формат данных рынка изменился.');
    return {
      label: row.label,
      navBn: finite(row.navBn),
      count: typeof row.count === 'number' && Number.isSafeInteger(row.count) && row.count >= 0 ? row.count : null,
    };
  });
  const rows = (isUnknownArray(fees?.rows) ? fees.rows : [])
    .filter(isRecord)
    .filter((row) => row.level === 'class')
    .map((row) => {
      if (typeof row.label !== 'string' || !row.label.trim()) throw new Error('Формат данных рынка изменился.');
      return {
        label: row.label,
        actual: finite(row.actualTerMedian),
        declared: finite(row.declaredMedian),
        count: typeof row.count === 'number' && Number.isSafeInteger(row.count) && row.count >= 0 ? row.count : null,
      };
    });
  return {
    asOf: date(p.asOf),
    sizeAsOf: date(nav?.asOf),
    totalBn: finite(nav?.totalBn),
    classes,
    marketTer: finite(fees?.marketTer),
    feesThrough:
      typeof fees?.marketTerThrough === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(fees.marketTerThrough)
        ? fees.marketTerThrough
        : null,
    rows,
    url: `${ORIGIN}/market`,
  };
}

export async function fetchMarket({ ensureSite, fetchPage = fetch, signal }: SiteRequest) {
  if (typeof ensureSite !== 'function') throw new Error('Откройте «ФинМаяк» в текущей вкладке.');
  await ensureSite();
  let response: Response;
  try {
    response = await fetchPage(`${ORIGIN}/market`, { credentials: 'omit', cache: 'no-store', signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Данные рынка недоступны.');
  }
  if (!response.ok || (response.url && response.url !== `${ORIGIN}/market`))
    throw new Error('Данные рынка недоступны.');
  let page: unknown;
  try {
    page = JSON.parse(
      new DOMParser().parseFromString(await response.text(), 'text/html').querySelector('script[data-page]')
        ?.textContent || '',
    );
  } catch {
    throw new Error('Формат данных рынка изменился.');
  }
  await ensureSite();
  if (signal?.aborted) throw new Error('Проверка прервана.');
  return normalizeMarketPage(page);
}

export function describeMarket(data: ReturnType<typeof normalizeMarketPage>, topic: string) {
  if (data?.url !== `${ORIGIN}/market`) throw new Error('Формат данных рынка изменился.');
  const intro =
    topic === 'size'
      ? `Объём рынка фондов по СЧА: ${fmt(data.totalBn)} млрд ₽; дата: ${data.sizeAsOf || 'неизвестна'}. Структура по классам: ${data.classes?.length ? data.classes.map((row) => `${row.label}: ${fmt(row.navBn)} млрд ₽, фондов: ${row.count ?? 'неизвестно'}`).join('; ') : 'нет данных'}.`
      : `Фактические расходы рынка: ${data.marketTer == null ? 'нет данных' : `${fmt(data.marketTer)}% в год`}; отчётность по ${data.feesThrough || 'неизвестный месяц'}. Медианные расходы по классам: ${data.rows.length ? data.rows.map((row) => `${row.label}: ${row.actual == null ? 'нет данных' : `${fmt(row.actual)}% в год`}, фондов в классе: ${row.count ?? 'неизвестно'}`).join('; ') : 'нет данных'}. Число фондов в классе не обязательно равно числу фондов с известными расходами.`;
  return `${intro} Состав и охват витрины могут меняться; показатели рынка не являются доходностью отдельного фонда. Источник: ${data.url}\nНе является инвестиционной рекомендацией`;
}
