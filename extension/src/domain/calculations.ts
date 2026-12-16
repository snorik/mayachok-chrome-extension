import type { Holding } from '../dialogue/preferences';
import type { FundDetails } from '../browser/fund-details';
interface Expense {
  base?: number | null;
  ratePercent?: number | null;
  source?: string | null;
  asOf?: string | null;
}

// Чистая арифметика: данные и их происхождение проверяет вызывающая сторона.
export class CalculationError extends RangeError {}

function finite(value: number, name: string) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`Некорректное значение: ${name}`);
  return value;
}
function amountValue(value: number) {
  if (finite(value, 'сумма') < 0) throw new RangeError('Сумма не может быть отрицательной');
  return value;
}
function rateValue(value: number) {
  if (finite(value, 'доходность') < -100) throw new CalculationError('Доходность не может быть ниже −100%');
  return value;
}
function money(value: number) {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER / 100)
    throw new CalculationError('Результат вне допустимого диапазона');
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

// Сохраняем знак до выделения числовой части, включая пробел перед цифрой.
export function normalizeRateSigns(text: string) {
  return text
    .replace(/(?<![а-яё])(?:минус|плюс)\s+(?=\d)/giu, (word) => (word.toLowerCase().startsWith('минус') ? '-' : '+'))
    .replace(/[−–—]/gu, '-')
    .replace(/([+-])\s+(?=\d)/gu, '$1');
}

export function compoundReturns(amount: number, percentages: number[]) {
  amountValue(amount);
  if (!Array.isArray(percentages) || !percentages.length)
    throw new TypeError('Нужны доходности за последовательные периоды');
  const result = percentages.reduce((value, rate) => value * (1 + rateValue(rate) / 100), amount);
  return {
    initial: amount,
    percentages: [...percentages],
    result: money(result),
    rounding: 'до копеек',
    excluded: 'Налоги и внешние расходы неизвестны и не учтены; расходы внутри доходности повторно не вычитаются.',
  };
}

// Однопериодная условная ставка: никаких скрытых пополнений или расходов.
export function conditionalReturn({
  amount,
  ratePercent,
  periodMonths,
  currency,
  noContributions,
  noAdditionalCosts,
}: {
  amount: number;
  ratePercent: number;
  periodMonths: number;
  currency: string;
  noContributions: boolean;
  noAdditionalCosts: boolean | undefined;
}) {
  amountValue(amount);
  rateValue(ratePercent);
  if (
    !Number.isSafeInteger(periodMonths) ||
    periodMonths < 1 ||
    periodMonths > 1200 ||
    currency !== 'RUB' ||
    noContributions !== true ||
    noAdditionalCosts !== true
  ) {
    throw new TypeError('Уточните срок, валюту, пополнения и дополнительные расходы');
  }
  return {
    initial: amount,
    ratePercent,
    periodMonths,
    currency,
    result: money(amount * (1 + ratePercent / 100)),
    assumption:
      'Условная доходность за весь указанный срок, без дополнительной капитализации, пополнений и дополнительных расходов.',
    limitation: 'Это условный расчёт, не прогноз и не гарантия; налоги отдельно не учтены.',
    rounding: 'до копеек',
  };
}

// Суммы принадлежат только словам пользователя и не являются данными брокера.
export function holdingAllocation(holdings: Holding[]) {
  if (!Array.isArray(holdings) || !holdings.length || holdings.length > 30)
    throw new TypeError('Нужны сообщённые вложения');
  const rows = holdings.map((h) => {
    if (!h || typeof h.query !== 'string' || !h.query.trim()) throw new TypeError('Уточните название фонда');
    if (h.amount != null) amountValue(h.amount);
    return { name: h.query, amount: h.amount ?? null, currency: h.currency ?? null };
  });

  if (
    !rows.every(
      (row): row is { name: string; amount: number; currency: string } => row.amount !== null && !!row.currency,
    )
  )
    return {
      rows,
      total: null,
      currency: null,
      limitation: 'Для распределения уточните сумму и валюту каждого фонда.',
    };
  const currency = rows[0].currency;
  if (!['RUB', 'CNY', 'USD', 'EUR'].includes(currency) || rows.some((row) => row.currency !== currency))
    return {
      rows,
      total: null,
      currency: null,
      limitation: 'Валюты различаются или не определены; без подтверждённого курса суммы не складываются.',
    };
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  if (total <= 0) return { rows, total: null, currency, limitation: 'Для расчёта долей нужна ненулевая общая сумма.' };
  money(total); // Проверяем диапазон до формирования долей.
  return {
    rows: rows.map((row) => ({ ...row, percent: Math.round((row.amount / total) * 10000) / 100 })),
    total: money(total),
    currency,
    limitation:
      'Распределение рассчитано по сообщённым суммам, а не по данным брокерского счёта. Разные фонды не гарантируют диверсификацию.',
    rounding: 'доли до двух знаков, суммы до копеек',
  };
}

