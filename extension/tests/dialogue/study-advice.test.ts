import { makeFund } from '../fixtures/fund';
import { test, expect } from 'vitest';
import { studyAdvice, needsStudyFacts } from '../../src/dialogue/study-advice.ts';
import { GROUPS } from '../../src/domain/groups.ts';
const state = {
  goal: 'preserve',
  amount: 100000,
  horizon: 'short',
  horizon_months: 3,
  currency: 'RUB',
  risk: 'accept',
  risk_loss_percent: 1,
  liquidity: 'by_date',
};
const funds = [
  {
    id: 1,
    name: 'А',
    url: 'https://finmayak.com/funds/1',
    group: GROUPS.money_rub,
    returnsAsOf: '2026-12-10',
    return1y: 0.1,
    actualFeePercent: 0.2,
  },
  {
    id: 2,
    name: 'Б',
    url: 'https://finmayak.com/funds/2',
    group: GROUPS.money_rub,
    returnsAsOf: '2026-12-10',
    return1y: 0.2,
    actualFeePercent: 0.5,
  },
].map(makeFund);
test('приоритет изучения основан на проверенных расходах и обозначает ограничения', () => {
  const advice = studyAdvice(funds, state);
  expect(advice.fund?.id).toBe(1);
  expect(advice.text).toContain('ниже, чем у остальных');
  expect(advice.text).toContain('не вывод, что фонд подходит');
  expect(advice.text).toContain(funds[0].url);
});
test('запрашивает свежий каталог только если условия позволяют сравнить кандидатов', () => {
  expect(needsStudyFacts({})).toBe(false);
  expect(needsStudyFacts({ ...state, risk: 'no' })).toBe(false);
  expect(needsStudyFacts({ ...state, hard_loss_limit: true })).toBe(false);
  expect(needsStudyFacts({ ...state, holdings: [{ query: 'LQDT' }] })).toBe(false);
  expect(needsStudyFacts(state)).toBe(true);
});
test('не выделяет фонд без условий, сопоставимости, данных или при наличии портфеля', () => {
  for (const [items, p] of [
    [funds, {}],
    [funds, { ...state, holdings: [{ query: 'LQDT' }] }],
    [[funds[0], { ...funds[1], returnsAsOf: '2026-11-01' }], state],
    [[funds[0], { ...funds[1], actualFeePercent: null }], state],
    [[funds[0], { ...funds[1], group: GROUPS.money_cny }], state],
    [[funds[0], { ...funds[1], actualFeePercent: 0.2 }], state],
  ] satisfies Parameters<typeof studyAdvice>[])
    expect(studyAdvice(items, p).fund).toBeNull();
  expect(studyAdvice([{ ...funds[0], url: 'https://example.com' }, funds[1]], state).fund).toBeNull();
});
