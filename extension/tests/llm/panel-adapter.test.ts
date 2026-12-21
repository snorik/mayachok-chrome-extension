import type { CompletionRequest, Engine } from '../../src/llm/types';
import { unusedEngine } from './unused-engine';
import { assert } from 'vitest';
import { test, expect } from 'vitest';
import { generatePanelCall as generate, serializeCall, isCasualQuestion } from '../../src/llm/panel-adapter.ts';
import { parseToolCall, parseToolCalls, tool as update } from '../../src/dialogue/intent.ts';

async function generatePanelCall(...args: Parameters<typeof generate>) {
  const result = await generate(...args);
  assert(Array.isArray(result));
  return result;
}
function profileDecision(params: Record<string, unknown>) {
  return {
    choose: async () => ['update_preferences'],
    plan: async () => ({
      calls: [{ action: 'conditions', name: 'extract_conditions', params }],
      preferences: {},
      clarifications: [],
    }),
  };
}
const tool = {
  type: 'function',
  function: {
    name: 'get_fund_details',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
};
test('обычный разговор возвращает текст модели и отклоняет неподтверждённые финансовые утверждения', async () => {
  const engine = (content: string) => ({
    chat: { completions: { create: async () => ({ choices: [{ finish_reason: 'stop', message: { content } }] }) } },
  });
  const messages = [{ role: 'user' as const, content: 'Как дела?' }];
  const answer = async (content: string) =>
    (await generatePanelCall(engine(content), messages, { tools: [] }))[0].generated_text[0].content;
  expect(await answer('Всё хорошо, спасибо! Чем могу помочь?')).toBe('Всё хорошо, спасибо! Чем могу помочь?');
  expect(await answer('<think>черновик</think>Всё хорошо!')).toBe('Всё хорошо!');
  await expect(answer('Доходность будет 20%.')).rejects.toThrow('проверку');
  await expect(answer('Читайте https://example.com')).rejects.toThrow('проверку');
  await expect(answer('Фонды всегда приносят доход.')).rejects.toThrow('проверку');
  await expect(answer('Найду лучший вариант для вас.')).rejects.toThrow('проверку');
  await expect(answer('Помогу с вашими фондами.')).rejects.toThrow('проверку');
});
test('обычная реплика без инструмента может получить разговорный ответ, финансовый вопрос не переходит в этот путь', async () => {
  let request: CompletionRequest | undefined;
  const engine: Engine = {
    chat: {
      completions: {
        create: async (options) => {
          request = options;
          return { choices: [{ finish_reason: 'stop', message: { content: 'Я здесь и с радостью поболтаю.' } }] };
        },
      },
    },
  };
  const update = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const result = await generatePanelCall(
    engine,
    [
      {
        role: 'user',
        content:
          'Контекст: {"conditions":{},"turns":[["user","Привет"],["assistant","Здравствуйте!"],["system","лишнее"]]}\nПоследнее сообщение: Расскажи о себе',
      },
    ],
    { tools: [update, tool] },
    { choose: async () => ['chat'] },
  );
  expect(request?.messages.slice(1)).toEqual([
    { role: 'user', content: 'Привет' },
    { role: 'assistant', content: 'Здравствуйте!' },
    { role: 'user', content: 'Расскажи о себе' },
  ]);
  expect(result[0].conversational).toBe(true);
  expect(result[0].generated_text[0].content).toBe('Я здесь и с радостью поболтаю.');
  expect(request?.extra_body?.enable_thinking).toBe(false);
  expect(isCasualQuestion('Куда вложить 50 тысяч?')).toBe(false);
  expect(isCasualQuestion('Какой фонд выбрать?')).toBe(false);
  expect(isCasualQuestion('Как относишься к депозитам?')).toBe(false);
  expect(isCasualQuestion('Какой потенциал роста?')).toBe(false);
  await expect(
    generatePanelCall(
      engine,
      [{ role: 'user', content: 'Куда вложить 50 тысяч?' }],
      { tools: [update, tool] },
      { choose: async () => ['clarify'] },
    ),
  ).rejects.toThrow('Уточните');
});
test('точное исправление неоднозначного имеющегося фонда сохраняет остальные вложения', async () => {
  const previous = { holdings: [{ query: 'LQDT' }, { query: 'фонд российских акций' }] };
  const message = `Контекст: ${JSON.stringify({ conditions: previous })}\nПоследнее сообщение: Фонд российских акций — SBMX`;
  const update = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: message }],
    { tools: [update, tool] },
    profileDecision({ holdings: [{ query: 'SBMX', replace_query: 'фонд российских акций' }] }),
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({
    name: 'update_preferences',
    params: { holdings: [{ query: 'SBMX', replace_query: 'фонд российских акций' }] },
  });
});
test('прямой ответ на вопрос о цели сохраняется без угадывания остальных условий', async () => {
  const update = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Хочу растить капитал' }],
    { tools: [update, tool] },
    profileDecision({ goal: 'growth' }),
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({
    name: 'update_preferences',
    params: { goal: 'growth' },
  });
});
test('прямой ответ о возможности отложить выход не изменяет вложения', async () => {
  const update = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const context = `Контекст: ${JSON.stringify({ conditions: { holdings: [{ query: 'LQDT' }] } })}\nПоследнее сообщение: Могу отложить выход`;
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: context }],
    { tools: [update, tool] },
    profileDecision({ liquidity: 'flexible' }),
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({
    name: 'update_preferences',
    params: { liquidity: 'flexible' },
  });
});
test('прямое сравнение двух тикеров не теряет один из названных фондов', async () => {
  const comparison = {
    type: 'function',
    function: { name: 'compare_named_funds', parameters: { type: 'object', properties: {} } },
  };
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Сравни LQDT и SBMX' }],
    { tools: [comparison, tool] },
    {
      choose: async () => ['compare_named_funds'],
      request: async () => ({
        kind: 'call',
        name: 'compare_named_funds',
        params: { first_query: 'LQDT', second_query: 'SBMX' },
      }),
    },
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({
    name: 'compare_named_funds',
    params: { first_query: 'LQDT', second_query: 'SBMX' },
  });
});
test('прямой запрос о фонде по тикеру не превращается в объяснение общего термина', async () => {
  const update = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Объясни LQDT' }],
    { tools: [update, tool] },
    {
      choose: async () => ['get_fund_details'],
      request: async () => ({ kind: 'call', name: 'get_fund_details', params: { query: 'LQDT' } }),
      profileChooser: async () => ({ kind: 'call', params: { actions: ['details'] } }),
    },
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({
    name: 'get_fund_details',
    params: { query: 'LQDT' },
  });
});
test('запрос списка денежного рынка с явной валютой не превращается в профиль', async () => {
  const list = { type: 'function', function: { name: 'get_funds', parameters: { type: 'object', properties: {} } } };
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Покажи фонды денежного рынка в рублях' }],
    { tools: [list, tool] },
    {
      choose: async () => ['get_funds'],
      request: async () => ({ kind: 'call', name: 'get_funds', params: { group: 'money_rub' } }),
    },
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({
    name: 'get_funds',
    params: { group: 'money_rub' },
  });
});
test('исправленный срок с числительным в родительном падеже сохраняется', async () => {
  const update = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Нет, срок до трёх месяцев' }],
    { tools: [update, tool] },
    profileDecision({ horizon_months: 3 }),
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({
    name: 'update_preferences',
    params: { horizon_months: 3 },
  });
});
test('прямой отказ от убытка сохраняется как изменение риска', async () => {
  const update = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Теперь не готов к убытку' }],
    { tools: [update, tool] },
    profileDecision({ risk: 'no' }),
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({
    name: 'update_preferences',
    params: { risk: 'no' },
  });
});
test('экспериментальный мост возвращает один вызов существующему строгому парсеру', async () => {
  const output = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'LQDT' }],
    { tools: [tool] },
    { request: async () => ({ kind: 'call', name: 'get_fund_details', params: { query: 'LQDT' } }) },
  );
  expect(parseToolCall(output[0].generated_text[0].content)).toEqual({
    name: 'get_fund_details',
    params: { query: 'LQDT' },
  });
  expect(() => serializeCall('get_fund_details', { query: '</parameter>' })).toThrow();
});
test('не исполняет частичный план и не принимает чужое имя', async () => {
  const options = { tools: [tool, { ...tool, function: { ...tool.function, name: 'get_funds' } }] };
  await expect(
    generatePanelCall(unusedEngine, [{ role: 'user', content: 'тест' }], options, {
      choose: async () => ['get_funds', 'get_fund_details'],
      request: async (_engine, t) =>
        t.function.name === 'get_funds' ? { kind: 'call', name: 'get_funds', params: {} } : { kind: 'clarify' },
    }),
  ).rejects.toThrow('Уточните');
  await expect(
    generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: 'тест' }],
      { tools: [tool] },
      { request: async () => ({ kind: 'call', name: 'delete', params: {} }) },
    ),
  ).rejects.toThrow();
});
test('выдаёт все проверенные вызовы одним планом', async () => {
  const options = { tools: [tool, { ...tool, function: { ...tool.function, name: 'get_funds' } }] };
  const output = await generatePanelCall(unusedEngine, [{ role: 'user', content: 'тест' }], options, {
    choose: async () => ['get_funds', 'get_fund_details'],
    request: async (_engine, t) => ({
      kind: 'call',
      name: t.function.name,
      params: t.function.name === 'get_funds' ? {} : { query: 'LQDT' },
    }),
  });
  expect(parseToolCalls(output[0].generated_text[0].content).map((call) => call.name)).toEqual([
    'get_funds',
    'get_fund_details',
  ]);
});
test('условия собираются из проверенных этапов, без выдуманных полей', async () => {
  const prefTool = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const output = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Контекст: {"conditions":{}}\nПоследнее сообщение: 100000 рублей на три месяца' }],
    { tools: [prefTool] },
    {
      plan: async () => ({
        calls: [
          { name: 'extract_conditions', action: 'conditions', params: { amount: 100000, horizon_months: 3 } },
          { name: 'extract_risk', action: 'risk', params: { risk: 'accept' } },
        ],
        clarifications: ['goal'],
        preferences: {},
      }),
    },
  );
  expect(parseToolCall(output[0].generated_text[0].content).params).toEqual({
    amount: 100000,
    horizon_months: 3,
    risk: 'accept',
  });
  expect(output[0].clarifications).toEqual(['goal']);
});
test('при отказе модели условия не записываются; смешанный запрос не упрощается', async () => {
  const prefTool = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const options = { tools: [prefTool] };
  const dependencies = {
    plan: async () => {
      throw Error('Уточните условия: ни одно значение не удалось подтвердить.');
    },
  };
  await expect(
    generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: 'Есть 100 000 рублей на 2–3 месяца, хочу сохранить деньги.' }],
      options,
      dependencies,
    ),
  ).rejects.toThrow('Уточните');
  await expect(
    generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: 'Есть 100 000 рублей на 2–3 месяца, хочу сохранить деньги, готов к риску.' }],
      options,
      dependencies,
    ),
  ).rejects.toThrow('Уточните');
});
test('независимый выбор модели добавляет пропущенные сообщённые вложения', async () => {
  const prefTool = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const output = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'У меня LQDT' }],
    { tools: [tool, prefTool] },
    {
      choose: async () => ['get_fund_details'],
      profileChooser: async () => ({ kind: 'call', params: { actions: ['holdings'] } }),
      request: async () => ({ kind: 'call', name: 'get_fund_details', params: { query: 'LQDT' } }),
      plan: async () => ({
        preferences: {},
        clarifications: [],
        calls: [{ name: 'extract_holdings', action: 'holdings', params: { holdings: [{ query: 'LQDT' }] } }],
      }),
    },
  );
  expect(parseToolCalls(output[0].generated_text[0].content).map((call) => call.name)).toEqual([
    'get_fund_details',
    'update_preferences',
  ]);
});
test('гипотетическая сумма в истории не превращается в портфель', async () => {
  const historyTool = {
    type: 'function',
    function: { name: 'historical_windows', parameters: { type: 'object', properties: {} } },
  };
  const prefTool = {
    type: 'function',
    function: { name: 'update_preferences', parameters: { type: 'object', properties: {} } },
  };
  const output = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Как в прошлом менялись бы 100 тысяч рублей в LQDT за три месяца?' }],
    { tools: [historyTool, prefTool] },
    {
      choose: async () => ['historical_windows', 'update_preferences'],
      profileChooser: async () => {
        throw Error('не должен вызываться');
      },
      plan: async () => {
        throw Error('не должен вызываться');
      },
      request: async () => ({
        kind: 'call',
        name: 'historical_windows',
        params: { query: 'LQDT', amount: 100000, months: 3 },
      }),
    },
  );
  expect(parseToolCalls(output[0].generated_text[0].content).map((call) => call.name)).toEqual(['historical_windows']);
});
test('исторический срок без дат направляется на окна, а не на конкретный период', async () => {
  const historyTool = {
    type: 'function',
    function: { name: 'historical_windows', parameters: { type: 'object', properties: {} } },
  };
  const periodTool = {
    type: 'function',
    function: { name: 'calculate_historical_period', parameters: { type: 'object', properties: {} } },
  };
  const output = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Как в прошлом менялись бы 100 тысяч рублей в LQDT за три месяца?' }],
    { tools: [historyTool, periodTool] },
    {
      choose: async () => ['historical_windows'],
      request: async (_engine, selected) => ({
        kind: 'call',
        name: selected.function.name,
        params: { query: 'LQDT', amount: 100000, months: 3 },
      }),
    },
  );
  expect(parseToolCalls(output[0].generated_text[0].content).map((call) => call.name)).toEqual(['historical_windows']);
});
test('поиск фонда без запроса выплат не превращается в поиск выплат', async () => {
  const fundsTool = {
    type: 'function',
    function: { name: 'get_funds', parameters: { type: 'object', properties: {} } },
  };
  const payoutsTool = {
    type: 'function',
    function: { name: 'search_payout_terms', parameters: { type: 'object', properties: {} } },
  };
  const output = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Найди фонды управляющей компании Ингосстрах.' }],
    { tools: [fundsTool, payoutsTool] },
    {
      choose: async () => ['get_funds'],
      request: async (_engine, selected) => ({
        kind: 'call',
        name: selected.function.name,
        params: { query: 'Ингосстрах' },
      }),
    },
  );
  expect(parseToolCalls(output[0].generated_text[0].content).map((call) => call.name)).toEqual(['get_funds']);
});
test('ошибка подтверждения просит уточнение, а ошибка движка не маскируется', async () => {
  await expect(
    generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: 'тест' }],
      { tools: [tool] },
      {
        request: async () => {
          throw Error('Неизвестный аргумент');
        },
      },
    ),
  ).rejects.toMatchObject({ code: 'CLARIFY' });
  await expect(
    generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: 'тест' }],
      { tools: [tool] },
      {
        request: async () => {
          throw Error('GPU lost');
        },
      },
    ),
  ).rejects.toThrow('GPU lost');
});

