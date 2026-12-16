import { makeDetails } from '../fixtures/fund';
import { test, expect } from 'vitest';
import {
  compoundReturns,
  conditionalReturn,
  historicalWindows,
  fundHistoricalWindows,
  holdingAllocation,
  externalExpenses,
} from '../../src/domain/calculations.ts';

test('последовательные доходности перемножаются', () => {
  expect(compoundReturns(100000, [10, -10]).result).toBe(99000);
  expect(() => compoundReturns(1, [-101])).toThrow();
  expect(() => compoundReturns(NaN, [1])).toThrow();
});
test('условный расчёт требует явных допущений и не обещает результат', () => {
  const assumptions = {
    amount: 100000,
    ratePercent: 8,
    periodMonths: 12,
    currency: 'RUB',
    noContributions: true,
    noAdditionalCosts: true,
  };
  const result = conditionalReturn(assumptions);
  expect(result.result).toBe(108000);
  expect(result.limitation).toContain('не гарантия');
  for (const change of [
    { noContributions: false },
    { noAdditionalCosts: undefined },
    { currency: 'USD' },
    { periodMonths: 0 },
    { ratePercent: -101 },
  ]) {
    expect(() => conditionalReturn({ ...assumptions, ...change })).toThrow();
  }
});
test('распределение учитывает только известные суммы в одной валюте', () => {
  const rows = [
    { query: 'LQDT', amount: 100000, currency: 'RUB' },
    { query: 'Фонд акций', amount: 200000, currency: 'RUB' },
  ];
  const result = holdingAllocation(rows);
  expect(result.total).toBe(300000);
  expect(result.rows.map((row) => ('percent' in row ? row.percent : undefined))).toEqual([33.33, 66.67]);
  expect(result.limitation).toContain('не гарантируют');
  expect(holdingAllocation([rows[0], { ...rows[1], amount: null }]).total).toBeNull();
  expect(holdingAllocation([rows[0], { ...rows[1], currency: 'USD' }]).total).toBeNull();
  expect(() => holdingAllocation([{ ...rows[0], amount: -1 }])).toThrow();
});
test('внешние расходы считаются только от известных баз и ставок', () => {
  const entry = { base: 100000, ratePercent: 1, source: 'https://finmayak.com/funds/49', asOf: '2026-10-30' };
  const exit = { base: 90000, ratePercent: 0.5, source: 'user' };
  const result = externalExpenses({ currency: 'RUB', entry, exit });
  expect(result.entry.result).toBe(1000);
  expect(result.exit.result).toBe(450);
  expect(result.total).toBe(1450);
  expect(result.period).toBeNull();
  expect(
    externalExpenses({ currency: 'RUB', entry, exit, period: { from: '2026-01-01', to: '2026-03-31' } }).period?.to,
  ).toBe('2026-03-31');
  expect(result.limitation).toContain('повторно не вычитаются');
  expect(externalExpenses({ currency: 'RUB', entry, exit: { base: 90000, ratePercent: null } }).total).toBeNull();
  expect(externalExpenses({ currency: 'RUB', entry: { ...entry, source: null }, exit }).entry.result).toBeNull();
  const small = { base: 0.5, ratePercent: 1, source: 'user' };
  expect(externalExpenses({ currency: 'RUB', entry: small, exit: small }).total).toBe(0.01);
  expect(() => externalExpenses({ currency: 'RUB', entry: { ...entry, asOf: '2026-02-30' }, exit })).toThrow();
  expect(() => externalExpenses({ currency: 'RUB', entry: { ...entry, ratePercent: -1 }, exit })).toThrow();
  expect(() =>
    externalExpenses({ currency: 'RUB', entry: { ...entry, source: 'https://example.com' }, exit }),
  ).toThrow();
  expect(() =>
    externalExpenses({ currency: 'RUB', entry, exit, period: { from: '2026-04-01', to: '2026-03-31' } }),
  ).toThrow();
});
test('история карточки сохраняет источник, пропуски и оговорку о выплатах', () => {
  const details = makeDetails(7, 'Фонд', [
    { month: '2025-01', fund: 0.1 },
    { month: '2025-02', fund: -0.1 },
    { month: '2025-03', fund: null },
    { month: '2025-04', fund: 0 },
  ]);
  const result = fundHistoricalWindows(details, 100000, 2);
  expect(result.count).toBe(1);
  expect(result.windows[0].result).toBe(99000);
  expect(result.observations).toBe(3);
  expect(result.source).toBe(details.url);
  expect(result.payoutLimitation).toContain('не подтверждена');
  expect(() => fundHistoricalWindows({ ...details, url: 'https://example.com' }, 100000, 2)).toThrow();
});
test('учитываются только непрерывные окна и убыток до округления', () => {
  const result = historicalWindows(
    100000,
    [
      { month: '2025-01', percent: 10 },
      { month: '2025-02', percent: -10 },
      { month: '2025-03', percent: 0 },
      { month: '2025-05', percent: 1 },
      { month: '2025-06', percent: 1 },
    ],
    2,
  );
  expect(result.count).toBe(3);
  expect(result.windows[0].result).toBe(99000);
  expect(result.losses).toBe(2);
  expect(
    historicalWindows(
      1,
      [
        { month: '2025-01', percent: 0 },
        { month: '2025-03', percent: 0 },
      ],
      2,
    ).count,
  ).toBe(0);
  expect(() =>
    historicalWindows(
      1,
      [
        { month: '2025-01', percent: 0 },
        { month: '2025-01', percent: 0 },
      ],
      1,
    ),
  ).toThrow();
});
