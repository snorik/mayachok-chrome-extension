import { missingSavingsField, describeSavings, readSavings, savingsQuestion, type Savings } from '../domain/savings';
import { currencyEvidence, numericEvidence, type Preferences } from './preferences';
import type { Work, Settings } from './workspace';

export function savingsTask(
  input: string,
  raw: Record<string, unknown>,
  work: Work,
  settings: Settings,
  profile: Preferences,
) {
  const continuing = work.active === 'savings';
  const start =
    /накопить на |накопить к |накопить \d|купить (?:машин|квартир|авто|дом)|рассчитай (?:цель|накопления)|план накоплен/u.test(
      input,
    );
  const resume = !!work.savings && /верн.*(?:расч[её]т|накоплен)|моя финансовая цель/u.test(input);
  if (
    !start &&
    !resume &&
    !(
      continuing &&
      (/\d|тыс|миллион|млн|лет|месяц|взнос|с нуля|полтора/u.test(input) || numericEvidence(input, 'months').size > 0) &&
      !/фонд|пиф|акци|сравн|риск|процент|%/u.test(input)
    ) &&
    !(raw.reply === 'savings' && /накоп|отлож|взнос|цели|покупк/u.test(input))
  )
    return;
  const p: Savings = start && !continuing ? {} : { ...work.savings };
  const result = (answer: string) => ({ answer, work: { ...work, active: 'savings' as const, savings: p } });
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
  const patch: Savings = {};
  if (periods.length) patch.months = periods[0];
  for (const clause of normalized.split(/[,;.!?](?!\d)|\s+(?:и|а|но)\s+/u)) {
    const values = [...numericEvidence(clause, 'money')];
    if (values.length !== 1) continue;
    const [v] = values;
    if (/ежемесяч|в месяц|каждый месяц|откладыва|пополня|взнос/u.test(clause)) patch.monthly = v;
    else if (/есть|сейчас|старт|уже|на руках|отложено/u.test(clause)) patch.initial = v;
    else if (/накопить|стоим|цена|цель|нужно|хочу|стоит/u.test(clause)) patch.target = v;
  }
  // Однозначный ответ на активный вопрос имеет приоритет над предположением модели.
  const next = missingSavingsField(p);
  const unassigned = () => amounts.filter((v) => ![patch.initial, patch.monthly, patch.target].includes(v));
  if (continuing && next && next !== 'months' && patch[next] == null && unassigned().length === 1)
    patch[next] = unassigned()[0];
  for (const [key, value] of [
    ['initial', raw.amount],
    ['monthly', raw.monthly],
    ['target', raw.target],
  ] as const) {
    if (typeof value === 'number' && unassigned().includes(value) && patch[key] == null && p[key] == null)
      patch[key] = value;
  }
  const remaining = unassigned();
  if (remaining.length === 1 && next && next !== 'months' && patch[next] == null) patch[next] = remaining[0];
  if (unassigned().length > 0) return result('Уточните отдельно стартовую сумму, цель и ежемесячный взнос.');
  if (continuing && /^\d[\d ]*$/u.test(input) && next && next !== 'months')
    patch[next] = Number(input.replaceAll(' ', ''));
  if (next === 'months' && /^\d+$/.test(input))
    return result('Уточните срок с единицей, например «5 лет» или «18 месяцев».');
  if (/с нуля/u.test(input)) patch.initial = 0;
  if (/без (?:пополнений|взносов)/u.test(input)) patch.monthly = 0;
  if (Object.keys(readSavings(patch)).length !== Object.keys(patch).length)
    return result('Проверьте суммы и срок. Нужен положительный срок до 1 200 целых месяцев и положительная цель.');
  if (start && profile.currency === 'RUB' && profile.amount != null && patch.initial == null && p.initial == null)
    p.initial = profile.amount;
  Object.assign(p, patch);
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
      describeSavings(p, settings.detail === 'full'),
  );
}
