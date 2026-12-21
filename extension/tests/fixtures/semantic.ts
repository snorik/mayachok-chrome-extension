import type { QuestionContext, ToolGenerator, ReviewGenerator } from '../../src/application/context';
import { answerQuestion } from '../../src/application/answer-question';

export function output(value: unknown) {
  return [{ generated_text: [{ content: JSON.stringify(value) }] }];
}
// В тестах специализированных инструментов фиксируем намерение и нейтральное оформление.
export function toolQuestion(c: QuestionContext, meaning: Record<string, unknown> = {}) {
  function generator(...args: Parameters<ToolGenerator>): ReturnType<ToolGenerator>;
  function generator(...args: Parameters<ReviewGenerator>): ReturnType<ReviewGenerator>;
  function generator(
    prompt: Parameters<ToolGenerator>[0],
    options: Parameters<ToolGenerator>[1] | Parameters<ReviewGenerator>[1],
  ) {
    if ('review' in options) return c.generator(prompt, options);
    const name = options.tools[0]?.function.name;
    if (name === 'interpret_turn') return Promise.resolve(output({ intent: 'tools', reply: 'message', ...meaning }));
    if (name === 'compose_reply') return Promise.resolve(output({ text: '' }));
    return c.generator(prompt, options);
  }
  return answerQuestion({ ...c, generator });
}
