import { validAssumptionReply } from '../tools/conditional-tool';
import { groundedReply } from './grounded';
import { Agent, actionKey } from './agent';
import { chooseTask, type TaskDecision } from './task-manager';
import { finalize, checkOutcome, repairQuestion } from './quality';
import type { QuestionContext } from './context';
import { executeTurn } from './execute-turn';
import { profileSummary } from '../dialogue/semantic';

import { isRecord } from '../validation';

import { emptyDialogue } from '../dialogue/state';
import { compose, interpret, render, generate, choiceSchema } from './language';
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
  result.dialogue = previous;
  result.reply.asked = previous.pending;
  result.awaitingConfirmation = c.confirmed;
  result.pendingConditional = c.conditional;
  result.pendingFundResearch = c.pendingBefore;
  if (previous.proposal && !previous.suspended) return { plan, result };
  if (previous.awaiting && previous.pending) {
    result.reply.content = [profileSummary(c.preferences), answer].filter(Boolean).join(' ');
  } else await compose(c, result, plan.intent);
  return { plan, result };
}

async function dispatch(c: QuestionContext, plan: TaskDecision, agent: Agent) {
  const result = await executeTurn(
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

  return result;
}

export async function answerQuestion(c: QuestionContext) {
  const agent = new Agent(c.requireSite, c.observe);
  let finished: Result | undefined;
  let plan: TaskDecision | undefined;
  const observations: Result[] = [];
  const fallback = async () => {
    finished = (await recover(c, agent)).result;
  };
  return agent.run<TaskDecision | null, Result>('turn', {
    limit: 4,
    key: (step) =>
      step ? actionKey(step.turn.kind === 'route' ? { ...step.turn, nextTool: undefined } : step.turn) : 'decide',
    next: () => (finished ? { done: finished } : { run: plan ?? null }),
    async execute(step) {
      if (!step) {
        const raw = await interpret(c);
        try {
          plan = chooseTask(raw, c);
        } catch (error) {
          if (!(error instanceof InvalidInterpretation)) throw error;
          await fallback();
        }
        return;
      }
      const prior = observations.at(-1);
      const context = prior
        ? { ...c, dialogue: prior.dialogue, preferences: prior.preferences, suggestionFunds: prior.suggestionFunds }
        : c;
      let result: Result;
      try {
        result = await dispatch(context, step, agent);
      } catch (error) {
        await c.requireSite();
        if (!(error instanceof Error) || !error.message.startsWith('Уточните')) throw error;
        return fallback();
      }
      const status = checkOutcome(step, result);
      if (status === 'repair') {
        const fix: TaskDecision = {
          intent: 'clarify',
          preferences: c.preferences,
          turn: { kind: 'chat', answer: repairQuestion(step.objective) },
        };
        finished = finalize(c, await dispatch(c, fix, agent), fix);
        finished.dialogue = c.dialogue ?? emptyDialogue();
        finished.awaitingConfirmation = c.confirmed;
        finished.pendingConditional = c.conditional;
        finished.pendingFundResearch = c.pendingBefore;
        return;
      }
      observations.push(finalize(c, result, step));
      const turn = step.turn;
      if (turn.kind === 'route' && turn.tool && turn.nextTool && !result.reply.asked) {
        const next = await generate(
          c,
          'compose_reply',
          choiceSchema('action', ['finish', 'clarify', turn.nextTool]),
          'Выбери следующий шаг исходного плана по результату. Если действие уже выполнено, закончи. Запрещённые и не запрошенные действия не выполняй.',
          {
            message: c.question,
            completed: turn.tool,
            observation: result.reply.content.slice(0, 600),
            ids: result.reply.funds.map((f) => f.id),
            remaining: turn.nextTool,
          },
        );
        if (!isRecord(next) || (next.action !== turn.nextTool && next.action !== 'finish')) return fallback();
        if (next.action === turn.nextTool) {
          plan = {
            ...step,
            preferences: result.preferences,
            turn: { ...turn, tool: turn.nextTool, nextTool: undefined },
          };
          return;
        }
      }
      const first = observations[0];
      if (first !== result) {
        result.reply.content = first.reply.content + '\n\n' + result.reply.content;
        result.reply.links = [...new Set([...first.reply.links, ...result.reply.links])];
        result.reply.transient ||= first.reply.transient;
        const funds = [...new Map([...first.reply.funds, ...result.reply.funds].map((f) => [f.id, f])).values()];
        if (funds.length > 3) return fallback();
        result.reply.funds = funds;
        result.reply.fundDescriptions = [...first.reply.fundDescriptions, ...result.reply.fundDescriptions];
        if (funds.length) {
          result.dialogue.list = funds;
          result.suggestionFunds = funds;
        }
      }
      if (
        result.reply.transient ||
        result.reply.explainedTopic ||
        result.dialogue.last?.type === 'calculate' ||
        step.intent === 'summary'
      )
        await groundedReply(c, step, result);
      else if (status === 'render') await render(c, step, result);
      finished = result;
    },
  });
}
