import { test, expect } from 'vitest';
import { calculateSequenceCall } from '../../src/tools/sequence-tool.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';

test('последовательные изменения подтверждаются текстом и знаком', () => {
  const question = '100 000 рублей последовательно изменились на +10% и −10%. Сколько осталось?';
  const params = { amount: 100000, rates_percent: [10, -10] };
  expect(calculateSequenceCall(params, question)).toContain('99 000 ₽');
  expect(calculateSequenceCall(params, question.replace('+10%', 'плюс 10%').replace('−10%', 'минус 10%'))).toContain(
    '99 000 ₽',
  );
  expect(() => calculateSequenceCall(params, question.replace('−10%', '+−10%'))).toThrow();
  expect(
    parseToolCall(
      '<tool_call><function=calculate_sequence><parameter=amount>100000</parameter><parameter=rates_percent>[10,-10]</parameter></function></tool_call>',
    ).params,
  ).toEqual(params);
  expect(() => calculateSequenceCall({ ...params, rates_percent: [-10, 10] }, question)).toThrow();
  expect(() => calculateSequenceCall(params, question.replace('−10%', '10%'))).toThrow();
  expect(() => calculateSequenceCall(params, question + ' Комиссия неизвестна.')).toThrow();
  expect(() =>
    parseToolCall(
      '<tool_call><function=calculate_sequence><parameter=amount>100000</parameter><parameter=rates_percent>[10,"-10"]</parameter></function></tool_call>',
    ),
  ).toThrow();
});
