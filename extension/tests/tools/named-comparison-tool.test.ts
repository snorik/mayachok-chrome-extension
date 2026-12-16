import { makeDetails } from '../fixtures/fund';
import { test, expect } from 'vitest';
import {
  validateNamedComparison,
  validateOverlapCall,
  describeNamedComparison,
} from '../../src/tools/named-comparison-tool.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';

const detail = (id: number, group: string, date: string, fraction: number) => {
  const source = `https://finmayak.com/funds/${id}`;
  return {
    ...makeDetails(id, `Фонд ${id}`),
    id,
    name: `Фонд ${id}`,
    group,
    url: `https://finmayak.com/funds/${id}`,
    returns: [{ source, period: '1y', fraction, startDate: '2025-01-01', asOf: date, priceSource: 'moex' }],
    actualFeePercent: { source, value: 0.5, asOf: '2026-09-01' },
    latestNav: { source, unitPrice: null, upstreamSource: null, nav: 1000000, asOf: date },
    analytics: {
      source,
      asOf: '2026-11-30',
      value: { benchmarkLabel: null, benchmarkKey: null, windows: { 36: { volatility: 0.2, max_drawdown: 0.1 } } },
    },
    ratings: [{ source, division: 'main', group, priceSource: null, stars: 4, asOf: '2026-11-30' }],
  };
};

test('запрос требует все названные разные фонды', () => {
  const question = 'Сравни LQDT и SBMM';
  const params = { first_query: 'LQDT', second_query: 'SBMM' };
  expect(validateNamedComparison(params, question)).toEqual(['LQDT', 'SBMM']);
  expect(() => validateNamedComparison({ first_query: 'LQDT', second_query: 'OTHER' }, question)).toThrow();
  expect(() => validateNamedComparison({ first_query: 'LQDT', second_query: 'LQDT' }, question)).toThrow();
  expect(() => validateNamedComparison(params, question + ' и TBRU')).toThrow();
  expect(
    parseToolCall(
      '<tool_call><function=compare_named_funds><parameter=first_query>LQDT</parameter><parameter=second_query>SBMM</parameter></function></tool_call>',
    ).params,
  ).toEqual(params);
  expect(validateOverlapCall(params, 'Что общего в составе LQDT и SBMM?')).toEqual(['LQDT', 'SBMM']);
  expect(validateOverlapCall({ ...params, third_query: '' }, 'Что общего в составе LQDT и SBMM?')).toEqual([
    'LQDT',
    'SBMM',
  ]);
  expect(() => validateOverlapCall(params, question)).toThrow();
  expect(
    parseToolCall(
      '<tool_call><function=compare_fund_holdings><parameter=first_query>LQDT</parameter><parameter=second_query>SBMM</parameter></function></tool_call>',
    ).params,
  ).toEqual(params);
});

test('даты и ограничения сохраняются при описательном сравнении', () => {
  const a = detail(1, 'Группа A', '2026-12-10', 0.1);
  const b = detail(2, 'Группа B', '2026-12-09', 0.2);
  const result = describeNamedComparison([a, b]);
  expect(result).toContain('сравнение описательное');
  expect(result).toContain('2026-12-10');
  expect(result).toContain('2026-12-09');
  expect(result).toContain('Даты, периоды и окна риска могут различаться');
  expect(result).toContain('учёт выплат неизвестен');
  expect(result).toContain('Не является инвестиционной рекомендацией');
  expect(describeNamedComparison([a, { ...b, group: 'Группа A' }])).toContain('одной указанной группе');
  expect(() => describeNamedComparison([a, a])).toThrow();
});
