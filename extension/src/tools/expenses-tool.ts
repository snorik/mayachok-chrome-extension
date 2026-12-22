import { externalExpenses } from '../domain/calculations.ts';

export const expensesTool = {
  type: 'function',
  function: {
    name: 'calculate_external_expenses',
    description:
      'Расходы на вход и выход только по явно указанным пользователем ставкам и базам в одной валюте RUB, CNY, USD или EUR. Не угадывай неизвестные расходы, канал, срок и ставки из текста фонда.',
    parameters: {
      type: 'object',
      properties: {
        entry_base: { type: 'number' },
        entry_rate_percent: { type: 'number' },
        exit_base: { type: 'number' },
        exit_rate_percent: { type: 'number' },
      },
      additionalProperties: false,
    },
  },
};

export function expenseEvidence(question: string) {
  const error =
    'Уточните для каждой надбавки и скидки её ставку и базу в одной валюте RUB, CNY, USD или EUR, например: надбавка 1% от 100 000 рублей.';
  if (typeof question !== 'string') throw new Error(error);
  const found: Record<string, { base: number; ratePercent: number; source: string }> = {};
  const pattern =
    /(надбавк[аиу]|скидк[аиу])\s*(\d+(?:[.,]\d+)?)\s*%\s*(?:от|с базы)\s*(\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?)\s*(руб(?:л(?:ей|я|ь))?\.?|₽|RUB|USD|EUR|CNY|юан[ьяей]*|доллар(?:а|ов)?|евро)(?![а-яa-z])/giu;
  let currency: string | undefined;
  for (const match of question.matchAll(pattern)) {
    const code = /^ю/iu.test(match[4])
      ? 'CNY'
      : /^д/iu.test(match[4])
        ? 'USD'
        : /^е/iu.test(match[4])
          ? 'EUR'
          : /^р|₽/iu.test(match[4])
            ? 'RUB'
            : match[4].toUpperCase();
    if (currency && code !== currency) throw new Error(error);
    currency = code;
    const key = /^надбав/iu.test(match[1]) ? 'entry' : 'exit';
    if (found[key]) throw new Error(error);
    found[key] = {
      base: Number(match[3].replace(/[\s\u00a0]/g, '').replace(',', '.')),
      ratePercent: Number(match[2].replace(',', '.')),
      source: 'user',
    };
  }
  const expected = Object.fromEntries(
    Object.entries(found).flatMap(([key, item]) => [
      [`${key}_base`, item.base],
      [`${key}_rate_percent`, item.ratePercent],
    ]),
  );
  return { expected, found, currency, error };
}

export function calculateExpensesCall(params: Record<string, unknown>, question: string) {
  const { expected, found, currency, error } = expenseEvidence(question);
  if (
    !params ||
    !currency ||
    !Object.keys(expected).length ||
    Object.keys(params).length !== Object.keys(expected).length ||
    Object.entries(expected).some(([key, value]) => params[key] !== value) ||
    [...question.matchAll(/\d+(?:[.,]\d+)?\s*%/gu)].length !== Object.keys(found).length
  )
    throw new Error(error);
  const result = externalExpenses({ currency, entry: found.entry, exit: found.exit });
  const unit = currency === 'RUB' ? '₽' : currency;
  const fmt = (number: number) => number.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const row = (label: string, item: typeof result.entry) =>
    item.result === null || item.base === null || item.ratePercent === null
      ? `${label}: неизвестно`
      : `${label}: ${fmt(item.ratePercent)}% от ${fmt(item.base)} ${unit} = ${fmt(item.result)} ${unit}`;
  return `${row('Надбавка при входе', result.entry)}; ${row('Скидка при выходе', result.exit)}. ${result.total === null ? 'Общая сумма неизвестна, пока не уточнены обе операции.' : `Вместе: ${fmt(result.total)} ${unit}.`} Источник ставок и баз — пользователь; даты, канал покупки и срок владения не проверены. ${result.method} ${result.limitation} Округление — до копеек. Не является инвестиционной рекомендацией`;
}

// Сравниваем только один показатель на общую дату. Неизвестное значение не равно нулю.
export function expenseReport(
  cards: import('../browser/fund-details').FundDetails[],
  direction: 'min' | 'max' = 'min',
  explain = false,
) {
  const rows = cards.map(({ id, name, url, actualFeePercent: { value, asOf } }) => ({ id, name, url, value, asOf }));
  const values = rows.flatMap((r) => (r.value != null && Number.isFinite(r.value) ? [r.value] : []));
  const aligned = values.length === rows.length && rows.every((r) => r.asOf && r.asOf === rows[0].asOf);
  const target = direction === 'min' ? Math.min(...values) : Math.max(...values);
  const matches = aligned ? rows.filter((r) => r.value === target) : [];
  const summary = !aligned
    ? 'Нельзя сопоставить фактические расходы на одну дату.'
    : matches.length === rows.length
      ? 'Фактические расходы одинаковы.'
      : (direction === 'min' ? 'Минимальные фактические расходы у ' : 'Максимальные фактические расходы у ') +
        matches.map((r) => r.name).join(', ') +
        ' — ' +
        target.toLocaleString('ru-RU', { maximumFractionDigits: 20 }) +
        '% в год.';
  const ordered = [...values].sort((a, b) => a - b);
  if (direction === 'max') ordered.reverse();
  const next = ordered.find((value) => value !== target);
  const gap = next === undefined ? 0 : Math.abs(next - target);
  const explanation =
    !explain || !aligned
      ? []
      : [
          'Я сравнил фактические расходы фондов в процентах за год на одну дату — ' +
            rows[0].asOf +
            '.' +
            (gap > 0
              ? ' Разница с ближайшим отличающимся значением — ' +
                gap.toLocaleString('ru-RU', { maximumSignificantDigits: 10 }) +
                ' п. п.'
              : '') +
            ' Это сравнение расходов, а не прогноз доходности.',
        ];
  const body = [
    ...explanation,
    summary,
    ...rows.map((r) =>
      [
        r.name,
        r.value == null
          ? 'Расходы неизвестны'
          : r.value.toLocaleString('ru-RU', { maximumFractionDigits: 20 }) + '% в год',
        'на ' + (r.asOf || 'неизвестную дату'),
        r.url,
      ].join(' '),
    ),
    'При покупке и продаже возможны дополнительные расходы. Не является инвестиционной рекомендацией',
  ].join('\n\n');
  return { body, focusId: matches.length === 1 ? matches[0].id : undefined };
}
