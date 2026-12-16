import { test, expect } from 'vitest';
import { validateHistoricalPeriod, describeHistoricalPeriod } from '../../src/tools/historical-period-tool.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';

const params = { query: 'LQDT', amount: 100000, from_month: '2025-01', to_month: '2025-02' };
const question = 'Что было бы с 100 000 рублей в LQDT с 2025-01 по 2025-02?';
const details = {
  id: 1,
  name: 'Фонд',
  url: 'https://finmayak.com/funds/1',
  monthlySeries: [
    { month: '2025-01', fund: 0.1 },
    { month: '2025-02', fund: -0.1 },
    { month: '2025-03', fund: null },
  ],
};

test('период и сумма подтверждаются запросом', () => {
  expect(validateHistoricalPeriod(params, question)).toEqual(params);
  expect(() => validateHistoricalPeriod({ ...params, amount: 200000 }, question)).toThrow();
  expect(() => validateHistoricalPeriod({ ...params, from_month: '2025-02', to_month: '2025-01' }, question)).toThrow();
  expect(() => validateHistoricalPeriod(params, question + ' или 2025-03')).toThrow();
  expect(
    parseToolCall(
      '<tool_call><function=calculate_historical_period><parameter=query>LQDT</parameter><parameter=amount>100000</parameter><parameter=from_month>2025-01</parameter><parameter=to_month>2025-02</parameter></function></tool_call>',
    ).params,
  ).toEqual(params);
});
test('сумма из первого сообщения и месяцы из уточнения проверяются вместе', () => {
  const original = 'Найди похожие на этот фонд, сравни расходы и посчитай результат на 100 тысячах за прошлый год';
  const followup = 'для LQDT с 2025-01 по 2025-12';
  const combined = { ...params, to_month: '2025-12' };
  expect(validateHistoricalPeriod(combined, `${original}\n${followup}`)).toEqual(combined);
  expect(() => validateHistoricalPeriod({ ...combined, amount: 200000 }, `${original}\n${followup}`)).toThrow();
});

test('последовательные месяцы перемножаются, пропущенная история не достраивается', () => {
  const result = describeHistoricalPeriod(details, 100000, '2025-01', '2025-02');
  expect(result).toContain('99 000 ₽');
  expect(result).toContain('Полнота выплат');
  expect(result).toContain('https://finmayak.com/funds/1');
  expect(describeHistoricalPeriod(details, 100000, '2025-01', '2025-03')).toContain('результат не рассчитан');
  expect(() =>
    describeHistoricalPeriod({ ...details, url: 'https://example.com' }, 100000, '2025-01', '2025-02'),
  ).toThrow();
});
