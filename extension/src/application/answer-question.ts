import { validAssumptionReply } from '../tools/conditional-tool';
import { groundedReply } from './grounded';
import { Agent, actionKey } from './agent';
import { chooseTask, type TaskDecision } from './task-manager';
import { finalize, checkOutcome, repairQuestion } from './quality';
import type { QuestionContext } from './context';
import { executeTurn } from './execute-turn';
import { profileSummary } from '../dialogue/semantic';

import type { Observation } from './conversation-context';

import { emptyDialogue } from '../dialogue/state';
import { interpret } from './language';
import { InvalidInterpretation } from '../dialogue/contract';

type Result = Awaited<ReturnType<typeof executeTurn>>;
async function recover(c: QuestionContext, agent: Agent) {
  const previous = c.dialogue ?? emptyDialogue();
  const answer =
    previous.proposal && !previous.suspended && previous.pending
      ? previous.pending
      : previous.awaiting
        ? 'Не удалось проверить ответ. Можете сформулировать его иначе?'
        : (previous.pending ?? 'Что вы хотите уточнить или изменить?');
  const plan: TaskDecision = { intent: 'clarify', preferences: c.preferences, turn: { kind: 'chat', answer } };
  const result = await executeTurn({ ...c, conditional: null, confirmed: false, researchFollowup: false }, plan, agent);
  result.dialogue = { ...previous };
  result.reply.asked = previous.pending;
  result.awaitingConfirmation = c.confirmed;
  result.pendingConditional = c.conditional;
  result.pendingFundResearch = c.pendingBefore;
  if (previous.proposal && !previous.suspended) return { plan, result };
  if (previous.awaiting && previous.pending) {
    result.reply.content = [profileSummary(c.preferences), answer].filter(Boolean).join(' ');
  } else await groundedReply(c, plan, result);
  return { plan, result };
}

async function dispatch(c: QuestionContext, plan: TaskDecision, agent: Agent) {
  return executeTurn(
    {
      ...c,
      dialogue: c.dialogue && plan.settings ? { ...c.dialogue, settings: plan.settings } : c.dialogue,
      preferences: plan.preferences,
      conditional: plan.intent === 'calculation' && validAssumptionReply(c.question) ? c.conditional : null,
      confirmed: plan.intent === 'confirm' && c.confirmed,
      researchFollowup: plan.intent === 'period' && !!c.pendingBefore,
      pendingFundResearch: null,
    },
    plan,
    agent,
  );
}

type Completed = { plan: TaskDecision; result: Result };
const limit = 6;

function combine(steps: Completed[]) {
  const result = { ...steps.at(-1)!.result };
  const replies = steps.map((s) => s.result.reply);
  const funds = [...new Map(replies.flatMap((r) => r.funds).map((f) => [f.id, f])).values()];
  if (replies.length > 1 && funds.length > 3) return;
  const visible = steps.filter(
    ({ plan }, i) =>
      i === steps.length - 1 || plan.rejected?.length || !(plan.turn.kind === 'selection' && plan.turn.needsQuestion),
  );
  const content = [...new Set(visible.map((s) => s.result.reply.content))].join('\n\n');
  result.reply = {
    ...result.reply,
    content,
    funds,
    links: [...new Set(replies.flatMap((r) => r.links))],
    transient: replies.some((r) => r.transient),
    fundDescriptions: replies.flatMap((r) => r.fundDescriptions),
    explainedTopic:
      result.reply.explainedTopic ??
      (!funds.length ? replies.findLast((r) => r.explainedTopic)?.explainedTopic : undefined),
  };
  return result;
}

