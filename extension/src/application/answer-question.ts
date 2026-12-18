import { resolveChoice } from '../dialogue/choice';
import { Agent } from './agent';
import { chooseTask, type TaskDecision } from './task-manager';
import { finalize, checkOutcome, repairQuestion } from './quality';
import type { QuestionContext } from './context';
import { executeTurn } from './execute-turn';
import { profileSummary } from '../dialogue/semantic';
import { isConditionalFollowup } from '../tools/conditional-tool';
import { emptyDialogue } from '../dialogue/state';
import { compose, interpret, render } from './language';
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
      conditional: plan.intent === 'calculation' && isConditionalFollowup(c.question) ? c.conditional : null,
      confirmed:
        plan.intent === 'confirm' &&
        c.confirmed &&
        /^(да|верно|правильно|подтверждаю|согласен|согласна)[.!\s]*$/iu.test(c.question),
      researchFollowup: plan.intent === 'period' && !!c.pendingBefore,
      pendingFundResearch: null,
    },
    plan,
    agent,
  );

  return result;
}
type Stage = 'interpret' | 'execute' | 'recover' | 'review' | 'repair' | 'render';
export async function answerQuestion(c: QuestionContext) {
  const agent = new Agent(c.requireSite);
  let stage: Stage | undefined = 'interpret';
  let plan: TaskDecision;
  let result: Result;
  let local = false;
  return agent.run<Stage, Result>('turn', {
    limit: 6,
    key: (name) => name,
    next: () => (stage ? { run: stage } : { done: finalize(c, result, plan) }),
    async execute(name) {
      switch (name) {
        case 'interpret': {
          const choice = resolveChoice(c.dialogue, c.question);
          if (choice) {
            local = true;
            plan =
              choice.kind === 'unitChoice'
                ? chooseTask({ intent: 'selection', reply: 'unit', unit: choice.unit }, c)
                : { intent: 'task', turn: choice, preferences: c.preferences };
            stage = 'execute';
            break;
          }
          const input = await interpret(c);
          local = input.local;
          try {
            plan = chooseTask(input.raw, c);
            stage = 'execute';
          } catch (error) {
            if (!(error instanceof InvalidInterpretation)) throw error;
            stage = 'recover';
          }
          break;
        }
        case 'recover':
          ({ plan, result } = await recover(c, agent));
          stage = undefined;
          break;
        case 'execute':
          result = await dispatch(c, plan, agent);
          stage = 'review';
          break;
        case 'review':
          stage = checkOutcome(c, plan, result);
          break;
        case 'repair':
          // Нельзя снова выполнять неподтверждённое действие или повторять финансовый расчёт.
          plan = {
            intent: 'clarify',
            preferences: c.preferences,
            turn: { kind: 'chat', answer: repairQuestion(plan.objective) },
          };
          result = await dispatch(c, plan, agent);
          stage = undefined;
          break;
        case 'render':
          await render(c, plan, result, local);
          stage = undefined;
          break;
      }
    },
  });
}
