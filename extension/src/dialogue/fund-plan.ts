import { fundIdFromUrl } from '../browser/site-context';
import { isRecord } from '../validation';
import type { Dialogue } from './state';
import { referencedPositions, similarComparison, isCombinedFundResearch } from './conversation';

const page = /страниц|открыт[а-яё]*\s+(?:фонд|карточк)/iu;
const ordinal = /(?<![а-яё])(?:перв(?:ый|ого|ому|ом)|втор(?:ой|ого|ому|ом)|трет(?:ий|ьего|ьему|ьем))(?![а-яё])/iu;
const history = /истори|в прошлом|раньше менял/iu;
const similar = /похож|аналог|альтернатив|чем заменить|сходн/iu;
const pronoun = /(?<![а-яё])(?:его|него)(?![а-яё])/iu;
const two = /(?<![а-яё])об(?:а|оих|еих)(?![а-яё])/iu;
const clarify = 'Какие два фонда сравнить?';
const compare = /сравн|сопостав|отлич|разниц|хуже|лучше/iu;
const remove = /исключ|убер|убрат|удал|отброс|не (?:хочу|подходит|нравится)/iu;
const keep = /(?<![а-яё])остав|сохран|не (?:убир|убер|исключ|удал)/iu;
const negated =
  /(?<![а-яё])не\s+(?:(?:надо|нужно|стоит|хочу)\s+)?(?:сравн|сопостав|провер|разбир|разбер|показ|покаж|ищ|счита|рассчит|подбир|подбер)|без сравнен|сравн[а-яё]*\s+не (?:надо|нужно)/iu;
const correction = /(?<![а-яё])не\s+((?:перв|втор|трет)[а-яё]*)\s*,?\s+а\s+((?:перв|втор|трет)[а-яё]*)/iu;
const ambiguous = 'Какие фонды вы имеете в виду? Можно указать тикер или позицию в списке.';
export function contextId(question: string, state: Dialogue, url: string | null) {
  const active = fundIdFromUrl(url);
  if (page.test(question)) return active;
  return state.focus?.id ?? (state.list.length === 1 ? state.list[0].id : state.list.length ? null : active);
}

const kinds = [
  'details',
  'compare',
  'overlap',
  'exclude',
  'keep',
  'list',
  'similar',
  'cheaper',
  'search',
  'search_knowledge',
  'calculate',
  'clarify',
];
export const planTool = {
  function: {
    name: 'dialogue_plan',
    parameters: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: kinds },
              target: { type: 'string', enum: ['first', 'second', 'third', 'focus', 'page', 'all', 'pair', 'none'] },
              evidence: { type: 'string' },
            },
            required: ['action', 'target', 'evidence'],
            additionalProperties: false,
          },
        },
      },
      required: ['actions'],
      additionalProperties: false,
    },
  },
};
export const instruction =
  'План по последней реплике. До пяти действий. evidence дословно копируй из строки «Последнее сообщение» без пояснений. Для одного действия скопируй строку целиком, для нескольких выбери отдельные цитаты. Например, на «что во втором?» верни {"actions":[{"action":"details","target":"second","evidence":"что во втором?"}]}. Учитывай отрицания и исправления. Для исторических окон calculate. Для позиции first/second/third, текущего фонда или короткого вопроса focus, явно открытой страницы page, списка all, пары pair. Для поиска статей или справки search_knowledge с none, для поиска фондов по теме search и похожих по названию similar без позиции используй none. Для запроса похожих с последующим сравнением выбери similar. Вопрос о составе — details. При сомнении clarify.';

