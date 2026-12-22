import '../fixtures/decisions';
import { test, expect, vi } from 'vitest';
import { variations } from './scenarios';
import { evaluate } from './run';
import { output } from '../fixtures/semantic';
test('Варианты накоплений с перезапуском и ошибочной суммой от модели', async () => {
  const failures = [];
  for (const scenario of variations()) {
    const [initial, , monthly, target, correction] = scenario.name.split('/').map(Number);
    const replies = [
      { reply: 'start_savings', amount: initial * 1000 },
      { reply: 'savings', target: target * 1e6, monthly: monthly * 1000, amount: 99999999 },
      { reply: 'resume' },
      { reply: 'resume_savings' },
      { reply: 'savings', monthly: correction * 1000, amount: 99999999 },
    ];
    const generator = vi.fn().mockImplementation(async (prompt, options) => {
      if (options.tools[0].function.name !== 'interpret_turn') return output({ text: '' });
      const { message } = JSON.parse(prompt.at(-1).content);
      const action = replies[scenario.questions.indexOf(message)];
      return output({ intent: action.reply === 'resume' ? 'selection' : 'savings', ...action });
    });
    const report = await evaluate(scenario, {
      generator,
      requireSite: async () => {},
      siteUrl: 'https://finmayak.com/',
    });
    if (!report.pass) failures.push(report.name);
  }
  expect(failures.slice(0, 3)).toEqual([]);
});
