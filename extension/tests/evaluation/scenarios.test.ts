import { test, expect, vi } from 'vitest';
import { variations } from './scenarios';
import { evaluate } from './run';
import { output } from '../fixtures/semantic';
test('Варианты накоплений с перезапуском и ошибочной суммой от модели', async () => {
  const generator = vi.fn().mockResolvedValue(output({ intent: 'selection', reply: 'message', amount: 99999999 }));
  const failures = [];
  for (const scenario of variations()) {
    const report = await evaluate(scenario, {
      generator,
      requireSite: async () => {},
      siteUrl: 'https://finmayak.com/',
    });
    if (!report.pass) failures.push(report.name);
  }
  expect(failures.slice(0, 3)).toEqual([]);
});
