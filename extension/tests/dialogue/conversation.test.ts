import { makeFund } from '../fixtures/fund';
import { test, expect } from 'vitest';
import {
  persistConversation,
  isCombinedFundResearch,
  validPendingFundResearch,
} from '../../src/dialogue/conversation.ts';

test('ожидание исторического уточнения восстанавливается только из исходного запроса', () => {
  const question = 'Найди похожие на этот фонд, сравни расходы и посчитай результат на 100 тысячах за прошлый год';
  expect(validPendingFundResearch(question)).toBe(question);
  expect(validPendingFundResearch('другой запрос')).toBeNull();
  expect(validPendingFundResearch({ question })).toBeNull();
});
test('составной запрос сохраняет явно названную сумму и не скрывает дополнительные действия', () => {
  expect(
    isCombinedFundResearch(
      'Найди похожие на этот фонд, сравни расходы и посчитай результат на 100 тысячах за прошлый год',
    ),
  ).toBe(true);
  expect(
    isCombinedFundResearch(
      'Найди похожие на этот фонд, сравни расходы и посчитай результат на 50к рублей за прошлый год',
    ),
  ).toBe(true);
  expect(
    isCombinedFundResearch(
      'Найди похожие на этот фонд, сравни расходы и посчитай результат на 50к рублей за прошлый год и покажи выплаты',
    ),
  ).toBe(false);
});

test('сбой записи не меняет диалог, повторная запись исключает данные каталога', async () => {
  const request = { role: 'user' as const, content: 'Сравни фонды' };
  const state = {
    messages: [
      request,
      { role: 'assistant' as const, transient: true, content: 'Каталог' },
      { role: 'assistant' as const, transient: true, content: 'Показатели', persistentContent: 'Уточните период' },
    ],
    preferences: { amount: 100 },
  };
  expect(
    await persistConversation(
      {
        async set() {
          throw new Error('quota');
        },
      },
      state,
    ),
  ).toBe(false);
  expect(state.messages).toHaveLength(3);
  let snapshot: unknown;
  expect(
    await persistConversation(
      {
        async set(value) {
          snapshot = value;
        },
      },
      state,
    ),
  ).toBe(true);
  expect(snapshot).toEqual({
    messages: [request, { role: 'assistant' as const, content: 'Уточните период', verified: true }],
    preferences: state.preferences,
  });
});

import {
  dialoguePrompt,
  referencedPositions,
  resolvePositions,
  followupSize,
} from '../../src/dialogue/conversation.ts';
const shown = [71, 13, 85].map((id) => makeFund({ id, url: 'https://finmayak.com/funds/' + id }));

test('порядок показа важнее позиции в свежем каталоге', () => {
  const ids = referencedPositions('Почему второй хуже первого?', shown);
  expect(ids).toEqual([13, 71]);
  expect(resolvePositions(ids, shown.toReversed())).toEqual([shown[1], shown[0]]);
  expect(referencedPositions('А чем они отличаются между собой?', shown)).toEqual([71, 13, 85]);
  expect(referencedPositions('Что внутри третьего?', shown)).toEqual([85]);
  expect(() => referencedPositions('Что у него внутри?', shown)).toThrow('Уточните');
  expect(referencedPositions('Что у него внутри?', shown.slice(0, 1))).toEqual([71]);
  expect(referencedPositions('За первый год', shown)).toEqual([]);
  expect(referencedPositions('Расскажи о втором фонде LQDT', shown)).toEqual([]);
  expect(() => referencedPositions('А второй?', shown.slice(0, 1))).toThrow();
  expect(() => resolvePositions(ids, shown.slice(1))).toThrow();
});
test('контекст ограничен и не содержит старые показатели', () => {
  const history = [
    { role: 'user' as const, content: 'Я коплю на машину' },
    { role: 'assistant' as const, content: 'Старые сведения', transient: true },
  ];
  const context = { conditions: {}, previousFunds: [], pageFund: null, previousFundsCount: 0, lastQuestion: '' };
  const prompt = dialoguePrompt(history, 'К лету', context);
  expect(prompt).toContain('машину');
  expect(prompt).not.toContain('Старые');
  expect(prompt.endsWith('Последнее сообщение: К лету')).toBe(true);
  const conditions = { holdings: [{ query: 'a'.repeat(5000) }] };
  expect(dialoguePrompt(history, 'я'.repeat(2000), { ...context, conditions }).length).toBeLessThanOrEqual(4000);
  expect(conditions.holdings).toHaveLength(1);
});
test('следующий инструмент ограничен запросом и числом найденных фондов', () => {
  expect(followupSize('compare', 'compare', 3)).toBe(3);
  expect(followupSize('first_two', 'compare', 3, 2)).toBe(2);
  expect(followupSize('compare', 'compare', 3, 2)).toBe(0);
  expect(followupSize('compare', 'list', 3)).toBe(0);
  expect(followupSize('details', 'details', 2)).toBe(0);
  expect(followupSize('overlap', 'overlap', 2)).toBe(2);
});
import { similarComparison } from '../../src/dialogue/conversation.ts';
test('составные намерения не зависят от порядка слов', () => {
  expect(similarComparison('Можешь сопоставить двух первых из похожих?')).toBe(true);
  expect(similarComparison('Поищи аналоги, чем отличаются первые два?')).toBe(true);
  expect(similarComparison('Сравни первые два квартала')).toBe(false);
  expect(
    isCombinedFundResearch('Сопоставь комиссии аналогов и рассчитай за предыдущий год результат для 80 тысяч'),
  ).toBe(true);
  expect(isCombinedFundResearch('Сравни расходы похожих и посчитай результат за прошлый год на 80 тысяч евро')).toBe(
    false,
  );
});
