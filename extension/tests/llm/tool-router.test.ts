import { test, expect } from 'vitest';
import { chooseToolNames, extractToolPlan, normalizeToolSchema } from '../../src/llm/tool-router.ts';
const tools = [
  {
    type: 'function',
    function: {
      name: 'find_fund',
      description: 'Найти фонд',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
];
const engine = (response: string) => ({
  chat: {
    completions: { create: async () => ({ choices: [{ finish_reason: 'stop', message: { content: response } }] }) },
  },
});
test('выбор ограничен известными уникальными действиями', async () => {
  expect(await chooseToolNames(engine('{"tools":["find_fund"]}'), tools, 'Найди LQDT')).toEqual(['find_fund']);
  for (const value of [
    '{"tools":["other"]}',
    '{"tools":["find_fund","find_fund"]}',
    '{"tools":["find_fund","clarify"]}',
    '{"tools":[]}',
  ])
    await expect(chooseToolNames(engine(value), tools, 'тест')).rejects.toThrow();
});
test('уточнение блокирует весь план, схемы объектов запрещают лишние поля', async () => {
  const result = await extractToolPlan(engine('{"tools":["find_fund"]}'), tools, 'Найди LQDT', async () => ({
    kind: 'clarify',
  }));
  expect(result).toEqual({ kind: 'clarify', calls: [] });
  expect(normalizeToolSchema({ type: 'object', properties: { x: { type: ['number', 'null'] } } })).toEqual({
    type: 'object',
    properties: { x: { type: 'number' } },
    additionalProperties: false,
    required: [],
  });
});

test('разговор выбирается отдельно от инструментов', async () => {
  expect(await chooseToolNames(engine('{"tools":["chat"]}'), tools, 'Я тоже рад')).toEqual(['chat']);
  await expect(chooseToolNames(engine('{"tools":["chat","find_fund"]}'), tools, 'Привет')).rejects.toThrow();
});