export function planScope(q: string, state: Dialogue) {
  const question = q
    .replace(correction, '$2')
    .replace(
      /(?<![а-яё])((?:перв|втор|трет)[а-яё]*)\s*[,—-]\s*(?:нет|точнее|вернее)\s*,?\s*((?:перв|втор|трет)[а-яё]*)/iu,
      '$2',
    );
  const named = /(?<![a-z])(?:[a-z]{2,6})(?![a-z])/iu.test(question);
  const blocked =
    negated.test(question) ||
    (named && (page.test(question) || ordinal.test(question) || /(?<![а-яё])не\s+[a-z]/iu.test(question)));
  const positional = ordinal.test(question) && !/месяц|год|квартал|очеред|раз\s/iu.test(question);
  const pair = two.test(question) && compare.test(question);
  const contextual =
    (history.test(question) &&
      /\d/.test(question) &&
      !/условн|ставк|годовых|пополн|процент|%/iu.test(question) &&
      !/\d{4}-\d{2}/.test(question)) ||
    positional ||
    similar.test(question) ||
    pair ||
    page.test(question) ||
    /состав|у него|у этого|объясни(?:те)? этот фонд|этого фонда|у неё|по нему|в нём/iu.test(question) ||
    (state.list.length > 0 &&
      /подешевле|дешевле|дешёвле|спис[ок]|пересеч|сравн|сопостав|убер|исключ|(?<![а-яё])остав/iu.test(question));
  return { question, blocked, contextual };
}
type Decision = { kind: string; ids: number[]; message?: string };
export function checkPlan(raw: string, question: string, state: Dialogue, url: string | null): Decision {
  const ask = { kind: 'clarify', ids: [], message: ambiguous };
  const dependent = similarComparison(question) || isCombinedFundResearch(question);
  const pair =
    state.last?.type === 'compare' && state.last.ids.length === 2 ? state.last.ids : state.list.map((f) => f.id);
  if (negated.test(question)) return { ...ask, message: 'Что хотите узнать о фондах?' };
  if (compare.test(question) && two.test(question) && pair.length !== 2) return { ...ask, message: clarify };
  try {
    const plan: unknown = JSON.parse(raw);
    if (
      !isRecord(plan) ||
      Object.keys(plan).length !== 1 ||
      !Array.isArray(plan.actions) ||
      !plan.actions.length ||
      plan.actions.length > 5
    )
      return ask;
    const steps: { action: string; ids: number[] }[] = [];
    for (const item of plan.actions) {
      if (!isRecord(item)) return ask;
      if (Object.keys(item).sort().join() !== 'action,evidence,target') return ask;
      const { action, target, evidence } = item;
      if (
        typeof action !== 'string' ||
        !kinds.includes(action) ||
        typeof evidence !== 'string' ||
        !evidence.trim() ||
        !question.includes(evidence) ||
        typeof target !== 'string'
      )
        return ask;
      if (action === 'search_knowledge')
        return target === 'none' && plan.actions.length === 1 ? { kind: action, ids: [] } : ask;
      // Отрицание перед цитатой тоже относится к действию.
      const clause = question.split(/[,;]|\s+а\s+/iu).find((part) => part.includes(evidence)) ?? question;
      if (
        action === 'exclude' &&
        /(?<![а-яё])не\s+(?:(?:надо|нужно|стоит)\s+)?(?:уб|исключ|удал|отброс)/iu.test(clause)
      )
        return ask;
      if (action === 'list' && (!/спис[ок]/iu.test(evidence) || !/верн|покаж|повтор/iu.test(evidence))) return ask;
      if (action === 'similar' && !similar.test(evidence)) return ask;
      if (action === 'calculate' && (!history.test(question) || !/\d/.test(question))) return ask;
      if (
        action === 'details' &&
        (similar.test(question) ||
          (history.test(question) && /\d/.test(question)) ||
          (/найд|подбер|ищи/iu.test(question) && !/состав|внутри/iu.test(question)))
      )
        return ask;
      if (action === 'exclude' && (!remove.test(clause) || keep.test(clause) || !remove.test(evidence))) return ask;
      if (action === 'keep' && (!keep.test(clause) || !keep.test(evidence))) return ask;
      if (
        action === 'compare' &&
        (!compare.test(question) || remove.test(question) || keep.test(question) || similar.test(question))
      )
        return ask;
      if (action === 'overlap' && !/пересеч|совпад|общи[ех]/iu.test(question)) return ask;
      if (
        action === 'details' &&
        (remove.test(question) || keep.test(question) || compare.test(question) || /пересеч/iu.test(question))
      )
        return ask;
      if (action === 'search' && (/состав|внутри/iu.test(question) || target !== 'none')) return ask;
      if (action === 'overlap' && (remove.test(question) || keep.test(question))) return ask;
      if (action === 'cheaper' && target !== 'all') return ask;
      if (action === 'list' && target !== 'all') return ask;
      const list = state.list.map((f) => f.id);
      const index = ['first', 'second', 'third'].indexOf(target);
      let ids: number[] = [];
      if (index >= 0) {
        const id = list[index];
        if (!id || !referencedPositions(evidence.replace(/\d/g, ' '), state.list).includes(id)) return ask;
        ids = [id];
      } else if (target === 'page' || target === 'focus') {
        if ((target === 'page') !== page.test(question) || (ordinal.test(question) && action !== 'compare')) return ask;
        if (target === 'page' && !page.test(evidence)) return ask;
        if (target === 'focus' && ordinal.test(question) && !state.focus) return ask;
        const id = contextId(question, state, url);
        if (!id) return ask;
        ids = [id];
      } else if (target === 'pair') {
        if (pair.length !== 2 || pronoun.test(question) || !['compare', 'overlap'].includes(action)) return ask;
        ids = pair;
      } else if (target === 'all') {
        if (
          !['list', 'compare', 'overlap', 'cheaper'].includes(action) ||
          pronoun.test(question) ||
          (two.test(question) && list.length !== 2)
        )
          return ask;
        ids = list;
      } else if (target !== 'none' || !['similar', 'search', 'clarify'].includes(action)) return ask;
      steps.push({ action, ids });
    }
    const active = steps.filter((s) => s.action !== 'keep');
    const kind = active[0]?.action;
    if (!kind || kind === 'clarify' || active.some((s) => s.action !== kind)) return ask;
    let ids = [...new Set(active.flatMap((s) => s.ids))];
    if (steps.some((s) => s.action === 'keep' && s.ids.some((id) => ids.includes(id)))) return ask;
    if (kind === 'similar' && ids.length > 1) return ask;
    if (kind === 'compare' && two.test(question) && ids.length !== 2) return { ...ask, message: clarify };
    if (kind === 'compare' && ordinal.test(question) && pronoun.test(question) && !state.focus) return ask;
    if (dependent && kind !== 'similar') return ask;
    if (ordinal.test(question)) {
      const mentioned = referencedPositions(question.replace(/\d/g, ' '), state.list);
      if (page.test(question) && mentioned.some((id) => id !== fundIdFromUrl(url))) return ask;
      if (mentioned.some((id) => !steps.some((s) => s.ids.includes(id)))) return ask;
      if (kind === 'compare' && mentioned.length === 1 && pronoun.test(question)) {
        if (!state.focus || state.focus.id === mentioned[0]) return ask;
        ids = [state.focus.id, mentioned[0]];
      } else if (kind === 'compare' && mentioned.length === 1 && pair.length === 2 && pair.includes(mentioned[0]))
        ids = pair;
      else if (ids.some((id) => !mentioned.includes(id))) return ask;
    }
    if (['compare', 'overlap'].includes(kind) && ![2, 3].includes(ids.length)) return ask;
    if ((kind === 'details' || kind === 'calculate') && ids.length !== 1) return ask;
    if (
      kind === 'exclude' &&
      ((!ordinal.test(question) && !state.focus) ||
        !ids.length ||
        ids.some((id) => !state.list.some((f) => f.id === id)))
    )
      return ask;
    return { kind, ids };
  } catch {
    return ask;
  }
}
