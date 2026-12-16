import type { ToolArguments } from '../../src/llm/types';
import type { requestStructuredCall } from '../../src/llm/tool-adapter';
import { unusedEngine } from './unused-engine';
import { test, expect } from 'vitest';
import { planVerifiedCalls } from '../../src/llm/orchestration.ts';

const scripted =
  (responses: ToolArguments[]): typeof requestStructuredCall =>
  async (_engine, tool) => {
    const next = responses.shift();
    if (!next) throw Error('Нет ответа');
    return { kind: 'call', name: tool.function.name, params: next };
  };

test('план содержит все проверенные действия и не исполняет их', async () => {
  const result = await planVerifiedCalls({
    engine: unusedEngine,
    question: 'Хочу подобрать фонд: 100 тысяч рублей на три месяца, готов к убытку.',
    request: scripted([
      { actions: ['conditions', 'risk'] },
      { amount: 100000, horizon_months: 3, currency: 'RUB' },
      { risk: 'accept' },
    ]),
  });
  expect(result.calls.map((call) => call.action)).toEqual(['conditions', 'risk']);
  expect(result.preferences.amount).toBe(100000);
  expect(result.preferences.risk).toBe('accept');
  expect(result.clarifications).toEqual([]);
});

test('вопрос о дополнении портфеля не превращается в запрос каталога', async () => {
  const result = await planVerifiedCalls({
    engine: unusedEngine,
    question: 'Есть 300 тысяч рублей на два года, готов к снижению на 10%, уже держу LQDT. Куда можно добавить?',
    request: scripted([
      { actions: ['conditions', 'risk', 'holdings', 'funds'] },
      { amount: 300000, horizon_months: 24 },
      { risk: 'accept', risk_loss_percent: 10 },
      { holdings: [{ query: 'LQDT' }] },
    ]),
  });
  expect(result.calls.map((call) => call.action)).toEqual(['conditions', 'risk', 'holdings']);
  expect(result.preferences.holdings).toEqual([{ query: 'LQDT' }]);
});

test('выдуманная цель требует уточнения и не теряет подтверждённую сумму', async () => {
  const result = await planVerifiedCalls({
    engine: unusedEngine,
    question: 'Подбери фонд на 100000 рублей и три месяца.',
    request: scripted([{ actions: ['conditions'] }, { amount: 100000, horizon_months: 3, goal: 'preserve' }]),
  });
  expect(result.preferences.amount).toBe(100000);
  expect(result.preferences.goal).toBeUndefined();
  expect(result.clarifications).toEqual(['goal']);
});
test('пропущенный срок подбора восстанавливается только из единственного явного срока', async () => {
  const result = await planVerifiedCalls({
    engine: unusedEngine,
    question: 'Есть 300 тысяч рублей на два года, куда можно добавить?',
    request: scripted([{ actions: ['conditions'] }, { amount: 300000, currency: 'RUB' }]),
  });
  expect(result.preferences.horizon_months).toBe(24);
  const ambiguous = await planVerifiedCalls({
    engine: unusedEngine,
    question: 'Есть 300 тысяч рублей на два года или на три месяца.',
    request: scripted([{ actions: ['conditions'] }, { amount: 300000, currency: 'RUB' }]),
  });
  expect(ambiguous.preferences.horizon_months).toBeUndefined();
});
test('пропущенные сумма, цель и диапазон восстанавливаются из явных условий', async () => {
  const result = await planVerifiedCalls({
    engine: unusedEngine,
    question: 'Есть 100 000 рублей на 2–3 месяца, хочу сохранить деньги.',
    request: scripted([{ actions: ['conditions'] }, {}]),
  });
  expect(result.preferences.amount).toBe(100000);
  expect(result.preferences.goal).toBe('preserve');
  expect(result.preferences.horizon_months).toBe(3);
  expect(result.preferences.horizon_min_months).toBe(2);
  await expect(
    planVerifiedCalls({
      engine: unusedEngine,
      question: 'Подбери фонд, допустимый убыток 100 тысяч рублей.',
      request: scripted([{ actions: ['conditions'] }, {}]),
    }),
  ).rejects.toThrow('ни одно значение');
});
test('исправление суммы на неизвестную требует привязки к фонду', async () => {
  const previous = {
    holdings: [
      { query: 'LQDT', amount: 100000, currency: 'RUB' },
      { query: 'SBMM', amount: 200000, currency: 'RUB' },
    ],
  };
  const result = await planVerifiedCalls({
    engine: unusedEngine,
    question: 'Сумму в SBMM я не помню, она неизвестна.',
    previous,
    request: scripted([{ actions: ['holdings'] }, { holdings: [{ query: 'SBMM', amount_unknown: true }] }]),
  });
  expect(result.preferences.holdings?.find((h) => h.query === 'SBMM')?.amount).toBeNull();
  expect(result.preferences.holdings?.find((h) => h.query === 'LQDT')?.amount).toBe(100000);
  await expect(
    planVerifiedCalls({
      engine: unusedEngine,
      question: 'Сумму в LQDT я не помню.',
      previous,
      request: scripted([{ actions: ['holdings'] }, { holdings: [{ query: 'SBMM', amount_unknown: true }] }]),
    }),
  ).rejects.toThrow();
});

test('отклоняет выдуманные вложения и полностью прерывает план', async () => {
  await expect(
    planVerifiedCalls({
      engine: unusedEngine,
      question: 'Сколько стоят фонды LQDT и SBMM?',
      request: scripted([{ actions: ['holdings'] }, { holdings: [{ query: 'LQDT', amount: 1, currency: 'RUB' }] }]),
    }),
  ).rejects.toThrow();
  await expect(
    planVerifiedCalls({
      engine: unusedEngine,
      question: 'Расскажи о LQDT',
      request: scripted([{ actions: ['details'] }, { query: 'SBMM' }]),
    }),
  ).rejects.toThrow();
  await expect(
    planVerifiedCalls({
      engine: unusedEngine,
      question: 'Расскажи о LQDT',
      request: scripted([{ actions: ['details', 'details'] }]),
    }),
  ).rejects.toThrow();
  await expect(
    planVerifiedCalls({
      engine: unusedEngine,
      question: 'Сколько стоят фонды LQDT и SBMM?',
      request: scripted([{ actions: ['details'] }, { query: 'LQDT' }]),
    }),
  ).rejects.toThrow('все названные фонды');
});
