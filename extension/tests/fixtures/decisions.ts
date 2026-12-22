import { vi } from 'vitest';
import { memory } from '../../src/dialogue/semantic';

// Сценарии задают уже разобранное решение. Проверки фактов и исполнение остаются настоящими.
vi.mock(import('../../src/application/language'), async (load) => {
  const language = await load();
  return {
    ...language,
    async interpret(c, observations = []) {
      if (observations.length) {
        const last = observations.at(-1)!;
        if (last.status === 'incomplete' && last.action.startsWith('selection.')) {
          const m = memory(c);
          const focus = m.missing.find((f) => f !== m.work?.deferredField);
          if (focus) return { intent: 'selection', reply: 'ask_' + focus };
        }
        if (last.status !== 'rejected') return 'finish';
      }
      const raw = await language.generate(c, 'interpret_turn', { type: 'object' }, 'Сценарий', {
        ...memory(c),
        message: c.question,
      });
      return language.validateDecision(c, raw);
    },
  };
});
