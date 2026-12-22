import { answerSession, restoreSession, sessionRecord } from '../../src/application/session';
import { persistConversation } from '../../src/dialogue/conversation';
import type { QuestionContext } from '../../src/application/context';
import type { Scenario } from './scenarios';

export async function evaluate(
  scenario: Scenario,
  context: Pick<QuestionContext, 'generator' | 'requireSite' | 'siteUrl'>,
  reopen = true,
) {
  let session = restoreSession();
  let stored = {};
  const storage = {
    async set(value: object) {
      stored = JSON.parse(JSON.stringify(value));
    },
  };
  const turns: Parameters<Scenario['check']>[0] = [];
  const trace = [];
  for (const question of scenario.questions) {
    const started = performance.now();
    let first: number | undefined;
    const steps: string[] = [];
    const actions: { scope: string; action: unknown }[] = [];
    const calls: string[] = [];
    session.messages.push({ role: 'user', content: question });
    try {
      const answer = await answerSession(session, {
        ...context,
        question,
        observe(scope, action) {
          actions.push({ scope, action: structuredClone(action) });
        },
        onFragment() {
          first ??= performance.now() - started;
        },
        setWork(label) {
          steps.push(label);
        },
        generator: new Proxy(context.generator, {
          apply(target, _, args) {
            const options = args[1];
            calls.push(
              'review' in options
                ? 'review'
                : options.tools.map((t: { function: { name: string } }) => t.function.name).join(','),
            );
            return Reflect.apply(target, undefined, args);
          },
        }),
      });
      session = answer.session;
      turns.push({ ...session, reply: answer.reply, suggestionFunds: session.dialogue.list });
      trace.push({
        question,
        first,
        steps,
        actions,
        ms: performance.now() - started,
        calls,
        ids: answer.reply.funds.map((f) => f.id),
        frame: session.dialogue.frame,
        preferences: session.preferences,
      });
      if (!(await persistConversation(storage, sessionRecord(session)))) throw Error('Ошибка сохранения');
      if (reopen) session = restoreSession(stored);
    } catch (error) {
      trace.push({ question, first, steps, actions, ms: performance.now() - started, calls, error: String(error) });
      break;
    }
  }
  return {
    name: scenario.name,
    reopen,
    pass: turns.length === scenario.questions.length && scenario.check(turns),
    trace,
    answers: turns.map((t) => t.reply.content),
  };
}
