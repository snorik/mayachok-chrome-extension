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
const ordinals = ['перв', 'втор', 'трет', 'четверт', 'пят', 'шест', 'седьм', 'восьм', 'девят', 'десят'];
export function position(key: string, count: number, numbered: boolean) {
  const word = key.replace(/^(?:я )?(?:выбираю|давайте|возьмем) /u, '').replace(/ (?:вариант|фонд)$/u, '');
  if (/^последн(?:ий|яя|ее|его|ем|ему)$/u.test(word)) return count - 1;
  const ordinal = ordinals.findIndex((stem) =>
    new RegExp('^' + stem + '(?:ый|ой|ий|ое|ее|ая|ого|его|ым|им|ьим|ому|ему|ом|ем|ьего|ьем|ья|ье)$', 'u').test(word),
  );
  if (ordinal >= 0) return ordinal;
  if ((numbered && /^\d+$/u.test(word)) || /^(?:(?:вариант|номер|фонд)\s*\d+|\d+-(?:й|ый|ой|е|ое))$/u.test(word))
    return Number(word.match(/\d+/u)?.[0]) - 1;
  if (
    /^(?:да,? )?(?:вот |именно )?(?:этот|тот|он|да|нет|другой|не понял[а]?|нет,? другой)(?: фонд| вариант)?$/u.test(
      word,
    )
  )
    return -1;
  return undefined;
}

export function resolveChoice(d: Dialogue | undefined, input: string) {
  if (!d?.pending) return;
  const key = normalize(input)
    .replace(/[.!]+$/u, '')
    .trim();
  if (d.detailsQuestion) {
    const matches = d.list.filter((f) => [f.name, f.ticker, f.isin].some((v) => v && normalize(v) === key));
    const index = position(key, d.list.length, true);
    if (!matches.length && index == null && !/^[a-z0-9]{2,12}$/u.test(key)) return;
    const fund = matches.length
      ? matches.length === 1
        ? matches[0]
        : undefined
      : index == null
        ? undefined
        : d.list[index];
    return { kind: 'fundChoice' as const, fund, question: d.detailsQuestion, frame: d.frame };
  }
  const field = d.awaiting;
  if (d.unitValue == null || (field !== 'risk' && field !== 'horizon') || d.work?.paused || d.proposal) return;
  const unit = selectedUnit(field, key);
  if (unit) return { kind: 'unitChoice' as const, unit };
  if (position(key, units[field].length, false) != null)
    return { kind: 'units' as const, field, value: d.unitValue, answer: unitQuestion(field, d.unitValue) };
  return undefined;
}

export function selectedUnit(field: keyof typeof units, key: string) {
  const options = units[field];
  const index = position(key, options.length, false);
  const option = index == null ? options.find(([label]) => label === key) : options[index];
  return option?.[1];
}
