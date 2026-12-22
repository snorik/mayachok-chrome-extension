import type { QuestionContext } from './context';
import type { executeTurn } from './execute-turn';
import type { TaskDecision } from './task-manager';
type Result = Awaited<ReturnType<typeof executeTurn>>;
const normalized = (s: string) => s.trim().replace(/\s+/gu, ' ').toLowerCase();
export function finalize(c: QuestionContext, result: Result, decision?: TaskDecision) {
  const dialogue = { ...result.dialogue };
  const { reply } = result;
  result.dialogue = dialogue;
  if (decision?.turn.kind === 'inspect' && reply.funds.length) {
    const { frame, funds } = decision.turn;
    if (
      dialogue.last?.type !== frame.operation ||
      dialogue.frame?.direction !== frame.direction ||
      dialogue.frame?.topics.join() !== frame.topics.join() ||
      dialogue.last.ids.join() !== funds.map((f) => f.id).join() ||
      funds.length !== reply.funds.length ||
      funds.some((f, i) => f.id !== reply.funds[i].id || !reply.links.includes(f.url))
    )
      throw Error('Не удалось проверить результат исследования фондов.');
  }
  if (decision?.turn.kind === 'examples') {
    const { operation, count } = decision.turn;
    if (
      reply.funds.length > count ||
      new Set(reply.funds.map((f) => f.id)).size !== reply.funds.length ||
      reply.funds.some((f) => !reply.links.includes(f.url)) ||
      (operation !== 'list' && reply.funds.length >= 2 && dialogue.last?.type !== operation)
    )
      throw Error('Не удалось проверить результат исследования фондов.');
    if (reply.funds.length > 0 && reply.funds.length < count)
      reply.content =
        'В группе удалось проверить только ' +
        reply.funds.length +
        ' из ' +
        count +
        ' запрошенных фондов.\n\n' +
        reply.content;
  }
  const last = c.messages.at(-2);
  if (
    decision?.turn.kind === 'selection' &&
    !dialogue.awaiting &&
    (result.preferences.risk === 'no' || result.preferences.hard_loss_limit) &&
    last?.role === 'assistant' &&
    normalized(last.content) === normalized(reply.content)
  ) {
    reply.content =
      'Подтвердить отсутствие потерь нельзя. Какую группу показать для знакомства без оценки личного соответствия?';
    dialogue.pending = reply.asked = reply.content;
  }
  if (!reply.content.trim()) reply.content = 'Не удалось получить ответ. Что нужно проверить?';
  if (
    !reply.transient &&
    !reply.offerExamples &&
    !result.awaitingConfirmation &&
    !result.pendingConditional &&
    last?.role === 'assistant' &&
    normalized(last.content) === normalized(reply.content) &&
    decision?.intent !== 'summary' &&
    decision?.intent !== 'task' &&
    !dialogue.proposal &&
    dialogue.unitValue == null &&
    dialogue.awaiting &&
    dialogue.awaiting !== 'group' &&
    !decision?.profile?.changed
  ) {
    dialogue.work = { ...dialogue.work, paused: true };
    reply.content =
      'Похоже, я повторил вопрос. Сохранил уже указанные условия. Можем перейти к примерам или сравнить фонды по названиям.';
  }
  return result;
}

// Проверяем результат по типу операции и источникам, до генерации вступления.
export type Outcome = 'repair' | 'continue' | 'publish' | 'compose';

export function checkOutcome(decision: TaskDecision, result: Result, remaining?: string): Outcome {
  if (needsRepair(decision, result)) return 'repair';
  const { turn, intent } = decision;
  const { reply } = result;
  if (
    reply.offerExamples ||
    result.awaitingConfirmation ||
    result.pendingConditional ||
    result.pendingFundResearch ||
    turn.kind === 'units'
  )
    return 'publish';
  if (turn.kind === 'selection' && turn.needsQuestion) return 'continue';
  if (reply.asked) return turn.kind === 'selection' ? 'compose' : 'publish';
  if (turn.kind === 'conversation') return remaining && turn.subject !== 'clarification' ? 'continue' : 'publish';
  if (intent === 'clarify') return 'compose';
  if (remaining) return 'continue';
  if (
    turn.kind === 'lesson' ||
    (turn.kind === 'chat' &&
      !reply.transient &&
      !reply.links.some((link) => reply.content.includes(link)) &&
      !Array.from(reply.content).some((ch) => ch >= '0' && ch <= '9'))
  )
    return 'compose';
  // Готовые ответы не требуют ещё одного решения модели или пересказа.
  return 'publish';
}

function needsRepair(decision: TaskDecision, result: Result): boolean {
  const { reply, dialogue } = result;
  if (!reply.content.trim()) return true;
  if (decision.turn.kind === 'examples' || decision.intent === 'task') return false;
  if (decision.turn.kind !== 'route') return false;
  const action = dialogue.last?.type;
  const objective = decision.objective;
  const clarified = !!(result.pendingConditional || result.pendingFundResearch || (reply.asked && !dialogue.awaiting));
  if (clarified) return false;
  const missing =
    objective &&
    (((objective === 'compare' || objective === 'overlap') && action !== objective) ||
      (objective === 'list' && !reply.funds.length) ||
      (objective === 'details' && action !== 'details') ||
      (objective === 'calculate' && action !== 'calculate') ||
      (objective === 'explain' && !reply.explainedTopic && !reply.transient));
  if (missing) {
    if (reply.transient) {
      // Сохраняем полученные факты и явное ограничение, не заменяем их анкетой.
      if (
        !reply.content.includes('?') &&
        !/не удалось|не найден|нет данных|недостаточно|уточните/iu.test(reply.content)
      )
        reply.content += '\n\n' + repairQuestion(objective);
      return false;
    }
    if (!reply.explainedTopic && action !== 'calculate') return true;
  }
  if (
    decision.intent === 'tools' &&
    !reply.transient &&
    !reply.explainedTopic &&
    dialogue.awaiting &&
    dialogue.awaiting !== 'group' &&
    (objective === 'compare' || objective === 'list' || objective === 'overlap') &&
    reply.asked === reply.content
  )
    return true;
  return false;
}
export function repairQuestion(objective: TaskDecision['objective']) {
  switch (objective) {
    case 'compare':
    case 'overlap':
      return 'Какие фонды сравнить? Напишите два названия или тикера.';
    case 'calculate':
      return 'Что нужно рассчитать и какие исходные данные использовать?';
    case 'explain':
      return 'Какое понятие или показатель объяснить?';
    case 'details':
      return 'Укажите название или тикер фонда для проверки карточки.';
    default:
      return 'Какие фонды проверить? Укажите названия, тикеры или группу.';
  }
}
