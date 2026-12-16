import { makeFund } from '../fixtures/fund';
import { test, expect } from 'vitest';
import {
  persistConversation,
  simpleInvestmentAmount,
  isCombinedFundResearch,
  validPendingFundResearch,
  isAmbiguousFundOrdinal,
  isFundPageTopicQuestion,
} from '../../src/dialogue/conversation.ts';

test('простой запрос сохраняет только явно названную сумму', () => {
  expect(simpleInvestmentAmount('У меня есть 50к рублей, куда вложить?')).toBe(50000);
  expect(simpleInvestmentAmount('100 000 рублей — куда инвестировать?')).toBe(100000);
  expect(simpleInvestmentAmount('50к рублей на год, куда вложить?')).toBeNull();
  expect(simpleInvestmentAmount('50к рублей в LQDT, куда вложить?')).toBeNull();
  expect(simpleInvestmentAmount('50% рублей, куда вложить?')).toBeNull();
});
test('короткий вопрос к открытой карточке не подменяет явно названный фонд', () => {
  expect(isFundPageTopicQuestion('Какие расходы я понесу?')).toBe(true);
  expect(isFundPageTopicQuestion('Если выйду через три месяца?')).toBe(true);
  expect(isFundPageTopicQuestion('Хочу получать выплаты от фонда')).toBe(true);
  expect(isFundPageTopicQuestion('Какие расходы у SBMX?')).toBe(false);
  expect(isFundPageTopicQuestion('Какие расходы я понесу и сравни SBMX?')).toBe(false);
});
test('порядковая ссылка без названия требует уточнения фонда', () => {
  expect(isAmbiguousFundOrdinal('Расскажи о первом фонде')).toBe(true);
  expect(isAmbiguousFundOrdinal('Покажи второй фонд')).toBe(true);
  expect(isAmbiguousFundOrdinal('Расскажи о первом фонде LQDT')).toBe(false);
  expect(isAmbiguousFundOrdinal('Найди похожие и сравни первые два')).toBe(false);
});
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
  checkedQuestion,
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
  expect(followupSize('compare', 'Чем они отличаются?', 3)).toBe(3);
  expect(followupSize('first_two', 'Сравни первые два', 3)).toBe(2);
  expect(followupSize('compare', 'Сравни первые два', 3)).toBe(0);
  expect(followupSize('compare', 'Покажи список', 3)).toBe(0);
  expect(followupSize('details', 'А что внутри?', 2)).toBe(0);
  expect(followupSize('overlap', 'Проверь пересечения', 2)).toBe(2);
});
test('переформулировка не меняет предмет вопроса', () => {
  const pending = 'Через сколько месяцев или лет вам могут понадобиться деньги?';
  expect(checkedQuestion('Когда планируете покупку?', pending)).toBe('Когда планируете покупку?');
  for (const q of ['Какую сумму рассматриваете?', 'Когда получите 15%?', 'Когда купите фонд?', 'https://example.com'])
    expect(checkedQuestion(q, pending)).toBe(pending);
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

import { contextualReply, wantsExample, previousListIds } from '../../src/dialogue/conversation.ts';
import { nextStep } from '../../src/dialogue/preferences.ts';

test('короткий ответ дополняет только актуальный вопрос о цели', () => {
  const last = { role: 'assistant' as const, content: '', asked: nextStep({}) ?? undefined };
  for (const [input, full] of [
    ['Сохранить!', 'сохранить деньги'],
    ['рост', 'растить капитал'],
    ['выплаты', 'получать выплаты'],
  ]) {
    expect(contextualReply(input, last, {})).toBe(full);
    expect(contextualReply(input, last, { goal: 'growth' })).toBe(input);
    expect(contextualReply(input, null, {})).toBe(input);
  }
  for (const text of ['не сохранить', 'рост или выплаты', 'рост?']) expect(contextualReply(text, last, {})).toBe(text);
  expect(wantsExample('пока не знаю, покажи пример', last, {})).toBe(true);
  expect(wantsExample('покажи пример расчёта', last, {})).toBe(false);
});

test('возврат сохраняет порядок списка и учитывает исключения после разбора', () => {
  const history = [[3, 1, 2], [1]].map((ids) => ({
    role: 'assistant' as const,
    content: '',
    funds: ids.map((id) => makeFund({ id })),
  }));
  expect(previousListIds('Вернись к списку', history, new Set([1]))).toEqual([3, 2]);
  expect(previousListIds('Покажи список новых фондов', history, new Set())).toBeNull();
});

import { moneyMarketExample } from '../../src/dialogue/conversation.ts';

test('согласие относится к предложению примеров только на следующем ходу', () => {
  const offer = { role: 'assistant' as const, content: '', offerExamples: true };
  expect(moneyMarketExample('Да!', offer)).toBe(true);
  expect(moneyMarketExample('да', { role: 'assistant', content: '' })).toBe(false);
  expect(moneyMarketExample('покажи фонды денежного рынка в юанях', offer)).toBe(false);
});

import { asksCardTopic } from '../../src/dialogue/conversation.ts';

test('темы открытой карточки не поглощают другой фонд или второе действие', () => {
  for (const q of ['Покажи состав', 'Объясни комиссии', 'Почему нет звёзд?', 'Риски этого фонда'])
    expect(asksCardTopic(q)).toBe(true);
  for (const q of ['Покажи состав SBMX', 'Объясни комиссии и сравни фонды', 'Что такое доходность?'])
    expect(asksCardTopic(q)).toBe(false);
});