test('после результата модель выбирает только доступную операцию', async () => {
  const review = { pending: null, available: [], question: 'Найди и сравни первые два', count: 3, turns: [] };
  const run = async (content: string) => {
    const result = await generate(
      {
        chat: {
          completions: {
            create: async (request) => {
              expect(request.messages[1].content).toContain(review.question);
              return { choices: [{ finish_reason: 'stop', message: { content } }] };
            },
          },
        },
      },
      [],
      { review },
    );
    assert(!Array.isArray(result));
    return result;
  };
  expect((await run('{"action":"first_two","question":""}')).action).toBe('first_two');
  for (const text of ['oops', '{"action":"details","question":""}', '{"action":"unknown","question":""}'])
    expect((await run(text)).action).toBe('finish');
});

test('после суммы и цели короткий срок ведёт к вопросу о валюте, включая повтор после ошибки', async () => {
  const { dialoguePrompt } = await import('../../src/dialogue/conversation.ts');
  const { nextStep, checkPreferenceEvidence } = await import('../../src/dialogue/preferences.ts');
  const { routeCategories } = await import('../../src/domain/category-rules.ts');
  const conditions = { amount: 50000, goal: 'income' };
  const options = { tools: [update, tool] };
  const choose = async () => {
    throw Error('Обычный маршрут');
  };
  const run = (question: string, lastQuestion: string | null = nextStep(conditions), months?: number) =>
    generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: dialoguePrompt([], question, { conditions, lastQuestion }) }],
      options,
      months ? profileDecision({ horizon_months: months }) : { choose },
    );
  for (const [question, months] of [
    ['через пару лет', 24],
    ['на пару месяцев', 2],
    ['через два года', 24],
    ['полгода', 6],
    ['год', 12],
    ['18 месяцев', 18],
  ] as const) {
    for (const last of [nextStep(conditions), '']) {
      const result = await run(question, last, months);
      const call = parseToolCall(result[0].generated_text[0].content);
      expect(call).toEqual({ name: 'update_preferences', params: { horizon_months: months } });
      assert(call.name === 'update_preferences');
      const state = checkPreferenceEvidence(call.params, question, conditions);
      expect(state).toMatchObject({ ...conditions, horizon_months: months });
      const route = routeCategories(state);
      assert('question' in route);
      expect(route.question).toContain('валюте');
    }
  }
  await expect(run('не через пару лет')).rejects.toThrow('Обычный маршрут');
  for (const question of ['через пару лет или пять', 'через пару лет, в рублях', 'пару фондов']) {
    await expect(run(question)).rejects.toThrow('Обычный маршрут');
  }
  await expect(run('через пару лет', 'Какие фонды сравнить?')).rejects.toThrow('Обычный маршрут');
});