export async function answerQuestion(c: QuestionContext) {
  const agent = new Agent(c.requireSite, c.observe);
  const observations: Observation[] = [];
  const completed: Completed[] = [];
  const tried = new Set<string>();
  let context = c;
  let done = false;
  const rollback = async () =>
    (await recover({ ...c, observations: observations.filter((o) => o.status === 'rejected') }, agent)).result;
  // Промежуточные изменения доступны только внутри этой реплики.
  await agent.run<number, void>('turn', {
    limit,
    key: String,
    next: () => (done || observations.length >= limit ? { done: undefined } : { run: observations.length }),
    async execute() {
      const raw = await interpret(context, observations);
      if (raw === 'finish') {
        done = true;
        return;
      }
      let plan: TaskDecision;
      try {
        plan = chooseTask(raw, context);
      } catch (error) {
        if (!(error instanceof InvalidInterpretation)) throw error;
        observations.push({
          action: 'interpret',
          status: 'rejected',
          result: 'Действие или параметры не прошли проверку. Уточни смысл.',
        });
        return;
      }
      const turn = plan.turn;
      const action =
        raw && typeof raw === 'object' && 'reply' in raw && 'intent' in raw
          ? String(raw.intent) + '.' + String(raw.reply)
          : turn.kind === 'route'
            ? (turn.tool ?? turn.mode ?? plan.intent)
            : turn.kind === 'chat'
              ? plan.intent
              : turn.kind;
      const key = actionKey(turn.kind === 'selection' && turn.needsQuestion ? [turn, plan.preferences] : turn);
      if (tried.has(key)) {
        observations.push({ action, status: 'rejected', result: 'Этот шаг уже выполнялся. Заверши ответ или уточни.' });
        return;
      }
      tried.add(key);
      let result: Result;
      try {
        result = await dispatch({ ...context, observations }, plan, agent);
      } catch (error) {
        await c.requireSite();
        if (!(error instanceof Error) || !error.message.startsWith('Уточните')) throw error;
        observations.push({ action, status: 'rejected', result: error.message.slice(0, 240) });
        return;
      }
      const status = checkOutcome(plan, result);
      if (status === 'repair') {
        observations.push({ action, status: 'rejected', result: repairQuestion(plan.objective) });
        return;
      }
      finalize(context, result, plan);
      const { dialogue, reply } = result;
      // Только успешное чтение может заменить фокус обсуждения других фондов.
      if (
        completed.length &&
        !reply.funds.length &&
        !dialogue.frame &&
        context.dialogue?.frame &&
        dialogue.last?.type === 'chat'
      ) {
        dialogue.frame = context.dialogue.frame;
        dialogue.last = context.dialogue.last;
      }
      const ids = reply.funds.slice(0, 3).map((f) => f.id);
      const incomplete = !!plan.rejected?.length || (turn.kind === 'selection' && !!turn.needsQuestion);
      if (plan.rejected?.length)
        reply.content = 'Не удалось проверить ' + plan.rejected.join(', ') + '. ' + reply.content;
      observations.push({
        action,
        status: incomplete ? 'incomplete' : 'ok',
        operation: dialogue.last?.type,
        result: reply.content.slice(0, 500),
        ids,
        cards: agent.evidence.observed(ids),
        topics: dialogue.frame?.topics,
        direction: dialogue.frame?.direction,
      });
      completed.push({ plan, result });
      context = {
        ...c,
        dialogue,
        preferences: result.preferences,
        suggestionFunds: result.suggestionFunds,
        confirmed: false,
        conditional: null,
        pendingBefore: null,
        pendingFundResearch: null,
        researchFollowup: false,
      };
      done = !!(
        reply.offerExamples ||
        reply.asked ||
        result.awaitingConfirmation ||
        result.pendingConditional ||
        result.pendingFundResearch ||
        turn.kind === 'units' ||
        (turn.kind === 'chat' && ['chat', 'intro', 'clarify'].includes(plan.intent))
      );
    },
  });
  const last = completed.at(-1);
  if (!done || !last) return rollback();
  const result = combine(completed);
  if (!result) return rollback();
  await groundedReply({ ...context, observations }, last.plan, result, completed);
  await c.requireSite();
  return result;
}
