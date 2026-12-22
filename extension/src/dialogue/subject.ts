import { isIdentifier, quotedNames, fundWords } from './fund-identifiers';
import type { FundReference } from '../domain/fund';
import type { Dialogue } from './state';
import { isRecord } from '../validation';
import type { Meaning } from './contract';

export const subjects = [
  'holdings',
  'costs',
  'payout',
  'risk',
  'rating',
  'returns',
  'prices',
  'flows',
  'rating_history',
  'gold',
] as const;
export type Subject = (typeof subjects)[number];
function isSubject(value: unknown): value is Subject {
  return subjects.some((key) => key === value);
}
export type AnswerFrame = {
  operation: 'details' | 'compare' | 'overlap';
  topics: Subject[];
  direction?: 'min' | 'max';
};
export function restoreFrame(value: unknown): AnswerFrame | undefined {
  if (!isRecord(value)) return;
  const { operation, topics, direction } = value;
  if (operation !== 'details' && operation !== 'compare' && operation !== 'overlap') return;
  if (!Array.isArray(topics) || topics.length > subjects.length || !topics.every(isSubject)) return;
  return { operation, topics, ...(direction === 'min' || direction === 'max' ? { direction } : {}) };
}
export type ReadTurn = {
  kind: 'inspect';
  funds: FundReference[];
  simple: boolean;
  explain?: boolean;
  frame: AnswerFrame;
};
type Resolution =
  | ReadTurn
  | { kind: 'chat'; answer: string; clarifyComparison?: boolean }
  | { kind: 'fundChoice'; question: string; frame: AnswerFrame };

export function researchFields(m: Meaning, previous?: AnswerFrame) {
  const simple = m.reply === 'simplify';
  const inherit = m.metric === 'inherit' || m.reply === 'clarify_result' || simple;
  const topics = [
    ...new Set([m.metric, m.secondary_metric, m.reply === 'holdings' ? 'holdings' : undefined].filter(isSubject)),
  ];
  if (!topics.length && inherit && previous) topics.push(...previous.topics);
  const direction =
    m.direction === 'min' || m.direction === 'max' ? m.direction : inherit ? previous?.direction : undefined;
  return { simple, topics, ...(direction ? { direction } : {}) };
}

// Имена в ответе модели должны быть дословными цитатами. Для сопоставления
// с уже показанными названиями допускаем различия в типографике.
function namedFunds(d: Dialogue, m: Meaning, text: string) {
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').trim();
  const tokens = (s: string) => ' ' + fundWords(normalize(s)).join(' ') + ' ';
  const found: FundReference[] = [];
  for (const name of [m.first_query, m.second_query, m.third_query]) {
    if (name === undefined) continue;
    if (typeof name !== 'string' || !normalize(text).includes(normalize(name)) || !tokens(name).trim()) return;
    const matches = d.list.filter(
      (f) =>
        tokens(f.name).includes(tokens(name)) ||
        [f.ticker, f.isin].some((id) => id && normalize(id) === normalize(name)),
    );
    if (matches.length !== 1 || found.some((f) => f.id === matches[0].id)) return;
    found.push(matches[0]);
  }
  return found;
}

export function resolveSubject(d: Dialogue, text: string, m: Meaning): Resolution | undefined {
  const comparable =
    d.frame?.operation === 'compare' && d.compared && (d.last?.type === 'compare' || d.last?.type === 'clarify');
  const { simple, topics, direction } = researchFields(m, d.frame);
  // В сравнении явно перечисленные значения ограничивают множество объектов.
  // Не расширяем его до всего списка даже при ошибке в reference.
  const quoted = quotedNames(text);
  const explicit = m.first_query || (quoted.length && (m.reply === 'compare' || m.reply === 'clarify_result'));
  const ref =
    explicit && m.reference !== 'new'
      ? 'named'
      : (m.reference ??
        (m.reply === 'clarify_result'
          ? 'comparison'
          : simple && d.frame?.operation !== 'details'
            ? 'comparison'
            : simple || m.reply === 'holdings'
              ? 'focus'
              : undefined));
  if (ref === 'named' && !d.list.length) return;
  if (ref === 'list' && !d.list.length)
    return { kind: 'chat', answer: 'Я ещё не показывал фонды. Какие фонды сравнить? Укажите названия или группу.' };
  if (!ref || ref === 'new' || ref === 'page') return;
  const ask = {
    kind: 'chat' as const,
    answer: 'Какие фонды вы имеете в виду? Укажите тикеры или позиции в списке.',
    clarifyComparison: !!comparable,
  };
  const frame: AnswerFrame = { operation: 'details', topics, ...(direction ? { direction } : {}) };
  const list = ref === 'previous_list' ? d.previousList : d.list;
  let funds: FundReference[] | undefined;
  switch (ref) {
    case 'named': {
      if (quoted.length > 3) return ask;
      const [first_query, second_query, third_query] = quoted;
      funds = namedFunds(d, quoted.length ? { ...m, first_query, second_query, third_query } : m, text);
      break;
    }
    case 'comparison':
      funds = comparable || (simple && d.frame?.operation === 'overlap') ? d.compared : undefined;
      break;
    case 'list':
    case 'previous_list':
      funds = list;
      break;
    case 'previous_focus':
      funds = d.previousFocus ? [d.previousFocus] : undefined;
      break;
    case 'focus': {
      const focus = d.focus ?? (d.list.length === 1 ? d.list[0] : undefined);
      if (!focus && d.list.length > 1) return { kind: 'fundChoice', question: text, frame };
      if (focus) funds = [focus];
      break;
    }
  }
  if (m.position !== undefined && list && (ref === 'list' || ref === 'previous_list')) {
    funds = [];
    for (const n of [m.position, m.second_position]) {
      if (n === undefined) continue;
      if (typeof n !== 'number') return ask;
      const fund = list[n === -1 ? list.length - 1 : n - 1];
      if (!fund) return ask;
      funds.push(fund);
    }
  }
  if (
    !funds?.length ||
    funds.length > 3 ||
    new Set(funds.map((f) => f.id)).size !== funds.length ||
    funds.some((f) => d.excluded.includes(f.id))
  )
    return ask;
  const tickers = fundWords(text).filter(isIdentifier);
  if (
    tickers.some(
      (id) =>
        !['RUB', 'CNY', 'EUR', 'USD', 'ISIN'].includes(id) && !funds.some((f) => f.ticker === id || f.isin === id),
    )
  )
    return ask;
  if ((m.objective === 'compare' || m.objective === 'overlap' || m.reply === 'clarify_result') && funds.length < 2)
    return ask;
  if (m.count === 2 && funds.length !== 2) return { ...ask, answer: 'Какие два фонда сравнить?' };
  if (m.count !== undefined && m.count !== funds.length) return ask;
  if (funds.length > 1) {
    frame.operation = m.objective === 'overlap' || (simple && d.frame?.operation === 'overlap') ? 'overlap' : 'compare';
    if ((direction || m.reply === 'clarify_result') && topics.length !== 1)
      return { ...ask, answer: 'Какой показатель сравнить у этих фондов — расходы, доходность или риск?' };
  }
  return { kind: 'inspect', funds, simple, frame, ...(m.reply === 'clarify_result' ? { explain: true } : {}) };
}
