import { test, expect } from 'vitest';
import { calculateExpensesCall } from '../../src/tools/expenses-tool.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';

test('внешние расходы используют только явно связанные ставки и базы', () => {
  const text = 'Надбавка 1% от 100 000 рублей и скидка 0,5% от 90 000 рублей';
  const params = { entry_base: 100000, entry_rate_percent: 1, exit_base: 90000, exit_rate_percent: 0.5 };
  expect(calculateExpensesCall(params, text)).toContain('Вместе: 1 450 ₽');
  expect(
    calculateExpensesCall({ entry_base: 100000, entry_rate_percent: 1 }, 'Надбавка 1% от 100 000 рублей'),
  ).toContain('Общая сумма неизвестна');
  expect(() => calculateExpensesCall({ ...params, exit_base: 100000 }, text)).toThrow();
  expect(() => calculateExpensesCall(params, text + ' и ещё 2%')).toThrow();
  expect(() => calculateExpensesCall(params, text.replace('100 000 рублей', '100 000 долларов'))).toThrow();
  expect(
    parseToolCall(
      '<tool_call><function=calculate_external_expenses><parameter=entry_base>100000</parameter><parameter=entry_rate_percent>1</parameter></function></tool_call>',
    ).params,
  ).toEqual({ entry_base: 100000, entry_rate_percent: 1 });
  expect(() =>
    parseToolCall(
      '<tool_call><function=calculate_external_expenses><parameter=entry_base>100000</parameter></function></tool_call>',
    ),
  ).toThrow();
});
