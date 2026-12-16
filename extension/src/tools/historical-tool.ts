import { numericEvidence } from '../dialogue/preferences.ts';
import { fundHistoricalWindows } from '../domain/calculations.ts';
import { fundIdFromUrl } from '../browser/site-context.ts';

export const historicalTool = {
  type: 'function',
  function: {
    name: 'historical_windows',
    description:
      'Только по явному запросу о прошлых результатах исследовать все непрерывные исторические окна фонда за срок, например три месяца, когда точные месяцы начала и окончания не названы. Будущий срок подбора не является запросом истории.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Явно названный фонд или тикер' },
        amount: { type: 'number', description: 'Явно названная сумма в рублях' },
        months: { type: 'integer', description: 'Явно названная длительность окна в месяцах' },
      },
      required: ['query', 'amount', 'months'],
      additionalProperties: false,
    },
  },
};

export function validateHistoricalCall(params, question) {
  if (
    !params ||
    Object.keys(params).sort().join(',') !== 'amount,months,query' ||
    typeof question !== 'string' ||
    !/истори|в\s+прошлом|прошл[а-яё]*\s+(?:период|год|месяц|результат)|раньше|историческ/iu.test(question) ||
    typeof params.query !== 'string' ||
    !params.query.trim() ||
    /доллар|юан|евро|\b(?:usd|eur|cny)\b/i.test(question)
  )
    throw new Error('Уточните фонд, сумму в рублях и срок исторического исследования.');
  const amounts = numericEvidence(question, 'money');
  if (amounts.size !== 1 || !amounts.has(params.amount))
    throw new Error('Уточните фонд, сумму в рублях и срок исследования.');
  const words = { один: 1, одна: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, десять: 10, двенадцать: 12 };
  const periods = new Set();
  for (const match of question
    .toLocaleLowerCase('ru')
    .matchAll(
      /(\d+|один|одна|два|две|три|четыре|пять|шесть|десять|двенадцать)\s*(месяц[аев]*|год(?:а)?|лет)(?![а-яё])/gu,
    )) {
    const count = Number(match[1]) || words[match[1]];
    periods.add(count * (/^(год|лет)/u.test(match[2]) ? 12 : 1));
  }
  if (periods.size !== 1 || !periods.has(params.months) || !Number.isSafeInteger(params.months) || params.months < 1)
    throw new Error('Уточните фонд, сумму в рублях и срок исследования.');
  return params;
}

export function validateHistoricalFund(fund, query, question, { siteUrl = undefined, contextFunds = [] } = {}) {
  const normalize = (value) =>
    String(value ?? '')
      .normalize('NFKC')
      .toLocaleLowerCase('ru')
      .replace(/ё/g, 'е')
      .trim();
  if (
    !fund ||
    !Number.isSafeInteger(fund.id) ||
    fund.id <= 0 ||
    fund.url !== `https://finmayak.com/funds/${fund.id}` ||
    ![fund.name, fund.ticker, fund.isin].some((value) => value && normalize(value) === normalize(query))
  )
    throw new Error('Уточните фонд для исторического расчёта.');
  const mentioned = normalize(question).includes(normalize(query));
  const activeId = fundIdFromUrl(siteUrl);
  const contextIds = [
    ...new Set(
      contextFunds
        .filter((item) => Number.isSafeInteger(item?.id) && item.url === `https://finmayak.com/funds/${item.id}`)
        .map((item) => item.id),
    ),
  ];
  const contextId = activeId || (contextIds.length === 1 ? contextIds[0] : null);
  const tickers = [
    ...new Set(
      (question.match(/(?<![A-Za-z0-9])[A-Z]{2,6}(?![A-Za-z0-9])/g) || []).filter(
        (ticker) => !['RUB', 'USD', 'EUR', 'CNY', 'ISIN'].includes(ticker),
      ),
    ),
  ];
  if ((!mentioned && contextId !== fund.id) || tickers.some((ticker) => normalize(ticker) !== normalize(fund.ticker)))
    throw new Error('Уточните фонд для исторического расчёта.');
  return fund;
}

export function describeHistoricalWindows(details, amount, months) {
  const result = fundHistoricalWindows(details, amount, months);
  const fmt = (n) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const coverage = result.coverage ? `${result.coverage.from} — ${result.coverage.to}` : 'нет наблюдений';
  const summary = result.count
    ? `Окон: ${result.count}, из них убыточных: ${result.losses}. Минимум: ${fmt(result.min)} ₽, медиана: ${fmt(result.median)} ₽, максимум: ${fmt(result.max)} ₽.`
    : result.limitation;
  return `Исторические месячные окна: ${result.fund}. Начальная сумма: ${fmt(amount)} ₽; срок каждого окна: ${months} мес. Доступных наблюдений: ${result.observations}; охват: ${coverage}. ${summary}\n\nДоходности последовательных месяцев перемножены, пропущенные месяцы не заполняются. ${result.payoutLimitation} ${result.expenses} ${result.limitation} ${result.rounding}. Источник: ${result.source}\nНе является инвестиционной рекомендацией`;
}
