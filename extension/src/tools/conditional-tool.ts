import { conditionalReturn, normalizeRateSigns } from '../domain/calculations.ts';
import { numericEvidence, normalizeNumbers } from '../dialogue/preferences.ts';

export const conditionalTool = {
  type: 'function',
  function: {
    name: 'calculate_conditional',
    description:
      'Условный расчёт по явно заданной пользователем доходности за весь указанный срок. Не использовать прошлую доходность как будущую.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Явно названная начальная сумма' },
        rate_percent: { type: 'number', description: 'Явно заданная условная доходность в процентах за весь срок' },
        months: { type: 'integer', description: 'Срок в месяцах' },
      },
      required: ['amount', 'rate_percent', 'months'],
      additionalProperties: false,
    },
  },
};

export function calculateConditionalCall(params: Record<string, number>, question: string) {
  if (!params || Object.keys(params).sort().join(',') !== 'amount,months,rate_percent' || typeof question !== 'string')
    throw new Error('Уточните сумму, срок и условную доходность.');
  // Однозначное подтверждение каждого числа и явно указанные допущения.
  question = normalizeRateSigns(question);
  if (/[+-]{2}|-\d[\d .,]*\s*(?:тыс|руб|₽|к(?![а-яё])|млн|rub)/iu.test(question))
    throw new Error('Уточните знак ставки и начальную сумму.');
  const amounts = numericEvidence(question, 'money');
  const rates = new Set(
    [...question.matchAll(/([+-]?\d+(?:[.,]\d+)?)\s*(?:%|процент)/gi)].map((match) =>
      Number(match[1].replace(',', '.')),
    ),
  );
  const periods = new Set<number>();
  for (const match of normalizeNumbers(question).matchAll(
    /(?:за|на)\s+(?:(\d+)\s*)?(год(?:а)?|лет|месяц[аев]*)(?![а-яё])/gu,
  )) {
    periods.add(Number(match[1] ?? 1) * (/^(год|лет)/u.test(match[2]) ? 12 : 1));
  }
  const conditional = /условн|предполож/i.test(question);
  const contribution = /без\s+(?:(?:дополнительных\s+)?расходов(?:\s+и\s+|,\s*))?пополнени/i.test(question);
  const costs =
    /без\s+(?:дополнительн[а-яё]*\s+)?расход/i.test(question) ||
    /без\s+пополнени[а-яё]*(?:\s+и\s+|,\s*)(?:дополнительн[а-яё]*\s+)?расход/i.test(question);
  const conflicting = /(?:^|[\s,])с\s+(?:дополнительн[а-яё]*\s+)?(?:пополнени|расход)/i.test(question);
  if (
    !conditional ||
    !contribution ||
    !costs ||
    conflicting ||
    periods.size !== 1 ||
    amounts.size !== 1 ||
    rates.size !== 1 ||
    !amounts.has(params.amount) ||
    !rates.has(params.rate_percent) ||
    !periods.has(params.months) ||
    /[$€£¥]|доллар|юан|евро|\b(?:usd|eur|cny)\b|не\s+(?:в\s+)?(?:руб|rub)|историческ|прошл|ежемесяч|ежегод|годов|кажд[а-яё]*\s+(?:месяц|год)|в\s+(?:месяц|год)/i.test(
      question,
    )
  ) {
    throw new Error('Уточните сумму в рублях, доходность за весь срок, пополнения и дополнительные расходы.');
  }
  const result = conditionalReturn({
    amount: params.amount,
    ratePercent: params.rate_percent,
    periodMonths: params.months,
    currency: 'RUB',
    noContributions: true,
    noAdditionalCosts: true,
  });
  const fmt = (number: number) => number.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const currency = /руб|₽|\bRUB\b/iu.test(question)
    ? 'Валюта расчёта — рубли.'
    : 'Для примера считаю сумму в рублях. Если вы имели в виду другую валюту, уточните её.';
  return `Условный расчёт: ${fmt(result.initial)} ₽ при доходности ${fmt(result.ratePercent)}% за ${result.periodMonths} мес. — ${fmt(result.result)} ₽. ${currency} ${result.assumption} ${result.limitation} Округление — до копеек. Не является инвестиционной рекомендацией`;
}

// Только самостоятельный ответ на уточнение, без нового вопроса о фонде.
export function isConditionalFollowup(text: string) {
  return (
    typeof text === 'string' &&
    /^(?:(?:да|нет)[,\s]+)?без\s+(?:пополнений(?:(?:\s+и\s+|,\s*)(?:без\s+)?(?:дополнительных\s+)?расходов)?|(?:дополнительных\s+)?расходов(?:(?:\s+и\s+|,\s*)(?:без\s+)?пополнений)?)[.!]*$/iu.test(
      text.trim(),
    )
  );
}
