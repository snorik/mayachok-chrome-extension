import { fundIdFromUrl } from '../browser/site-context';
import { isRecord } from '../validation';
import type { Dialogue } from './state';
import { referencedPositions } from './conversation';

const ambiguous = 'Какие фонды вы имеете в виду? Можно указать тикер или позицию в списке.';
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
  'План по последней реплике. До пяти действий. evidence дословно копируй из строки «Последнее сообщение» без пояснений. Для одного действия скопируй строку целиком, для нескольких выбери отдельные цитаты. Например, на «что во втором?» верни {"actions":[{"action":"details","target":"second","evidence":"что во втором?"}]}. При запрете действия верни clarify. Учитывай исправления. При сравнении перечисли всех участников отдельно. Для исторических окон calculate. Для позиции first/second/third, текущего фонда или короткого вопроса focus, явно открытой страницы page, списка all, пары pair. Для поиска статей или справки search_knowledge с none, для поиска фондов по теме search и похожих по названию similar без позиции используй none. Для запроса похожих с последующим сравнением выбери similar. Вопрос о составе — details. При сомнении clarify.';

type Decision = { kind: string; ids: number[]; message?: string };
export function checkPlan(raw: string, question: string, state: Dialogue, url: string | null): Decision {
  const ask = { kind: 'clarify', ids: [], message: ambiguous };

  const pair =
    state.last?.type === 'compare' && state.last.ids.length === 2 ? state.last.ids : state.list.map((f) => f.id);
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
      if (plan.actions.length === 1 && evidence.trim() !== question.trim()) return ask;
      if (action === 'search_knowledge')
        return target === 'none' && plan.actions.length === 1 ? { kind: action, ids: [] } : ask;
      if (action === 'search' && target !== 'none') return ask;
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
        const id = target === 'page' ? fundIdFromUrl(url) : (state.focus?.id ?? (list.length === 1 ? list[0] : null));
        if (!id) return ask;
        ids = [id];
      } else if (target === 'pair') {
        if (pair.length !== 2) return { ...ask, message: 'Какие два фонда сравнить?' };
        if (!['compare', 'overlap'].includes(action)) return ask;
        ids = pair;
      } else if (target === 'all') {
        if (!['list', 'compare', 'overlap', 'cheaper'].includes(action) || list.length === 0) return ask;
        ids = list;
      } else if (target !== 'none' || !['similar', 'search', 'clarify'].includes(action)) return ask;
      steps.push({ action, ids });
    }
    const active = steps.filter((s) => s.action !== 'keep');
    const kind = active[0]?.action;
    if (!kind || kind === 'clarify' || active.some((s) => s.action !== kind)) return ask;
    const ids = [...new Set(active.flatMap((s) => s.ids))];
    if (steps.some((s) => s.action === 'keep' && s.ids.some((id) => ids.includes(id)))) return ask;
    if (kind === 'similar' && ids.length > 1) return ask;
    if (
      kind === 'compare' &&
      ids.length === 1 &&
      state.last?.type === 'compare' &&
      pair.length === 2 &&
      pair.includes(ids[0])
    )
      return { kind, ids: pair };
    if (['compare', 'overlap'].includes(kind) && ![2, 3].includes(ids.length)) return ask;
    if ((kind === 'details' || kind === 'calculate') && ids.length !== 1) return ask;
    if (kind === 'exclude' && (!ids.length || ids.some((id) => !state.list.some((f) => f.id === id)))) return ask;
    if (ids.some((id) => state.excluded.includes(id))) return ask;
    return { kind, ids };
  } catch {
    return ask;
  }
}
