import type { FundDetails } from '../browser/fund-details';
import { numericEvidence } from '../dialogue/preferences.ts';
import { historicalWindows } from '../domain/calculations.ts';

export const historicalPeriodTool = {
  type: 'function',
  function: {
    name: 'calculate_historical_period',
    description:
      'Исследовать последовательную месячную доходность одного фонда на начальную сумму только если пользователь указал начало и конец в формате ГГГГ-ММ; не считать выплаты известными.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Название или тикер фонда' },
        amount: { type: 'number', description: 'Начальная сумма в рублях' },
        from_month: { type: 'string', description: 'Начальный месяц, YYYY-MM' },
        to_month: { type: 'string', description: 'Последний месяц включительно, YYYY-MM' },
      },
      required: ['query', 'amount', 'from_month', 'to_month'],
      additionalProperties: false,
    },
  },
};

function monthIndex(month: string) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month ?? '');
  return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null;
}
export function validateHistoricalPeriod(
  params: { amount: number; query: string; from_month: string; to_month: string },
  question: string,
) {
  if (
    !params ||
    Object.keys(params).sort().join(',') !== 'amount,from_month,query,to_month' ||
    typeof question !== 'string' ||
    typeof params.query !== 'string' ||
    !params.query.trim() ||
    /доллар|юан|евро|\b(?:usd|eur|cny)\b/i.test(question)
  )
    throw new Error('Уточните фонд, сумму в рублях и месяцы начала и окончания в формате ГГГГ-ММ.');
  const amounts = numericEvidence(question, 'money');
  const dates = [...question.matchAll(/(?<!\d)(\d{4}-(?:0[1-9]|1[0-2]))(?![\d-])/g)].map((m) => m[1]);
  const start = monthIndex(params.from_month),
    end = monthIndex(params.to_month);
  if (
    amounts.size !== 1 ||
    !amounts.has(params.amount) ||
    dates.length !== 2 ||
    dates[0] !== params.from_month ||
    dates[1] !== params.to_month ||
    start === null ||
    end === null ||
    end < start ||
    end - start >= 1200
  )
    throw new Error('Уточните фонд, сумму в рублях и месяцы начала и окончания в формате ГГГГ-ММ.');
  return params;
}

export function describeHistoricalPeriod(details: FundDetails, amount: number, from: string, to: string) {
  if (
    !details ||
    !Number.isSafeInteger(details.id) ||
    details.id <= 0 ||
    details.url !== `https://finmayak.com/funds/${details.id}` ||
    !Array.isArray(details.monthlySeries)
  )
    throw new Error('Подробности фонда недоступны.');
  const start = monthIndex(from),
    end = monthIndex(to);
  if (start === null || end === null || end < start || end - start >= 1200) throw new Error('Уточните период расчёта.');
  const rows = details.monthlySeries.flatMap((row) =>
    row.month >= from && row.month <= to && row.fund !== null ? [{ month: row.month, percent: row.fund * 100 }] : [],
  );
  const result = historicalWindows(amount, rows, end - start + 1);
  const fmt = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  if (result.count !== 1 || result.windows[0].from !== from || result.windows[0].to !== to)
    return `За ${from} — ${to} недостаточно непрерывных месячных данных фонда ${details.name}. Пропуски не заполняются, результат не рассчитан. Источник: ${details.url}\nНе является инвестиционной рекомендацией`;
  return `Исторический расчёт по месячному ряду ${details.name}: ${fmt(amount)} ₽ за ${from} — ${to} превратились бы в ${fmt(result.windows[0].result)} ₽ при последовательном перемножении месячных доходностей. Полнота выплат в этом ряду не подтверждена; это не расчёт денежных выплат. Налоги и внешние расходы неизвестны и не учтены, расходы внутри доходности повторно не вычитаются. Округление — до копеек. Источник: ${details.url}\nНе является инвестиционной рекомендацией`;
}
