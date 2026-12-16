import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseCall, parseToolCall, parseToolCalls, nextStep, validPreferences } from '../../src/dialogue/intent.ts';
const wrap = (parameters: string) =>
  `<tool_call>\n<function=update_preferences>\n${parameters}\n</function>\n</tool_call>`;
test('принимает вызов после внутреннего рассуждения, но не исполняет вызовы внутри него', () => {
  const call = '<tool_call><function=get_fund_details><parameter=query>LQDT</parameter></function></tool_call>';
  assert.deepEqual(parseToolCall(`Проверю фонд.</think>${call}`), {
    name: 'get_fund_details',
    params: { query: 'LQDT' },
  });
  assert.deepEqual(parseToolCall(`<think>Проверю фонд.</think>${call}`), {
    name: 'get_fund_details',
    params: { query: 'LQDT' },
  });
  assert.throws(() => parseToolCall(`${call}</think>${call}`));
  assert.throws(() => parseToolCall(`Рассуждение</think>${call}${call}`));
});
test('последовательность проверяется целиком до исполнения', () => {
  const first = '<tool_call><function=get_fund_details><parameter=query>LQDT</parameter></function></tool_call>';
  const second = '<tool_call><function=get_fund_details><parameter=query>SBMM</parameter></function></tool_call>';
  assert.deepEqual(
    parseToolCalls(`${first}\n${second}`).map((call) => ('query' in call.params ? call.params.query : undefined)),
    ['LQDT', 'SBMM'],
  );
  assert.throws(() => parseToolCalls(`${first}<tool_call><function=delete></function></tool_call>`));
  assert.throws(() => parseToolCalls(`${first} лишний текст ${second}`));
  assert.throws(() => parseToolCalls(first.repeat(6)));
});
const p = (key: string, value: string | number) => `<parameter=${key}>\n${value}\n</parameter>`;
assert.deepEqual(parseCall(wrap(p('goal', 'preserve') + p('horizon', 'short'))), {
  goal: 'preserve',
  horizon: 'short',
});
for (const value of [
  wrap(p('risk', 'maybe')),
  wrap(p('risk', 'accept') + p('risk', 'no')),
  wrap(p('command', 'delete')),
  wrap(''),
  wrap(p('risk', 'accept')) + ' extra',
])
  assert.throws(() => parseCall(value));
assert.match(nextStep({}) ?? '', /цель/);
assert.match(
  nextStep({
    goal: 'preserve',
    horizon: 'short',
    horizon_months: 3,
    risk: 'unknown',
    amount: 100000,
    currency: 'RUB',
  }) ?? '',
  /процентах/,
);
assert.match(
  nextStep({ goal: 'preserve', horizon: 'short', risk: 'accept', group: 'government_bonds' }) ?? '',
  /сумму/,
);
assert.equal(
  nextStep({
    goal: 'preserve',
    horizon: 'short',
    risk: 'accept',
    risk_loss_percent: 1,
    horizon_months: 3,
    amount: 100000,
    currency: 'RUB',
    liquidity: 'by_date',
  }),
  null,
);
assert.deepEqual(validPreferences({ goal: 'preserve', risk: 'unknown', group: 'invalid', injected: 'x' }), {
  goal: 'preserve',
  risk: 'unknown',
});
const catalogCall = (parameters: string) =>
  `<tool_call>\n<function=get_funds>\n${parameters}\n</function>\n</tool_call>`;
assert.deepEqual(parseToolCall(catalogCall('')), { name: 'get_funds', params: {} });
assert.deepEqual(parseToolCall(catalogCall(p('group', 'money_rub'))), {
  name: 'get_funds',
  params: { group: 'money_rub' },
});
assert.deepEqual(parseToolCall(catalogCall(p('query', 'Ликвидность') + p('sort', 'return_1y_desc'))), {
  name: 'get_funds',
  params: { query: 'Ликвидность', sort: 'return_1y_desc' },
});
for (const value of [
  catalogCall(p('risk', 'accept')),
  catalogCall(p('group', 'bad')),
  catalogCall(p('group', 'money_rub') + p('group', 'money_cny')),
  catalogCall('') + ' extra',
  '<tool_call><function=delete></function></tool_call>',
])
  assert.throws(() => parseToolCall(value));
console.log('Проверки диалога и вызовов инструментов пройдены');
const detailsCall = (parameters: string) =>
  `<tool_call><function=get_fund_details>${parameters}</function></tool_call>`;
assert.deepEqual(parseToolCall(detailsCall(p('query', 'LQDT'))), {
  name: 'get_fund_details',
  params: { query: 'LQDT' },
});
for (const value of [
  detailsCall(''),
  detailsCall(p('id', '143')),
  detailsCall(p('query', 'LQDT') + p('group', 'money_rub')),
  detailsCall(p('query', 'LQDT') + p('query', 'FMSA')),
  detailsCall(p('query', '')),
  detailsCall(p('query', 'a'.repeat(101))),
])
  assert.throws(() => parseToolCall(value));
assert.deepEqual(parseToolCall(catalogCall(p('group_name', 'Новая группа источника'))), {
  name: 'get_funds',
  params: { group_name: 'Новая группа источника' },
});
assert.throws(() => parseToolCall(catalogCall(p('group', 'money_rub') + p('group_name', 'Новая группа'))));
