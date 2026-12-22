import { Agent, actionKey } from './agent';
import { planTurn, type TurnContext } from './plan-turn';
import { executeTool } from './tool-handler';
import { describeClarifications } from '../dialogue/clarifications';
import { isFundReference } from '../dialogue/state';

type Observation = Awaited<ReturnType<typeof executeTool>>;
export async function modelAnswer(context: TurnContext, agent: Agent) {
  const plan = await planTurn(context, agent);
  const { preferences, selection, result } = plan;
  const queue = [...new Map(plan.calls.map((call) => [actionKey(call), call])).values()];
  const observations: Observation[] = [];
  const clarify = describeClarifications(result[0]?.clarifications, context.question);
  return agent.run<(typeof queue)[number], ReturnType<typeof assemble>>('tools', {
    limit: 6,
    key: actionKey,
    next() {
      if (queue.length) return { run: queue.shift()! };
      return { done: assemble() };
    },
    async execute(call) {
      const observation = await executeTool(context, plan, call, agent);
      if (observation.nextSuggestions.some((f) => !isFundReference(f)))
        throw Error('Не удалось проверить источник данных фонда.');
      observations.push(observation);
      // Не продолжаем зависимый план на неразрешённых данных.
      if (observation.pendingConditional || (observation.pending && observation.field == null)) queue.length = 0;
    },
  });
  function assemble() {
    const replies = [...new Set(observations.map((o) => o.answer))];
    if (clarify) replies.push(clarify);
    const answer = replies.join('\n\n');
    if (!answer) throw Error('Уточните запрос: не удалось выбрать действие.');
    const pending = observations.find((o) => o.pending);
    const latest = observations.findLast((o) => o.action);
    return {
      profile: plan.profile,
      preferences,
      selection,
      answer,
      action: latest?.action,
      focusId: latest?.focusId,
      field: pending?.field ?? null,
      detailsQuestion: pending?.detailsQuestion,
      pending: pending?.pending ?? null,
      pendingConditional: observations.find((o) => o.pendingConditional)?.pendingConditional ?? null,
      explainedTopic: observations.find((o) => o.explainedTopic)?.explainedTopic,
      awaitingConfirmation: observations.some((o) => o.awaitingConfirmation),
      transient: observations.some((o) => o.transient),
      searchDone: observations.some((o) => o.searchDone),
      nextSuggestions: pending?.detailsQuestion
        ? pending.nextSuggestions
        : [...new Map(observations.flatMap((o) => o.nextSuggestions).map((f) => [f.id, f])).values()],
      nextLinks: [...new Set(observations.flatMap((o) => o.nextLinks))],
      fundDescriptions: observations.flatMap((o) => o.fundDescriptions),
    };
  }
}
