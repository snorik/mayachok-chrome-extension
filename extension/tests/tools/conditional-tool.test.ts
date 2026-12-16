import { test } from 'vitest';
import assert from 'node:assert/strict';
import { calculateConditionalCall, isConditionalFollowup } from '../../src/tools/conditional-tool.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';

const question =
  'Сколько получится из 100 тысяч за год при условной доходности 8%, без пополнений и дополнительных расходов?';
const params = { amount: 100000, rate_percent: 8, months: 12 };
test('условный расчёт проверяет числа и явные допущения', () => {
  const answer = calculateConditionalCall(params, question);
  assert.match(answer, /108\s?000/);
  assert.match(answer, /не прогноз и не гарантия/);
  assert.match(answer, /Для примера считаю сумму в рублях/);
  assert.doesNotMatch(
    calculateConditionalCall(params, question.replace('100 тысяч', '100 тысяч рублей')),
    /Для примера считаю/,
  );
  assert.match(calculateConditionalCall({ ...params, rate_percent: -8 }, question.replace('8%', '-8%')), /92\s?000/);
  for (const [invalid, text] of [
    [{ ...params, amount: 200000 }, question],
    [{ ...params, months: 3 }, question],
    [params, question.replace('условной', 'прошлой')],
    [params, question.replace('доходности 8%', 'исторической доходности 8%')],
    [params, question.replace('без пополнений и дополнительных расходов', 'с пополнениями')],
    [params, `${question}\nНет, с пополнениями.`],
    [params, question.replace('8%', '8% годовых')],
    [params, question.replace('100 тысяч', '100 тысяч долларов')],
    [params, question.replace('100 тысяч', '100 тысяч не в рублях')],
  ] as const)
    assert.throws(() => calculateConditionalCall(invalid, text));
});
test('парсер отклоняет неверные типы и неполные аргументы расчёта', () => {
  const call =
    '<tool_call><function=calculate_conditional><parameter=amount>100000</parameter><parameter=rate_percent>8</parameter><parameter=months>12</parameter></function></tool_call>';
  assert.deepEqual(parseToolCall(call).params, params);
  assert.throws(() => parseToolCall(call.replace('>12<', '>12x<')));
  assert.throws(() => parseToolCall(call.replace('<parameter=months>12</parameter>', '')));
});

test('минус не теряется, иностранная валюта не подменяется рублями', () => {
  const negative = question.replace('8%', '−8%');
  assert.throws(() => calculateConditionalCall(params, negative));
  assert.match(calculateConditionalCall({ ...params, rate_percent: -8 }, negative), /92\s?000/);
  for (const symbol of ['$', '€', '£', '¥']) {
    assert.throws(() => calculateConditionalCall(params, question.replace('тысяч', 'тысяч ' + symbol)));
  }
});

test('уточнение допущений отделяется от новой темы', () => {
  for (const reply of [
    'Без расходов и пополнений',
    'Да, без пополнений, расходов.',
    'Без пополнений и дополнительных расходов',
  ]) {
    assert.ok(isConditionalFollowup(reply));
    assert.match(calculateConditionalCall(params, question.split(', без')[0] + '\n' + reply), /108\s?000/);
  }
  for (const reply of ['Какие расходы у LQDT?', 'Без расходов и пополнений, сравни фонды', 'С пополнениями']) {
    assert.ok(!isConditionalFollowup(reply));
  }
});

test('знак ставки отделён пробелом или записан словом, срок числительным', () => {
  for (const rate of ['минус 8%', '− 8%', '- 8%', '–8%']) {
    const input = question.replace('8%', rate).replace('за год', 'за девять месяцев');
    assert.throws(() => calculateConditionalCall({ ...params, months: 9 }, input));
    assert.match(calculateConditionalCall({ ...params, months: 9, rate_percent: -8 }, input), /92\s?000/);
  }
  assert.throws(() => calculateConditionalCall(params, question.replace('100', 'минус 100')));
});