test('явная цель получать выплаты сохраняет и способ получения дохода', async () => {
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'получать выплаты' }],
    {
      tools: [update, tool],
    },
    profileDecision({ goal: 'income', income_mode: 'payouts' }),
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({
    name: 'update_preferences',
    params: { goal: 'income', income_mode: 'payouts' },
  });
});

test('сумма, цель и повтор переживают сериализацию и ведут к сроку без выбора портфеля', async () => {
  const { allocationTool } = await import('../../src/tools/local-tools.ts');
  const { dialoguePrompt } = await import('../../src/dialogue/conversation.ts');
  const { nextStep, checkPreferenceEvidence, validPreferences, HORIZON_QUESTION } =
    await import('../../src/dialogue/preferences.ts');
  const patches = [
    { amount: 10000, currency: 'RUB' },
    { goal: 'preserve' },
    { amount: 10000 },
    { amount: 10000 },
    { amount: 12500 },
    { horizon_months: 8 },
  ];
  let conditions = {};
  async function turn(question: string) {
    const content = dialoguePrompt([], question, { conditions, lastQuestion: nextStep(conditions) });
    const result = await generatePanelCall(
      unusedEngine,
      [{ role: 'user', content }],
      {
        tools: [update, allocationTool, tool],
      },
      profileDecision(patches.shift()!),
    );
    const call = parseToolCall(result[0].generated_text[0].content);
    assert(call.name === 'update_preferences');
    conditions = validPreferences(
      JSON.parse(JSON.stringify(checkPreferenceEvidence(call.params, question, conditions))),
    );
  }
  await turn('Хочу вложить 10000 руб');
  expect(conditions).toEqual({ amount: 10000, currency: 'RUB' });
  for (const q of ['хочу сохранить деньги', 'я написал 10к руб', 'я же уже указала 10 тысяч рублей']) {
    await turn(q);
    expect(conditions).toEqual({ amount: 10000, currency: 'RUB', goal: 'preserve' });
    expect(nextStep(conditions)).toBe(HORIZON_QUESTION);
  }
  await turn('точнее 12,5 тыс. рублей');
  await turn('Деньги понадобятся через восемь месяцев');
  expect(conditions).toMatchObject({ amount: 12500, currency: 'RUB', goal: 'preserve', horizon_months: 8 });
});

