import { test, expect } from 'vitest';
import {
  validateHistoricalCall,
  validateHistoricalFund,
  describeHistoricalWindows,
} from '../../src/tools/historical-tool.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';

test('исторический вызов требует подтверждения фонда, суммы и срока', () => {
  const question = 'Как в прошлом менялись бы 100 тысяч рублей в LQDT за три месяца?';
  const params = { query: 'LQDT', amount: 100000, months: 3 };
  expect(validateHistoricalCall(params, question)).toEqual(params);
  expect(() => validateHistoricalCall({ ...params, amount: 200000 }, question)).toThrow();
  expect(() => validateHistoricalCall(params, 'Подбери LQDT на 100 тысяч рублей за три месяца')).toThrow();
  expect(() => validateHistoricalCall({ ...params, months: 12 }, question)).toThrow();
  expect(() => validateHistoricalCall(params, question + ' Ещё есть 200 тысяч рублей.')).toThrow();
  expect(() => validateHistoricalCall(params, question + ' или за два месяца')).toThrow();
  expect(
    parseToolCall(
      '<tool_call><function=historical_windows><parameter=query>LQDT</parameter><parameter=amount>100000</parameter><parameter=months>3</parameter></function></tool_call>',
    ),
  ).toEqual({ name: 'historical_windows', params });
});

test('фонд истории подтверждается сообщением или единственным проверенным контекстом', () => {
  const fund = { id: 1, name: 'Фонд', ticker: 'LQDT', url: 'https://finmayak.com/funds/1' };
  expect(validateHistoricalFund(fund, 'LQDT', 'История LQDT')).toEqual(fund);
  expect(
    validateHistoricalFund(fund, 'LQDT', 'Как менялись бы 100 тысяч за три месяца?', { contextFunds: [fund] }),
  ).toEqual(fund);
  expect(
    validateHistoricalFund(fund, 'LQDT', 'Как менялись бы 100 тысяч за три месяца?', {
      siteUrl: 'https://finmayak.com/funds/1',
    }),
  ).toEqual(fund);
  expect(() => validateHistoricalFund(fund, 'LQDT', 'История SBMM', { contextFunds: [fund] })).toThrow();
  expect(() =>
    validateHistoricalFund(fund, 'LQDT', 'История', {
      contextFunds: [fund, { id: 2, url: 'https://finmayak.com/funds/2' }],
    }),
  ).toThrow();
  expect(() => validateHistoricalFund(fund, 'OTHER', 'История OTHER')).toThrow();
});

test('ответ об истории содержит охват, пропуски и ограничения выплат', () => {
  const details = {
    id: 1,
    name: 'Фонд',
    url: 'https://finmayak.com/funds/1',
    monthlySeries: [
      { month: '2025-01', fund: 0.1 },
      { month: '2025-02', fund: -0.1 },
      { month: '2025-03', fund: 0 },
      { month: '2025-04', fund: null },
      { month: '2025-05', fund: 0.1 },
    ],
  };
  const result = describeHistoricalWindows(details, 100000, 3);
  expect(result).toContain('99 000 ₽');
  expect(result).toContain('Окон: 1');
  expect(result).toContain('Полнота выплат');
  expect(result).toContain('https://finmayak.com/funds/1');
  expect(describeHistoricalWindows(details, 100000, 6)).toContain('Недостаточно непрерывной истории');
});
