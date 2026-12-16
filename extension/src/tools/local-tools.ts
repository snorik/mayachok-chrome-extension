import type { Holding } from '../dialogue/preferences';
import { normalizeRateSigns, holdingAllocation, regularBalance, withholding } from '../domain/calculations.ts';

// Модель выбирает действие. Числа извлекаются только из самой реплики.
export function action(name: string, description: string) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
    },
  };
}
export const allocationTool = action('holding_allocation', 'Рассчитать доли уже сохранённых позиций портфеля.');
export const cashTool = action(
  'cash_flow',
  'Регулярные ежемесячные взносы или снятия с капитализацией либо условное удержание с заданной базы.',
);
const fmt = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const number = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));

export function requestsAllocation(question: string) {
  return (
    /дол[ияюье]|распределени|веса/iu.test(question) &&
    /портфел|позици|вложени|моих фонд/iu.test(question) &&
    !/не\s+(?:считай|показывай)/iu.test(question)
  );
}

export function allocation(question: string, holdings: Holding[] | undefined) {
  if (!requestsAllocation(question)) throw new Error('Уточните запрос о долях портфеля.');
  if (!holdings?.length) return 'Для расчёта долей укажите названия фондов, суммы и валюты вложений.';
  const r = holdingAllocation(holdings);
  if (r.total === null) return r.limitation;
  return (
    r.rows.map((h) => h.name + ' — ' + fmt(h.amount) + ' ' + r.currency + ', ' + fmt(h.percent) + '%').join('\n') +
    '\nВсего ' +
    fmt(r.total) +
    ' ' +
    r.currency +
    '. ' +
    r.limitation +
    ' Округление до сотых.'
  );
}

export function cashFlow(question: string) {
  const q = normalizeRateSigns(question)
    .trim()
    .replace(/^(?:рассчитай|посчитай)(?:те)?\s+/iu, '')
    .replace(/[.!?]$/, '');
  const tax =
    /^(?:условное )?удержание (\d+(?:[.,]\d+)?)% (?:с базы|от) ([\d ]+(?:[.,]\d+)?)\s*(₽|RUB|USD|EUR|CNY)$/iu.exec(q);
  if (tax) {
    const { cost, remainder } = withholding(number(tax[2]), number(tax[1]));
    return `По вашим условиям удержание ${tax[1]}% с базы ${tax[2]} ${tax[3]} составит ${fmt(cost)} ${tax[3]}, остаток базы ${fmt(remainder)} ${tax[3]}. Округлено до сотых. Применимость ставки не проверялась.`;
  }
  if (/удержание /iu.test(q)) throw new Error('Уточните ставку и базу, например «удержание 10% с базы 200 ₽».');
  const m =
    /^(?:начальная сумма )?(\d[\d ]*(?:[.,]\d+)?)\s*(₽|RUB|USD|EUR|CNY),? (?:условная ставка )?(-?\d+(?:[.,]\d+)?)% (в месяц|эффективных годовых),? ежемесячная капитализация,? (\d+|два) месяц(?:а|ев)?,? (пополнение|взнос|снятие) (\d[\d ]*(?:[.,]\d+)?)\s*\2 в (начале|конце) каждого месяца,? без иных операций и удержаний$/iu.exec(
      q,
    );
  if (!m)
    throw new Error(
      'Уточните условия по образцу «10 000 ₽, 1% в месяц, ежемесячная капитализация, 2 месяца, взнос 1000 ₽ в конце каждого месяца, без иных операций и удержаний».',
    );
  const r = regularBalance({
    initial: number(m[1]),
    rate: number(m[3]),
    frequency: /месяц/iu.test(m[4]) ? 'monthly' : 'effectiveAnnual',
    months: /два/iu.test(m[5]) ? 2 : Number(m[5]),
    monthly: number(m[7]) * (/снятие/iu.test(m[6]) ? -1 : 1),
    timing: /начале/iu.test(m[8]) ? 'start' : 'end',
  });
  return `Ваши условия — ${q}. Внесено ${fmt(r.deposited)}, снято ${fmt(r.withdrawn)}, доход ${fmt(r.income)}, удержания 0, итог ${fmt(r.balance)} ${m[2]}. Все суммы в ${m[2]}, округлены до сотых. Условный расчёт без прогноза.`;
}
