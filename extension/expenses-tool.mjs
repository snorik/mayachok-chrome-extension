import { externalExpenses } from './calculations.mjs';

export const expensesTool = { type: 'function', function: { name: 'calculate_external_expenses',
  description: 'Расходы на вход и выход только по явно указанным пользователем ставкам и базам в рублях. Не угадывай неизвестные расходы, канал, срок и ставки из текста фонда.',
  parameters: { type: 'object', properties: {
    entry_base: { type: 'number' }, entry_rate_percent: { type: 'number' },
    exit_base: { type: 'number' }, exit_rate_percent: { type: 'number' },
  }, additionalProperties: false } } };

export function calculateExpensesCall(params, question) {
  const error = 'Уточните для каждой надбавки и скидки её ставку и базу в рублях, например: надбавка 1% от 100 000 рублей.';
  if (!params || typeof question !== 'string' || /доллар|юан|евро|\b(?:usd|eur|cny)\b/i.test(question)) throw new Error(error);
  const found = {};
  const pattern = /(надбавк[аиу]|скидк[аиу])\s*(\d+(?:[.,]\d+)?)\s*%\s*от\s*(\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?)\s*(руб(?:л(?:ей|я|ь))?\.?|₽)/giu;
  for (const match of question.matchAll(pattern)) {
    const key = /^надбав/iu.test(match[1]) ? 'entry' : 'exit';
    if (found[key]) throw new Error(error);
    found[key] = { base: Number(match[3].replace(/[\s\u00a0]/g, '').replace(',', '.')), ratePercent: Number(match[2].replace(',', '.')), source: 'user' };
  }
  const expected = Object.fromEntries(Object.entries(found).flatMap(([key, item]) => [[`${key}_base`, item.base], [`${key}_rate_percent`, item.ratePercent]]));
  if (!Object.keys(expected).length || Object.keys(params).length !== Object.keys(expected).length || Object.entries(expected).some(([key, value]) => params[key] !== value) || [...question.matchAll(/\d+(?:[.,]\d+)?\s*%/gu)].length !== Object.keys(found).length) throw new Error(error);
  const result = externalExpenses({ currency: 'RUB', entry: found.entry, exit: found.exit });
  const fmt = number => number.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const row = (label, item) => item.result === null ? `${label}: неизвестно` : `${label}: ${fmt(item.ratePercent)}% от ${fmt(item.base)} ₽ = ${fmt(item.result)} ₽`;
  return `${row('Надбавка при входе', result.entry)}; ${row('Скидка при выходе', result.exit)}. ${result.total === null ? 'Общая сумма неизвестна, пока не уточнены обе операции.' : `Вместе: ${fmt(result.total)} ₽.`} Источник ставок и баз — пользователь; даты, канал покупки и срок владения не проверены. ${result.method} ${result.limitation} Округление — до копеек. Не является инвестиционной рекомендацией`;
}
