import { test } from 'vitest';
import assert from 'node:assert/strict';
import { parseStructuredCall, requestStructuredCall } from '../../src/llm/tool-adapter.ts';
const tool = {
  type: 'function',
  function: {
    name: 'find_fund',
    parameters: {
      type: 'object',
      properties: { ticker: { type: 'string' }, limit: { type: 'integer' } },
      required: ['ticker'],
      additionalProperties: false,
    },
  },
};
test('принимает только ожидаемый вызов и проверяет каждый аргумент', () => {
  assert.deepEqual(parseStructuredCall('{"decision":"call","name":"find_fund","arguments":{"ticker":"LQDT"}}', tool), {
    kind: 'call',
    name: 'find_fund',
    params: { ticker: 'LQDT' },
  });
  for (const text of [
    '{}',
    '{"decision":"call","name":"delete","arguments":{}}',
    '{"decision":"call","name":"find_fund","arguments":{}}',
    '{"decision":"call","name":"find_fund","arguments":{"ticker":3}}',
    '{"decision":"call","name":"find_fund","arguments":{"ticker":"LQDT","extra":1}}',
    '{"decision":"call","name":"find_fund","arguments":{"ticker":"LQDT"},"extra":1}',
    'текст',
  ])
    assert.throws(() => parseStructuredCall(text, tool));
});
test('отклоняет незавершённую генерацию и не выполняет вызов', async () => {
  const engine = {
    chat: {
      completions: {
        create: async () => ({
          choices: [
            {
              finish_reason: 'length',
              message: { content: '{"decision":"call","name":"find_fund","arguments":{"ticker":"LQDT"}}' },
            },
          ],
        }),
      },
    },
  };
  await assert.rejects(() => requestStructuredCall(engine, tool, 'Найди LQDT'));
});

test('не выполняет вызов при необходимости уточнения', () => {
  assert.deepEqual(parseStructuredCall('{"decision":"clarify","name":"find_fund","arguments":{}}', tool), {
    kind: 'clarify',
  });
  assert.throws(() =>
    parseStructuredCall('{"decision":"clarify","name":"find_fund","arguments":{"ticker":"LQDT"}}', tool),
  );
});

test('проверяет вложенные схемы и отказывает неизвестным ограничениям', () => {
  const nested = {
    function: {
      name: 'save',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['items'],
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: { kind: { type: 'string', enum: ['fund'] }, amount: { type: 'number' } },
              required: ['kind'],
              additionalProperties: false,
            },
          },
        },
      },
    },
  };
  const call = (arguments_: unknown) => JSON.stringify({ decision: 'call', name: 'save', arguments: arguments_ });
  assert.deepEqual(parseStructuredCall(call({ items: [{ kind: 'fund', amount: 10 }] }), nested), {
    kind: 'call',
    name: 'save',
    params: { items: [{ kind: 'fund', amount: 10 }] },
  });
  assert.throws(() => parseStructuredCall(call({ items: [{ kind: 'other' }] }), nested));
  assert.throws(() => parseStructuredCall(call({ items: [{ kind: 'fund', extra: true }] }), nested));
  Object.assign(nested.function.parameters.properties.items.items.properties.amount, { minimum: 0 });
  assert.throws(() => parseStructuredCall(call({ items: [{ kind: 'fund', amount: -1 }] }), nested));
});
