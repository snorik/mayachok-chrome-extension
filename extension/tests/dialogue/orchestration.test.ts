import { test } from 'vitest';
import assert from 'node:assert/strict';
import { parseActions, preferenceToolFor, applyPreferenceCall, planCalls } from '../../src/dialogue/orchestration.ts';
import { preferenceProperties } from '../../src/dialogue/preferences.ts';

test('выбор нескольких действий проверяет форму и перечень', () => {
  const call =
    '<tool_call><function=choose_actions><parameter=actions>["details","holdings"]</parameter></function></tool_call>';
  assert.deepEqual(parseActions(call), ['details', 'holdings']);
  for (const invalid of ['["details","details"]', '["delete"]', '[]', '{}'])
    assert.throws(() => parseActions(call.replace('["details","holdings"]', invalid)));
  assert.throws(() => parseActions(call + call));
});

test('небольшие схемы охватывают все поля и не принимают поля другой группы', () => {
  const fields = ['conditions', 'risk', 'holdings'].flatMap((group) =>
    Object.keys(preferenceToolFor(group).function.parameters.properties),
  );
  assert.equal(new Set(fields).size, fields.length);
  assert.deepEqual([...fields].sort(), Object.keys(preferenceProperties).sort());
  assert.throws(() =>
    applyPreferenceCall(
      'conditions',
      '<tool_call><function=update_preferences><parameter=risk>no</parameter></function></tool_call>',
      'не готов к убытку',
      {},
    ),
  );
  const value = applyPreferenceCall(
    'conditions',
    '<tool_call><function=update_preferences><parameter=amount>100000</parameter><parameter=horizon_months>3</parameter></function></tool_call>',
    '100 000 рублей на три месяца',
    {},
  );
  assert.equal(value.amount, 100000);
  assert.equal(value.horizon_months, 3);
  assert.throws(() =>
    applyPreferenceCall(
      'risk',
      '<tool_call><function=update_preferences><parameter=risk_loss_percent>5</parameter></function></tool_call>',
      'готов к небольшому убытку',
      value,
    ),
  );
});

test('последовательно получает аргументы всех выбранных действий', async () => {
  const replies = [
    '<tool_call><function=choose_actions><parameter=actions>["details","conditions"]</parameter></function></tool_call>',
    '<tool_call><function=get_fund_details><parameter=query>LQDT</parameter></function></tool_call>',
    '<tool_call><function=update_preferences><parameter=amount>100000</parameter></function></tool_call>',
  ];
  const schemas: string[][] = [];
  const calls = await planCalls({
    question: 'LQDT и 100000 рублей',
    context: {},
    generate: async (_, options) => {
      if (!('tools' in options)) throw new Error('Unexpected review');
      schemas.push(options.tools.map((tool) => tool.function.name));
      return [{ generated_text: [{ content: replies.shift() ?? '' }] }];
    },
  });
  assert.deepEqual(schemas, [['choose_actions'], ['get_fund_details'], ['update_preferences']]);
  assert.deepEqual(
    calls.map((call) => call.name),
    ['get_fund_details', 'update_preferences'],
  );
});