test('условия с валютой, сроком и отдельным вопросом проверяются независимо', async () => {
  const { educationTool } = await import('../../src/tools/education-tool.ts');
  const { investmentConditions } = await import('../../src/dialogue/preferences.ts');
  for (const q of [
    'Хочу сохранить 30000 рублей на год, объясни комиссии',
    'Что такое комиссии и хочу сохранить 30к ₽ на год',
  ] as const) {
    const result = await generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: q }],
      {
        tools: [update, educationTool],
      },
      {
        ...profileDecision({ amount: 30000, currency: 'RUB', goal: 'preserve', horizon_months: 12 }),
        choose: async () => ['update_preferences', 'explain_fund_term'],
        request: async () => ({ kind: 'call', name: 'explain_fund_term', params: { topic: 'fees' } }),
      },
    );
    expect(parseToolCalls(result[0].generated_text[0].content)).toEqual(
      expect.arrayContaining([
        {
          name: 'update_preferences',
          params: { amount: 30000, currency: 'RUB', goal: 'preserve', horizon_months: 12 },
        },
        { name: 'explain_fund_term', params: { topic: 'fees' } },
      ]),
    );
  }
  expect(investmentConditions('Хочу вложить 10 тысяч рублей, получать выплаты через 2 года')).toEqual({
    amount: 10000,
    currency: 'RUB',
    goal: 'income',
    income_mode: 'payouts',
    horizon_months: 24,
  });
  expect(investmentConditions('у меня 50к')).toEqual({ amount: 50000 });
  expect(
    investmentConditions('10к руб', {
      amount: 50000,
      goal: 'preserve',
      horizon_months: 6,
      horizon: 'medium',
      currency: 'RUB',
    }),
  ).toBeNull();
  expect(investmentConditions('Планирую инвестировать 2 000 CNY')).toEqual({ amount: 2000, currency: 'CNY' });
  for (const q of [
    'не хочу вложить 10к руб',
    '10к или 20к',
    'у меня 10к в LQDT',
    'потеря 10к руб',
    '10к и 10к',
    'рассчитай 5% от 10к',
    '10к руб на 3–2 года',
    '-100 руб',
    '10к не в рублях',
  ])
    expect(investmentConditions(q)).toBeNull();
});

