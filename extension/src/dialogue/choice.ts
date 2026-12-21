import type { Dialogue } from './state';
import type { FundReference } from '../domain/fund';

const units = {
  horizon: [
    ['месяцев', 'months'],
    ['лет', 'years'],
  ],
  risk: [
    ['проценты', 'percent'],
    ['сумма в деньгах', 'money'],
  ],
} as const;
export function matchesUnitPosition(field: keyof typeof units, index: number, unit: unknown) {
  return units[field][index - 1]?.[1] === unit;
}
export function unitQuestion(field: keyof typeof units, value: number | string) {
  return value + ' — это ' + units[field].map(([label]) => label).join(' или ') + '?';
}
export function candidateQuestion(funds: FundReference[], links = true) {
  return (
    'Нашлось несколько фондов. Уточните тикер, ISIN или полное название либо выберите номер:\n' +
    funds
      .map((f, i) => `${i + 1}. ${f.name} (${f.ticker || f.isin || 'без тикера'})${links ? '\n' + f.url : ''}`)
      .join('\n\n')
  );
}
export function refersToFund(question: string) {
  return /(?<![а-яё])(?:он|его|него|нему|ней|нём|нем|этот|этого|этому|этом|эта|эту|тот)(?![а-яё])/iu.test(question);
}
const normalize = (s: string) => s.replace(/№/gu, 'номер ').normalize('NFKC').toLowerCase().replace(/ё/g, 'е').trim();
export function resolveChoice(d: Dialogue | undefined, input: string, meaning: import('./contract').Meaning) {
  if (!d?.pending) return;
  const key = normalize(input)
    .replace(/[.!]+$/u, '')
    .trim();
  if (d.detailsQuestion) {
    if (meaning.reply !== 'details' && meaning.reply !== 'ambiguous' && meaning.reply !== 'clarify_result') return;
    if (meaning.reference === 'new' || meaning.reference === 'page') return;
    const matches = d.list.filter((f) => [f.name, f.ticker, f.isin].some((v) => v && normalize(v) === key));
    const index =
      meaning.reply === 'ambiguous'
        ? -1
        : typeof meaning.position === 'number'
          ? meaning.position === -1
            ? d.list.length - 1
            : meaning.position - 1
          : undefined;
    if (!matches.length && index == null && !/^[a-z0-9]{2,12}$/u.test(key)) return;
    const fund = matches.length
      ? matches.length === 1
        ? matches[0]
        : undefined
      : index == null
        ? undefined
        : d.list[index];
    if (index != null && index >= 0 && !matches.length && /^[a-z0-9]{2,12}$/u.test(key))
      return { kind: 'fundChoice' as const, question: d.detailsQuestion, frame: d.frame };
    return { kind: 'fundChoice' as const, fund, question: d.detailsQuestion, frame: d.frame };
  }
  return undefined;
}
