import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateConditionalCall } from './conditional-tool.mjs';
import { parseToolCall } from './intent.mjs';

const question = 'Сколько получится из 100 тысяч за год при условной доходности 8%, без пополнений и дополнительных расходов?';
const params = { amount: 100000, rate_percent: 8, months: 12 };
test('условный расчёт проверяет числа и явные допущения', () => {
  const answer = calculateConditionalCall(params, question);
  assert.match(answer, /108\s?000/);
  assert.match(answer, /не прогноз и не гарантия/);
  assert.match(answer, /Для примера считаю сумму в рублях/);
  assert.doesNotMatch(calculateConditionalCall(params, question.replace('100 тысяч', '100 тысяч рублей')), /Для примера считаю/);
  assert.match(calculateConditionalCall({...params, rate_percent: -8}, question.replace('8%', '-8%')), /92\s?000/);
  for (const [invalid, text] of [
    [{...params, amount: 200000}, question], [{...params, months: 3}, question],
    [params, question.replace('условной', 'прошлой')],
    [params, question.replace('доходности 8%', 'исторической доходности 8%')],
    [params, question.replace('без пополнений и дополнительных расходов', 'с пополнениями')],
    [params, `${question}\nНет, с пополнениями.`],
    [params, question.replace('8%', '8% годовых')],
    [params, question.replace('100 тысяч', '100 тысяч долларов')],
    [params, question.replace('100 тысяч', '100 тысяч не в рублях')],
  ]) assert.throws(() => calculateConditionalCall(invalid, text));
});
test('парсер отклоняет неверные типы и неполные аргументы расчёта', () => {
  const call = '<tool_call><function=calculate_conditional><parameter=amount>100000</parameter><parameter=rate_percent>8</parameter><parameter=months>12</parameter></function></tool_call>';
  assert.deepEqual(parseToolCall(call).params, params);
  assert.throws(() => parseToolCall(call.replace('>12<', '>12x<')));
  assert.throws(() => parseToolCall(call.replace('<parameter=months>12</parameter>', '')));
});