test('аргументы в решении clarify не ломают экземпляр модели', async () => {
  const content = JSON.stringify({ decision: 'clarify', name: tool.function.name, arguments: { query: 'LQDT' } });
  const engine: Engine = {
    chat: { completions: { create: async () => ({ choices: [{ finish_reason: 'stop', message: { content } }] }) } },
  };
  await expect(
    generatePanelCall(engine, [{ role: 'user', content: 'О каком фонде речь?' }], { tools: [tool] }),
  ).rejects.toMatchObject({ code: 'CLARIFY' });
});

test('вопрос о термине сочетается с любым проверенным самостоятельным сроком', async () => {
  const { educationTool, explicitTerm, explainFundTerm } = await import('../../src/tools/education-tool.ts');
  for (const [part, topic] of [
    ['что такое комиссии фонда', 'fees'],
    ['что  такое фонд?', 'pif'],
    ['объясните термин пай', 'unit'],
    ['поясни расходы фонда простыми словами', 'fees'],
    ['что такое просадка ПИФа', 'risk'],
  ] as const) {
    const result = await generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: part + ' и срок до девяти месяцев' }],
      {
        tools: [update, educationTool],
      },
      {
        ...profileDecision({ horizon_months: 9 }),
        choose: async () => ['explain_fund_term', 'update_preferences'],
        request: async () => ({ kind: 'call', name: 'explain_fund_term', params: { topic } }),
      },
    );
    expect(parseToolCalls(result[0].generated_text[0].content)).toEqual([
      { name: 'explain_fund_term', params: { topic } },
      { name: 'update_preferences', params: { horizon_months: 9 } },
    ]);
    expect(explainFundTerm({ topic }, part)).toContain('Источник');
  }
  for (const text of ['поясни расходы LQDT', 'что такое риск и доходность', 'не объясняй пай'])
    expect(explicitTerm(text)).toBeNull();
});