// Внешняя надбавка или скидка считается только от явно заданной базы;
// неизвестная ставка никогда не становится нулевой.
export function externalExpenses({
  currency,
  entry,
  exit,
  period = null,
}: {
  currency: string;
  entry?: Expense | null;
  exit?: Expense | null;
  period?: { from: string; to: string } | null;
}) {
  if (!['RUB', 'CNY', 'USD', 'EUR'].includes(currency)) throw new TypeError('Уточните валюту расходов');
  const validDate = (value: unknown) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (
    period !== null &&
    (!period ||
      typeof period !== 'object' ||
      Array.isArray(period) ||
      !validDate(period.from) ||
      !validDate(period.to) ||
      period.from > period.to)
  )
    throw new TypeError('Уточните даты начала и окончания периода');
  const cost = (item: Expense | null | undefined, name: string) => {
    if (item == null) return { base: null, ratePercent: null, result: null, source: null, asOf: null };
    if (typeof item !== 'object' || Array.isArray(item)) throw new TypeError(`Некорректные данные: ${name}`);
    if (item.base != null) amountValue(item.base);
    if (item.ratePercent != null && (finite(item.ratePercent, name) < 0 || item.ratePercent > 100))
      throw new RangeError(`Некорректная ставка: ${name}`);
    const source = item.source;
    if (
      source != null &&
      (typeof source !== 'string' || (source !== 'user' && !/^https:\/\/finmayak\.com\/funds\/[1-9]\d*$/.test(source)))
    )
      throw new TypeError('Непроверенный источник расходов');
    const asOf = item.asOf ?? null;
    if (asOf !== null) {
      if (!validDate(asOf)) throw new TypeError('Некорректная дата расходов');
    }
    const { base, ratePercent } = item;
    if (base == null || ratePercent == null || source == null)
      return { base: base ?? null, ratePercent: ratePercent ?? null, result: null, source: source ?? null, asOf };
    return { base, ratePercent, result: money((base * ratePercent) / 100), source, asOf };
  };
  const entryCost = cost(entry, 'надбавка');
  const exitCost = cost(exit, 'скидка');
  return {
    currency,
    period: period === null ? null : { from: period.from, to: period.to },
    entry: entryCost,
    exit: exitCost,
    total:
      entryCost.result === null || exitCost.result === null
        ? null
        : money((entryCost.base * entryCost.ratePercent) / 100 + (exitCost.base * exitCost.ratePercent) / 100),
    method: 'Каждая известная ставка применяется к явно указанной базе соответствующей операции.',
    limitation:
      'Налоги, брокерские и другие неизвестные расходы не учтены. Расходы фонда, уже отражённые в доходности, повторно не вычитаются.',
    rounding: 'до копеек',
  };
}

