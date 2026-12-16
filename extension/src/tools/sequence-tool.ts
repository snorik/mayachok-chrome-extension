import { compoundReturns, normalizeRateSigns } from '../domain/calculations.ts';
import { numericEvidence } from '../dialogue/preferences.ts';

export const sequenceTool = {
  type: 'function',
  function: {
    name: 'calculate_sequence',
    description:
      'Вычислить последовательные явно указанные изменения суммы в процентах. Не использовать для ставок расходов или придуманных исторических доходностей.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Начальная сумма в рублях, указанная пользователем' },
        rates_percent: {
          type: 'array',
          items: { type: 'number' },
          description: 'Последовательность явно указанных изменений в процентах с их знаками',
        },
      },
      required: ['amount', 'rates_percent'],
      additionalProperties: false,
    },
  },
};

export function requestsSequence(question: string) {
  return /последовательн|сначала[\s\S]*затем|сначала[\s\S]*потом/i.test(question);
}

export function calculateSequenceCall(params: { amount: number; rates_percent: number[] }, question: string) {
  if (
    !params ||
    Object.keys(params).sort().join(',') !== 'amount,rates_percent' ||
    typeof question !== 'string' ||
    !Array.isArray(params.rates_percent) ||
    params.rates_percent.length < 2 ||
    params.rates_percent.length > 24
  )
    throw new Error('Уточните начальную сумму и последовательные изменения в процентах.');
  question = normalizeRateSigns(question);
  const amounts = numericEvidence(question, 'money');
  if (
    amounts.size !== 1 ||
    !amounts.has(params.amount) ||
    /доллар|юан|евро|\b(?:usd|eur|cny)\b/i.test(question) ||
    !requestsSequence(question) ||
    /комисси|расход|ставк[аиу]|налог/i.test(question)
  )
    throw new Error('Уточните начальную сумму в рублях и последовательные изменения в процентах со знаками.');
  if (/[+-]{2}/u.test(question)) throw new Error('Уточните знак каждого изменения.');
  const rates = [...question.matchAll(/([+-]\d+(?:[.,]\d+)?)\s*(?:%|процент(?:а|ов)?)/giu)].map((m) =>
    Number(m[1].replace(',', '.')),
  );
  const count = [...question.matchAll(/\d+(?:[.,]\d+)?\s*(?:%|процент(?:а|ов)?)/giu)].length;
  if (
    rates.length !== count ||
    rates.length !== params.rates_percent.length ||
    rates.some((rate, index) => rate !== params.rates_percent[index])
  )
    throw new Error('Уточните начальную сумму в рублях и последовательные изменения в процентах со знаками.');
  const result = compoundReturns(params.amount, rates);
  const fmt = (number: number) => number.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const changes = rates.map((rate) => `${rate >= 0 ? '+' : '−'}${fmt(Math.abs(rate))}%`).join(', затем ');
  return `Расчёт по указанным изменениям: ${fmt(result.initial)} ₽, последовательно ${changes} → ${fmt(result.result)} ₽. Каждое изменение применяется к результату предыдущего периода; проценты не складываются. Периоды и источник изменений указаны пользователем, даты не установлены. ${result.excluded} Округление — до копеек. Это арифметический пример, не прогноз. Не является инвестиционной рекомендацией`;
}
