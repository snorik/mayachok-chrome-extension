import type { Fund } from './fund';
import { isGroupKey, isComparableGroup } from './groups.ts';
import { checkPreferenceEvidence } from '../dialogue/preferences.ts';
const METRICS: Record<
  string,
  ['return1y' | 'return2y' | 'return3y' | 'return4y' | 'actualFeePercent' | 'nav', number]
> = {
  return_1y_desc: ['return1y', -1],
  return_2y_desc: ['return2y', -1],
  return_3y_desc: ['return3y', -1],
  return_4y_desc: ['return4y', -1],
  fee_asc: ['actualFeePercent', 1],
  nav_desc: ['nav', -1],
};
const clean = (value: unknown) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .trim();

export function checkFundQueryEvidence(
  params: Partial<Record<'query' | 'group_name' | 'group' | 'sort', string>>,
  question: string,
) {
  if (!params || typeof question !== 'string') throw new Error('Уточните параметры поиска фондов.');
  if (params.group && params.group_name) throw new Error('Уточните одну группу для поиска фондов.');
  if (params.group) {
    if (!isGroupKey(params.group)) throw new Error('Уточните группу для поиска фондов.');
    if (
      ['money_rub', 'money_cny'].includes(params.group) &&
      /руб|₽|\bRUB\b/iu.test(question) &&
      /юан|\bCNY\b/iu.test(question)
    )
      throw new Error('Уточните, в какой валюте искать фонды денежного рынка.');
    checkPreferenceEvidence({ group: params.group }, question);
  }
  const tickers = [
    ...new Set(
      (question.match(/(?<![A-Za-z0-9])[A-Z]{2,6}(?![A-Za-z0-9])/g) || []).filter(
        (ticker) => !['RUB', 'USD', 'EUR', 'CNY', 'ISIN'].includes(ticker),
      ),
    ),
  ];
  if (tickers.length > 1 || (tickers.length === 1 && clean(params.query) !== clean(tickers[0])))
    throw new Error('Уточните все названные фонды для поиска.');
  for (const key of ['query', 'group_name'] as const) {
    if (
      params[key] != null &&
      (typeof params[key] !== 'string' || !clean(params[key]) || !clean(question).includes(clean(params[key])))
    )
      throw new Error('Уточните название фонда или группы: оно не подтверждено сообщением.');
  }
  if (
    params.sort &&
    params.sort !== 'name' &&
    !/(?:сортир|выше|ниже|меньш|больш|дорог|деш[её]в|рейтинг|топ|лучш|высок|низк)/iu.test(question)
  )
    throw new Error('Уточните, нужно ли сортировать фонды по показателю.');
  const sortEvidence: Record<string, RegExp> = {
    return_1y_desc: /год|1\s*(?:г|лет)/iu,
    return_2y_desc: /два|двух|2\s*(?:г|лет)/iu,
    return_3y_desc: /три|тр[её]х|3\s*(?:г|лет)/iu,
    return_4y_desc: /четыр|4\s*(?:г|лет)/iu,
    fee_asc: /расход|комисси|ter/iu,
    nav_desc: /сча|актив|размер/iu,
  };
  if (params.sort && sortEvidence[params.sort] && !sortEvidence[params.sort].test(question))
    throw new Error('Уточните показатель или период сортировки.');
  if (
    params.sort === 'return_1y_desc' &&
    /(?:два|двух|три|тр[её]х|четыр[еёх]*|[2-9]\d*)\s*(?:год|лет)/iu.test(question)
  )
    throw new Error('Уточните показатель или период сортировки.');
  return params;
}

export function queryFunds(
  funds: Fund[],
  { group, query, sort = 'name' }: { group?: string | null; query?: string; sort?: string } = {},
) {
  if (!Array.isArray(funds) || (sort !== 'name' && !Object.hasOwn(METRICS, sort)))
    throw new Error('Не удалось обработать параметры поиска.');
  const term = clean(query);
  let matches = funds.filter(
    (fund) =>
      (!group || fund.group === group) &&
      (!term || [fund.name, fund.ticker, fund.isin, fund.manager].some((value) => clean(value).includes(term))),
  );
  const matched = matches.length;
  let asOf: string | null = null;
  if (sort !== 'name' && matches.length) {
    const groups = new Set(matches.map((fund) => fund.group));
    if (groups.size !== 1 || groups.has(null) || !isComparableGroup([...groups][0]))
      throw new Error('Чтобы сравнивать показатели, уточните одну группу фондов: разные группы несопоставимы.');
    const [field, direction] = METRICS[sort];
    matches = matches.filter((fund) => Number.isFinite(fund[field]));
    if (field.startsWith('return')) {
      const dates = [...new Set(matches.map((fund) => fund.returnsAsOf).filter(Boolean))].sort().reverse();
      asOf = dates.find((date) => matches.filter((fund) => fund.returnsAsOf === date).length >= 2) || null;
      if (!asOf) throw new Error('Недостаточно данных о доходности на общую дату для сравнения.');
      matches = matches.filter((fund) => fund.returnsAsOf === asOf);
    }
    matches.sort((a, b) => direction * (a[field]! - b[field]!) || a.name.localeCompare(b.name, 'ru') || a.id - b.id);
  } else matches.sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id - b.id);
  return { funds: matches, matched, sort, asOf };
}

const percent = (value: number | null | undefined, fraction = false) =>
  value != null && Number.isFinite(value)
    ? `${(value * (fraction ? 100 : 1)).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} %`
    : 'нет данных';