// Каждая запись должна иметь месяц YYYY-MM и доходность за этот месяц.
export function historicalWindows(amount: number, observations: { month: string; percent: number }[], months: number) {
  amountValue(amount);
  if (!Number.isInteger(months) || months < 1 || !Array.isArray(observations))
    throw new TypeError('Некорректный период или история');
  const rows = observations.map(({ month, percent }) => {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month ?? '');
    if (!match) throw new TypeError('Некорректный месяц');
    return { month, percent: rateValue(percent), index: Number(match[1]) * 12 + Number(match[2]) - 1 };
  });
  for (let i = 1; i < rows.length; i++)
    if (rows[i].index <= rows[i - 1].index) throw new RangeError('Месяцы должны быть уникальны и упорядочены');
  const windows = [];
  for (let start = 0; start + months <= rows.length; start++) {
    const segment = rows.slice(start, start + months);
    if (segment[months - 1].index - segment[0].index !== months - 1) continue;
    const raw = segment.reduce((value, row) => value * (1 + row.percent / 100), amount);
    windows.push({ from: segment[0].month, to: segment[months - 1].month, raw });
  }
  if (!windows.length)
    return { count: 0, windows: [], limitation: 'Недостаточно непрерывной истории для выбранного срока.' };
  const sorted = windows.map((w) => w.raw).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    count: windows.length,
    windows: windows.map(({ from, to, raw }) => ({ from, to, result: money(raw) })),
    min: money(sorted[0]),
    median: money(median),
    max: money(sorted[sorted.length - 1]),
    losses: windows.filter((w) => w.raw < amount).length,
    limitation:
      'Прошлая частота убытков не является вероятностью будущих убытков; месячные данные не показывают внутримесячную динамику.',
  };
}

// Использует только нормализованную свежую карточку; отсутствующие месяцы
// разрывают историю и никогда не заменяются нулевой доходностью.
export function fundHistoricalWindows(details: FundDetails, amount: number, months: number) {
  if (
    !details ||
    !Array.isArray(details.monthlySeries) ||
    !Number.isSafeInteger(details.id) ||
    details.id <= 0 ||
    details.url !== `https://finmayak.com/funds/${details.id}`
  ) {
    throw new TypeError('Нужны проверенные подробности фонда');
  }
  const observations = details.monthlySeries.flatMap(({ month, fund }) =>
    fund === null ? [] : [{ month, percent: finite(fund, 'месячная доходность') * 100 }],
  );
  const result = historicalWindows(amount, observations, months);
  return {
    ...result,
    fund: details.name,
    source: details.url,
    amount,
    currency: 'RUB',
    months,
    observations: observations.length,
    coverage: observations.length
      ? { from: observations[0].month, to: observations[observations.length - 1].month }
      : null,
    payoutLimitation:
      'Полнота выплат в месячной истории не подтверждена; результат не является расчётом денежных выплат.',
    expenses: 'Налоги и внешние расходы неизвестны и не учтены; расходы внутри доходности повторно не вычитаются.',
    rounding: 'Денежные суммы округлены до копеек',
  };
}

export function regularBalance({
  initial,
  monthly,
  months,
  timing,
  rate,
  frequency,
}: {
  initial: number;
  monthly: number;
  months: number;
  timing: 'start' | 'end';
  rate: number;
  frequency: 'monthly' | 'effectiveAnnual';
}) {
  money(amountValue(initial));
  finite(monthly, 'операция');
  if (
    !Number.isInteger(months) ||
    months < 1 ||
    months > 1200 ||
    !['start', 'end'].includes(timing) ||
    !['monthly', 'effectiveAnnual'].includes(frequency)
  )
    throw new Error('Уточните срок, период ставки и момент операции.');
  const factor = (1 + rateValue(rate) / 100) ** (frequency === 'monthly' ? 1 : 1 / 12);
  let balance = initial;
  for (let i = 0; i < months; i++) {
    if (timing === 'start' && balance + monthly < 0) throw new CalculationError('Снятие превышает остаток.');
    balance = timing === 'start' ? (balance + monthly) * factor : balance * factor + monthly;
    if (balance < 0) throw new CalculationError('Снятие превышает остаток.');
    money(balance);
  }
  return {
    deposited: money(initial + Math.max(monthly, 0) * months),
    withdrawn: money(Math.max(-monthly, 0) * months),
    income: money(balance - initial - monthly * months),
    balance: money(balance),
  };
}

export function withholding(base: number, rate: number) {
  money(amountValue(base));
  if (finite(rate, 'ставка') < 0 || rate > 100) throw new Error('Уточните ставку удержания.');
  const cost = (base * rate) / 100;
  return { cost: money(cost), remainder: money(base - cost) };
}
