import { answerQuestion } from '../../src/application/answer-question';
import type { QuestionContext, ChatMessage } from '../../src/application/context';
import { readDialogue } from '../../src/dialogue/state';
import type { Scenario } from './scenarios';

export async function evaluate(
  scenario: Scenario,
  context: Pick<QuestionContext, 'generator' | 'requireSite' | 'siteUrl'>,
) {
  const messages: ChatMessage[] = [];
  let memory = readDialogue({});
  const turns: Awaited<ReturnType<typeof answerQuestion>>[] = [];
  for (const question of scenario.questions) {
    messages.push({ role: 'user', content: question });
    const result = await answerQuestion({
      ...context,
      ...memory,
      question,
      messages,
      suggestionFunds: memory.dialogue.list,
      conditional: null,
      confirmed: false,
      pendingBefore: null,
      pendingFundResearch: null,
      researchFollowup: false,
      setWork() {},
    });
    turns.push(result);
    messages.push(result.reply);
    memory = readDialogue(
      JSON.parse(JSON.stringify({ dialogue: { ...result.dialogue, preferences: result.preferences } })),
    );
  }
  return { name: scenario.name, pass: scenario.check(turns), answers: turns.map((t) => t.reply.content.slice(0, 120)) };
}
