import { isRecord } from '../validation';

const bounds = { initial: [0, 1e15], target: [1, 1e15], monthly: [0, 1e15], months: [1, 1200] };
export type Savings = Partial<Record<keyof typeof bounds, number>>;
export function readSavings(raw: unknown): Savings {
  const result: Savings = {};
  if (isRecord(raw))
    for (const key of Object.keys(bounds) as (keyof Savings)[]) {
      const value = raw[key],
        [min, max] = bounds[key];
      if (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= min &&
        value <= max &&
        (key !== 'months' || Number.isInteger(value))
      )
        result[key] = value;
    }
  return result;
}
const money = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';
export function missingSavingsField(p: Savings) {
  return (['target', 'months', 'initial', 'monthly'] as const).find((field) => p[field] == null);
}
export function savingsQuestion(p: Savings) {
  switch (missingSavingsField(p)) {
    case 'target':
      return p.months ? 'Какую сумму в рублях хотите накопить к этой дате?' : 'Какую сумму в рублях хотите накопить?';
    case 'months':
      return 'За сколько месяцев или лет хотите накопить эту сумму?';
    case 'initial':
      return 'Сколько рублей уже отложено? Если начинаете с нуля, напишите «0».';
    case 'monthly':
      return 'Сколько рублей готовы добавлять каждый месяц? Можно указать 0.';
    default:
      return null;
  }
}
export function describeSavings(plan: Savings, detailed = false) {
  const p = readSavings(plan);
  const question = savingsQuestion(p);
  if (question) return question;
  const { initial, monthly, target, months } = p as Required<Savings>;
  const total = initial + monthly * months;
  const gap = target - total;
  const payment = Math.max(0, Math.ceil((target - initial) / months));
  const lines = [
    `За ${months} мес. без доходности получится ${money(total)}. ${gap > 0 ? 'До цели ' + money(target) + ' не хватает ' + money(gap) : 'Цель ' + money(target) + ' достижима за счёт взносов'}.`,
    `Стартовая сумма ${money(initial)}, ежемесячный взнос ${money(monthly)}. Для цели без доходности нужно вносить ${money(payment)} в месяц.`,
  ];
  if (gap > 0 && total > 0) {
    // Взнос в конце месяца. Поиск месячной ставки монотонен при неотрицательных взносах.
    let lo = 0,
      hi = Math.expm1(Math.log(2) / 12);
    const balance = (rate: number) =>
      initial * (1 + rate) ** months + (monthly * Math.expm1(months * Math.log1p(rate))) / rate;
    if (balance(hi) >= target) {
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (balance(mid) >= target) hi = mid;
        else lo = mid;
      }
      const annual = Math.expm1(12 * Math.log1p(hi)) * 100;
      lines.push(
        `При текущих взносах для цели нужна постоянная доходность около ${annual.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}% годовых. Это расчёт, а не прогноз.`,
      );
    } else lines.push('Даже при условных 100% годовых цель не достигается. Можно пересмотреть сумму или срок.');
  }
  if (detailed)
    lines.push(
      `Сумма взносов за весь срок — ${money(monthly * months)}. Каждый дополнительный 1 000 ₽ в месяц добавит ${money(months * 1000)} без доходности.`,
    );
  lines.push('Взносы в конце месяца. Инфляция, расходы и налоги не учтены. Не является инвестиционной рекомендацией.');
  return lines.join('\n\n');
}
