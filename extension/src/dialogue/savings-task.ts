import { missingSavingsField, describeSavings, readSavings, savingsQuestion, type Savings } from '../domain/savings';
import { currencyEvidence, numericEvidence } from './preferences';
import type { Work, Settings } from './workspace';

export function savingsTask(input: string, raw: Record<string, unknown>, work: Work, settings: Settings) {
  const continuing = work.active === 'savings';
  const start = raw.reply === 'start_savings' || (!work.savings && raw.reply === 'savings');
  if (!start && raw.reply !== 'savings' && raw.reply !== 'resume_savings') return;
  if (raw.reply === 'resume_savings' && !work.savings)
    return {
      answer: 'Плана накоплений пока нет. Сколько хотите накопить?',
      work: { ...work, active: 'savings' as const, savings: {} },
    };
  const p: Savings = start && !continuing ? {} : { ...work.savings };
  const saved = start && !continuing ? { ...work, reserve: undefined, savingsSources: undefined } : { ...work };
  const fail = (answer: string) => ({ answer, work });
  const result = (answer: string) => ({
    answer:
      saved.reserve && !saved.reserve.amount
        ? 'Нужно ли оставить часть денег в доступе? Если да, укажите размер резерва в рублях.'
        : answer,
    work: { ...saved, active: 'savings' as const, savings: p },
  });
  if (raw.reply === 'resume_savings') {
    const reserve = saved.reserve?.amount;
    return result(
      reserve && p.initial != null
        ? 'Исключаю резерв ' +
            reserve +
            ' ₽ из стартовой суммы. ' +
            describeSavings({ ...p, initial: p.initial - reserve }, settings.detail === 'full')
        : describeSavings(p, settings.detail === 'full'),
    );
  }
  if (/(?:^|\s)[−-]\s*\d/u.test(input)) return result('Для накоплений укажите неотрицательные суммы.');
  if (currencyEvidence(input).some((x) => x !== 'RUB') || /валют|тенге|фунт|лир/u.test(input))
    return result('Этот расчёт доступен в рублях. Укажите все суммы в рублях без пересчёта валют.');
  const normalized = input
    .replace(/миллиона полтора|полтора миллиона/gu, '1,5 млн')
    .replace(/полмиллиона/gu, '500 тыс');
  const periods = [...numericEvidence(normalized, 'months')];
  if (periods.length > 1) return result('Какой один срок взять для расчёта?');
  if (/\d+\s*[-–—]\s*\d+/u.test(input)) return result('Укажите одно значение для расчёта вместо диапазона.');
  const amounts = [...numericEvidence(normalized, 'money')];
  const quote = typeof raw.reserve_quote === 'string' ? raw.reserve_quote.trim().toLowerCase() : '';
  if (quote && quote.length <= 360 && input.includes(quote)) {
    const value = raw.reserve;
    if (value === undefined) saved.reserve = { source: quote };
    else if (
      typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value > 0 &&
      numericEvidence(quote, 'money').has(value) &&
      amounts.includes(value)
    ) {
      saved.reserve = { source: quote, amount: value };
      amounts.splice(amounts.indexOf(value), 1);
    } else return fail('Уточните сумму резерва.');
  }
  const patch: Savings = {};
  if (periods.length) patch.months = periods[0];
  // Назначение каждой суммы приходит из interpret_turn. Принимаем только
  // подтверждённые в этой реплике значения, в том числе при исправлениях.
  const next = missingSavingsField(p);
  for (const [field, value] of [
    ['initial', raw.amount],
    ['monthly', raw.monthly],
    ['target', raw.target],
  ] as const) {
    if (typeof value === 'number' && amounts.includes(value)) {
      if ([patch.initial, patch.monthly, patch.target].includes(value))
        return fail('Уточните отдельно стартовую сумму, цель и ежемесячный взнос.');
      patch[field] = value;
    }
  }
  const remaining = amounts.filter((v) => ![patch.initial, patch.monthly, patch.target].includes(v));
  if (
    remaining.length === 1 &&
    next &&
    next !== 'months' &&
    patch[next] == null &&
    raw.amount == null &&
    raw.monthly == null &&
    raw.target == null
  )
    patch[next] = remaining[0];
  else if (remaining.length) return fail('Уточните отдельно стартовую сумму, цель и ежемесячный взнос.');
  if (continuing && /^\d[\d ]*$/u.test(input) && next && next !== 'months')
    patch[next] = Number(input.replaceAll(' ', ''));
  if (next === 'months' && /^\d+$/.test(input))
    return result('Уточните срок с единицей, например «5 лет» или «18 месяцев».');
  if (raw.amount === 0 && /с нуля/u.test(input)) patch.initial = 0;
  if (raw.monthly === 0 && /без (?:пополнений|взносов)/u.test(input)) patch.monthly = 0;
  if (Object.keys(readSavings(patch)).length !== Object.keys(patch).length)
    return fail('Проверьте суммы и срок. Нужен положительный срок до 1 200 целых месяцев и положительная цель.');
  if (saved.reserve?.amount) {
    const initial = patch.initial ?? p.initial;
    if (initial == null || initial < saved.reserve.amount) return fail('Уточните общую сумму и размер резерва.');
  }
  saved.savingsSources = {
    ...saved.savingsSources,
    ...Object.fromEntries(Object.keys(patch).map((k) => [k, input.slice(0, 360)])),
  };
  Object.assign(p, patch);
  const available =
    saved.reserve?.amount && p.initial != null ? { ...p, initial: p.initial - saved.reserve.amount } : p;
  const summary = [
    p.initial != null && 'старт ' + p.initial.toLocaleString('ru-RU') + ' ₽',
    p.target && 'цель ' + p.target.toLocaleString('ru-RU') + ' ₽',
    p.months && 'срок ' + p.months + ' мес.',
    p.monthly != null && 'взнос ' + p.monthly.toLocaleString('ru-RU') + ' ₽',
  ]
    .filter(Boolean)
    .join(', ');
  return result(
    (summary && savingsQuestion(p) ? 'Для расчёта беру ' + summary + '\n\n' : '') +
      (saved.reserve?.amount ? 'Исключаю резерв ' + saved.reserve.amount + ' ₽ из стартовой суммы. ' : '') +
      describeSavings(available, settings.detail === 'full'),
  );
}