test('S03 обе границы срока проверяются по исходному сообщению после выбора модели', async () => {
  const { checkPreferenceEvidence, nextStep, investmentConditions } = await import('../../src/dialogue/preferences.ts');
  for (const [text, min, max] of [
    ['Есть 100 000 рублей на 2–3 месяца, хочу сохранить деньги', 2, 3],
    ['Хочу сохранить 10к руб на 2–3 года', 24, 36],
  ] as const) {
    const result = await generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: text }],
      { tools: [update, tool] },
      profileDecision({
        amount: min === 2 ? 100000 : 10000,
        currency: 'RUB',
        goal: 'preserve',
        horizon_months: max,
      }),
    );
    const call = parseToolCall(result[0].generated_text[0].content);
    assert(call.name === 'update_preferences');
    const state = checkPreferenceEvidence(call.params, text);
    expect(state).toMatchObject({ currency: 'RUB', goal: 'preserve', horizon_min_months: min, horizon_months: max });
    expect(nextStep(state)).toContain('снижение');
  }
  for (const tail of [' или 6 месяцев', ' и сравни LQDT и SBMM', ' но не на 2 месяца'])
    expect(investmentConditions('10к руб на 2–3 года' + tail)).toBeNull();
});

test('ответы о доступе проверяем в контексте последнего вопроса', async () => {
  const { accessAnswers } = await import('../../src/dialogue/preferences.ts');
  const { checkPreferenceEvidence, nextStep } = await import('../../src/dialogue/preferences.ts');
  const state = {
    goal: 'preserve',
    amount: 100000,
    currency: 'RUB',
    horizon: 'short',
    horizon_months: 3,
    risk: 'accept',
    risk_loss_percent: 5,
  };
  for (const [reply, value] of [
    ['к указанной дате', 'by_date'],
    ['в любой момент', 'anytime'],
    ['могу отложить', 'flexible'],
  ] as const) {
    expect(nextStep(state)).toBeTruthy();
    const content = accessAnswers.find((option) => option.replies.includes(reply) || option.full === reply)!.full;
    const result = await generatePanelCall(
      unusedEngine,
      [{ role: 'user', content }],
      { tools: [update, tool] },
      profileDecision({ liquidity: value }),
    );
    const call = parseToolCall(result[0].generated_text[0].content);
    assert(call.name === 'update_preferences');
    expect(checkPreferenceEvidence(call.params, content, state).liquidity).toBe(value);
  }
});

test('выбранный инструмент без аргументов не требует генерации параметров', async () => {
  const { cashTool } = await import('../../src/tools/local-tools');
  const result = await generatePanelCall(
    unusedEngine,
    [{ role: 'user', content: 'Как работает ежемесячная капитализация?' }],
    { tools: [cashTool, tool] },
    { choose: async () => ['cash_flow'] },
  );
  expect(parseToolCall(result[0].generated_text[0].content)).toEqual({ name: 'cash_flow', params: {} });
});

test('Короткий вопрос о термине не принуждает модель к вызову справочника', async () => {
  const { educationTool } = await import('../../src/tools/education-tool');
  await expect(
    generatePanelCall(
      unusedEngine,
      [{ role: 'user', content: 'что такое фонд?' }],
      { tools: [update, educationTool] },
      { choose: async () => ['clarify'] },
    ),
  ).rejects.toMatchObject({ code: 'CLARIFY' });
});