export function fundHighlights(fund: Partial<Fund>) {
  const annual = Number.isFinite(fund.return1y)
    ? percent(fund.return1y, true) + (fund.returnsAsOf ? ' на ' + fund.returnsAsOf : ' (дата неизвестна)')
    : 'нет данных';
  const fee = Number.isFinite(fund.actualFeePercent)
    ? percent(fund.actualFeePercent) + ' в год (дата неизвестна)'
    : 'нет данных';
  return [fund.ticker, 'Доходность за год — ' + annual, 'Фактические расходы — ' + fee].filter(
    (line): line is string => !!line,
  );
}

export function describeFund(fund: Partial<Fund> & Pick<Fund, 'name' | 'url'>) {
  const returns = ([1, 2, 3, 4] as const)
    .map((n) => `${n} ${n === 1 ? 'год' : 'года'}: ${percent(fund[`return${n}y`], true)}`)
    .join('; ');
  const nav = fund.nav != null && Number.isFinite(fund.nav) ? `${fund.nav.toLocaleString('ru-RU')} ₽` : 'нет данных';
  const fee = Number.isFinite(fund.actualFeePercent) ? `${percent(fund.actualFeePercent)} в год` : 'нет данных';
  const division =
    fund.ratingDivision === 'main'
      ? 'основной'
      : fund.ratingDivision === 'young'
        ? 'молодые фонды'
        : fund.ratingDivision || 'неизвестен';
  return `${fund.name}\nГруппа: ${fund.group || 'не указана'}; тип: ${fund.type || 'не указан'}; УК: ${fund.manager || 'не указана'}; статус: ${fund.status || 'не указан'}.\nТикер: ${fund.ticker || 'нет данных'}; ISIN: ${fund.isin || 'нет данных'}.\nДоходность за период: ${returns}; дата: ${fund.returnsAsOf || 'неизвестна'}.\nФактические расходы: ${fee}, дата неизвестна. Предельная комиссия: ${percent(fund.limitFeePercent)}, дата неизвестна. СЧА: ${nav}, дата неизвестна.\nРейтинг: ${Number.isFinite(fund.stars) ? `${fund.stars} из 5` : 'нет данных'}; дата: ${fund.ratingAsOf || 'неизвестна'}; дивизион: ${division}. Звёзды разных групп и дивизионов не составляют общий рейтинг. Методология: https://finmayak.com/methodology\n${fund.url}`;
}

// Поиск только по словам из запроса. Совпадение имени не доказывает состав активов.
export function searchTopic(question: string) {
  if (
    !/най|ищ|покаж|подска|быва|есть|связан|интерес|хоч|каки|подбер|подби|посмотр|что-нибудь|что-то/iu.test(question) ||
    /[a-z]{2,}|\d|(?<![а-яё])не\s+|кроме|без\s|сравн|выплат|доход|комисси|расход|риск|дешев|дорог|лучш|влож|портфел/iu.test(
      question,
    )
  )
    return null;
  const patterns: [RegExp, string[]][] = [
    [/золот[а-яё]*/iu, ['золот', 'gold']],
    [/серебр[а-яё]*/iu, ['серебр', 'silver']],
    [/нефт[а-яё]*/iu, ['нефт', 'oil']],
    [/технолог[а-яё]*/iu, ['технолог', 'tech']],
    [/недвижимост[а-яё]*/iu, ['недвижимост', 'real estate']],
  ];
  const topics = patterns.flatMap(([pattern, terms]) => {
    const match = question.match(pattern);
    return match ? [{ label: match[0], terms }] : [];
  });
  return topics.length === 1 ? topics[0] : null;
}

export function topicMatches(catalog: Fund[], topic: NonNullable<ReturnType<typeof searchTopic>>) {
  return catalog.filter((f) =>
    topic.terms.some((term) => [f.name, ...(f.strategyTags || [])].some((value) => clean(value).includes(term))),
  );
}

// Неточное совпадение разрешено только для подсказок в поиске, не для
// идентификации фонда в расчёте или для изменения портфеля.
function similarWord(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5) return false;
  const stem = (word: string) =>
    word.replace(/(?:иями|ами|ями|ого|ому|ыми|ой|ом|ах|ов|ей|ия|ии|ию|ие|ий|ая|ые|ый|ое|ую|[аяоыиеу])$/u, '');
  if (stem(a) === stem(b)) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (a[i] === b[i]) i++;
  if (a.length !== b.length)
    return a.slice(i + Number(a.length > b.length)) === b.slice(i + Number(b.length > a.length));
  return (
    a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}

export function approximateNames(catalog: Fund[], query: string) {
  const words = clean(query).match(/[а-я]{3,}/gu) || [];
  if (!words.length || /[a-z0-9]/iu.test(query) || words.length > 6) return [];
  return catalog.filter((f) => {
    const tokens = clean([f.name, f.manager].join(' ')).match(/[а-я]{3,}/gu) || [];
    return words.every((word) => tokens.some((token) => similarWord(word, token)));
  });
}

export function lowerFeeAlternatives(catalog: Fund[], previous: Pick<Fund, 'id'>[]) {
  const originals = previous.map((item) => catalog.find((f) => f.id === item.id));
  const group = originals[0]?.group;
  if (!isComparableGroup(group)) return null;
  let threshold = Infinity;
  for (const fund of originals) {
    if (fund?.group !== group || fund.actualFeePercent === null || !Number.isFinite(fund.actualFeePercent)) return null;
    threshold = Math.min(threshold, fund.actualFeePercent);
  }
  return queryFunds(
    catalog.filter(
      (f) =>
        f.group === group &&
        Number.isFinite(f.actualFeePercent) &&
        f.actualFeePercent !== null &&
        f.actualFeePercent < threshold,
    ),
    { group, sort: 'fee_asc' },
  ).funds;
}
