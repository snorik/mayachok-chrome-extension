import type { FundReference } from '../domain/fund';
import type { Dialogue } from './state';
import { isRecord } from '../validation';
import { position, refersToFund } from './choice';
import { planScope } from './fund-plan';
import type { Meaning } from './contract';

const subjects = {
  holdings:
    /состав|внутри|вложен[а-яё]*\s+фонд|во\s+что.{0,30}(?:влож|вклад|инвестир)|куда.{0,25}(?:вклад|инвестир)|держит|портфел[ье]/iu,
  costs: /расход|комис+и|издерж|надбав|скидк|услови[яй]\s+(?:вход|выход)|(?:вход|выход)[аи]?\s+из\s+фонд|выйд/iu,
  payout: /выплат/iu,
  risk: /риск|просад|убыт|волатильност/iu,
  rating: /рейтинг|зв[её]зд/iu,
  returns: /доходност|прошл[а-яё]*\s+результат/iu,
};
export type Subject = keyof typeof subjects;
export function topicsOf(text: string) {
  const keys = Object.keys(subjects) as Subject[];
  const exact = keys.filter((key) => subjects[key].test(text));
  if (exact.length) return exact;
  // Допускаем одну перестановку соседних букв только для названия темы.
  // Тикеры, параметры и позиции всегда остаются дословными.
  const possible = new Set<Subject>();
  for (const [word] of text.matchAll(/[а-яё]{5,24}/giu)) {
    for (let i = 1; i < word.length; i++) {
      const variant = word.slice(0, i - 1) + word[i] + word[i - 1] + word.slice(i + 1);
      for (const key of keys) if (subjects[key].test(variant)) possible.add(key);
    }
  }
  return possible.size === 1 ? [...possible] : [];
}
export type AnswerFrame = { operation: 'details' | 'compare' | 'overlap'; topics: Subject[] };
export function restoreFrame(value: unknown): AnswerFrame | undefined {
  if (!isRecord(value)) return;
  const { operation, topics } = value;
  if (operation !== 'details' && operation !== 'compare' && operation !== 'overlap') return;
  if (
    !Array.isArray(topics) ||
    topics.length > Object.keys(subjects).length ||
    !topics.every((k) => typeof k === 'string' && Object.hasOwn(subjects, k))
  )
    return;
  return { operation, topics };
}
export type ReadTurn = { kind: 'inspect'; funds: FundReference[]; simple: boolean; frame: AnswerFrame };
type Resolution =
  | ReadTurn
  | { kind: 'chat'; answer: string }
  | { kind: 'fundChoice'; question: string; frame?: AnswerFrame };

// Привязка только к объектам, которые видел пользователь. Модель может подсказать
// смысл вопроса, но не идентификатор, порядок списка или финансовое значение.
export function resolveSubject(d: Dialogue, text: string, meaning?: Meaning): Resolution | undefined {
  const scope = planScope(text, d);
  const q = scope.question.toLowerCase().replace(/ё/g, 'е').trim();
  if (
    scope.blocked ||
    /[a-z\d«»"]|страниц|открыт|исключ|убер|оставь|похож|аналог|найд|подбер|другие|истори|срок|месяц|год|рассчит|посчитай|что такое|что значит|как устроен|почему|хочу|готов|денежного рынка/iu.test(
      q,
    ) ||
    /(?:^|\s)не\s/u.test(q)
  )
    return;
  const simple =
    /простыми|попроще|проще|покороче|короче|без термин|по-человечески/u.test(q) || meaning?.reply === 'simplify';
  const topics = topicsOf(q);
  if (meaning?.reply === 'holdings' && !topics.length) topics.push('holdings');
  const previous = /предыдущ|прошл(?:ый|ого|ому)/u.test(q);
  const singular = refersToFund(q);
  const both = /(?<![а-я])об(?:а|оих|оим|оими)(?![а-я])/u.test(q);
  const plural = both || /(?<![а-я])(?:они|них|ними|их|эти|этих|них-то|всех)(?![а-я])/u.test(q);
  const compare = /сравн|сопостав|разниц|отлич|меньше|ниже|выше|больше|дешев|дороже|у кого/u.test(q);
  const overlap = /пересе[чк]|общи[ех] эмитент/u.test(q);
  const list = previous && /спис/u.test(q) ? d.previousList : d.list;
  const positions = [
    ...new Set(
      (q.match(/[а-я]+/gu) ?? []).flatMap((word) => {
        const i = position(word, list?.length ?? 0, false);
        return i != null && i >= 0 ? [i] : [];
      }),
    ),
  ];
  const single =
    previous && !/спис/u.test(q) ? d.previousFocus : (d.focus ?? (d.list.length === 1 ? d.list[0] : undefined));
  const hasTarget = positions.length || singular || plural || previous;
  const short = q.split(/\s+/u).length <= 4;
  if (!d.list.length && !d.focus) return;
  if (!hasTarget && !simple && !(topics.length && short && d.focus) && !(compare && topics.includes('costs'))) return;
  if (!hasTarget && /фонд[а-я]*\s+[а-я]+$/u.test(q)) return;
  if (
    !simple &&
    !topics.length &&
    !compare &&
    !overlap &&
    !positions.length &&
    !previous &&
    !(short && hasTarget && d.frame)
  )
    return;
  if (!topics.length && !simple && !compare && !overlap && !short && !previous) return;
  if (simple && !d.frame && !topics.length) return;
  if (compare && /отлич|разниц|хуже|лучше/u.test(q) && positions.length === 1) return;
  const ask = { kind: 'chat' as const, answer: 'Какие фонды вы имеете в виду? Укажите тикеры или позиции в списке.' };
  const pair = d.compared ?? list;
  const group = plural || compare || overlap || (simple && d.frame?.operation !== 'details' && !hasTarget);
  if (both && pair?.length !== 2) return { ...ask, answer: 'Какие два фонда сравнить?' };
  if (positions.some((i) => !list?.[i]) || (!list && previous && /спис/u.test(q))) return ask;
  let funds = positions.map((i) => list![i]);
  if (singular && compare && !funds.length) return ask;
  if (singular && funds.length && compare) {
    if (!single || funds.some((f) => f.id === single.id)) return ask;
    funds = [single, ...funds];
  } else if (!funds.length) {
    if (group) funds = (both ? pair : list) ?? [];
    else if (single) funds = [single];
    else if (!previous && d.list.length > 1)
      return { kind: 'fundChoice', question: text, frame: { operation: 'details', topics } };
  }
  if (!funds.length || funds.length > 3 || (group && funds.length < 2) || funds.some((f) => d.excluded.includes(f.id)))
    return ask;
  const operation =
    funds.length === 1 ? 'details' : overlap || (simple && d.frame?.operation === 'overlap') ? 'overlap' : 'compare';
  return {
    kind: 'inspect',
    funds,
    simple,
    frame: { operation, topics: topics.length ? topics : ((!compare && !overlap ? d.frame?.topics : undefined) ?? []) },
  };
}
