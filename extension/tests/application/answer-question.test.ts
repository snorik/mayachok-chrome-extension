import { chooseToolNames } from '../../../experiments/webllm-mv3/tool-router';
import { toolQuestion, output } from '../fixtures/semantic';
import { expect, test, vi } from 'vitest';
import { answerQuestion } from '../../src/application/answer-question';

function greeting() {
  const question = 'Привет!';
  return {
    question,
    messages: [{ role: 'user' as const, content: question }],
    preferences: {},
    suggestionFunds: [],
    siteUrl: 'https://finmayak.com/',
    conditional: null,
    confirmed: false,
    pendingBefore: null,
    pendingFundResearch: null,
    researchFollowup: false,
    generator: vi.fn().mockResolvedValue([{ conversational: true, generated_text: [{ content: 'Здравствуйте!' }] }]),
    setWork: vi.fn(),
    requireSite: vi.fn().mockResolvedValue(undefined),
  };
}

function prepareModel(context: ReturnType<typeof greeting>) {
  const changes: Record<string, Record<string, unknown>> = {
    'у меня есть 10 000 руб, куда вложить?': { amount: 10000, currency: 'RUB' },
    'хочу получать выплаты': { goal: 'income' },
    'через 5 лет': { horizon_months: 60 },
    'у меня есть 10к руб': { amount: 10000, currency: 'RUB' },
    'у меня есть 900 000 руб': { amount: 900000, currency: 'RUB' },
    '900 000 руб': { amount: 900000, currency: 'RUB' },
    'хочу много денег': { goal: 'growth' },
    'что купить?': {},
    'как работать с этим инструментом?': { intent: 'tools', reply: 'help' },
    'не знаю': { intent: 'tools', reply: 'risk_help' },
    'пока не знаю': { intent: 'tools', reply: 'skip_risk' },
    'через 2 года устроит': { liquidity: 'by_date' },
    'срок до 24 мес.': { horizon_months: 24 },
    'Предложи пару фондов': { reply: 'examples', count: 2 },
    'так это справка! а мне нужны конкретные фонды': { reply: 'examples' },
    зациклился: { reply: 'examples' },
    'покажи топ 3 фонда': { reply: 'examples', count: 3 },
    'отвечай коротко': { intent: 'settings', reply: 'settings', detail: 'brief' },
    'не хочу отвечать': { reply: 'defer' },
    'вернемся к подбору': { reply: 'resume' },
    'вернемся к расчету': { intent: 'savings', reply: 'resume_savings' },
    'Есть 200 тысяч, хочу через пять лет купить машину. Что посоветуешь?': {
      intent: 'savings',
      reply: 'start_savings',
      amount: 200000,
      horizon_months: 60,
    },
    'а если 20 тысяч в месяц?': { intent: 'savings', reply: 'savings', monthly: 20000 },
    'хочу потратить 100к куда их вложить?': { amount: 100000 },
    'дай топ 2 фонда для меня': { count: 2 },
    '3 года': { horizon_months: 36 },
    растить: { goal: 'growth' },
    '5': {},
    '6': {},
    процентов: { reply: 'unit', unit: 'percent' },
    лет: { reply: 'unit', unit: 'years' },
    '100к руб': { amount: 100000, currency: 'RUB' },
    '5%': { risk_loss_percent: 5 },
    '150%': { risk_loss_percent: 150 },
    'могу отложить': { liquidity: 'flexible' },
  };
  context.generator.mockImplementation(async (prompt, options) => {
    const name = options.tools?.[0]?.function.name;
    if (name === 'compose_reply') return output({ text: '' });
    if (name === 'interpret_turn') {
      const message = JSON.parse(prompt.at(-1).content).message;
      const tags = changes[message];
      return output({
        reply: 'message',
        intent: tags ? 'selection' : ['привет', 'что это такое?'].includes(message) ? 'intro' : 'tools',
        ...tags,
      });
    }
    const { serializeCall } = await import('../../src/llm/panel-adapter');
    return [{ generated_text: [{ content: serializeCall('explain_fund_term', { topic: 'pif' }) }] }];
  });
}
test('Приветствие знакомит с помощником локально и оставляет историю вызывающему коду', async () => {
  const context = greeting();
  context.generator
    .mockResolvedValueOnce(output({ intent: 'intro', reply: 'message' }))
    .mockResolvedValueOnce(output({ text: 'Добрый день! Я Маячок.' }));
  const result = await answerQuestion(context);
  expect(context.generator.mock.calls.map(([, o]) => o.tools[0].function.name)).toEqual([
    'interpret_turn',
    'compose_reply',
  ]);
  expect(result.reply).toMatchObject({ role: 'assistant', content: expect.stringContaining('Маячок'), verified: true });
  expect(context.messages).toHaveLength(1);
});

test('Смена вкладки во время генерации прерывает ответ', async () => {
  const context = greeting();
  context.question = 'Я счастлив!';
  context.messages[0].content = context.question;
  context.generator.mockImplementationOnce(async () => {
    context.requireSite.mockRejectedValue(new Error('Вкладка изменилась'));
    return [];
  });
  await expect(answerQuestion(context)).rejects.toThrow('Вкладка изменилась');
  expect(context.messages).toHaveLength(1);
});

test('Слово «счастлив» не подменяет разговор объяснением СЧА', async () => {
  const context = greeting();
  const question = 'Я счастлив!';
  context.generator
    .mockResolvedValueOnce(output({ intent: 'chat', reply: 'message' }))
    .mockResolvedValueOnce(output({ text: 'Рад за вас!' }));
  const result = await answerQuestion({ ...context, question, messages: [{ role: 'user', content: question }] });
  expect(result.reply.content).toBe('Рад за вас!');
});

test('От знакомства до примера риска без подстановки согласия', async () => {
  const context = greeting();
  prepareModel(context);
  const messages: import('../../src/application/context').ChatMessage[] = [];
  async function ask(question: string) {
    messages.push({ role: 'user', content: question });
    const result = await answerQuestion({ ...context, messages, question });
    messages.push(result.reply);
    context.preferences = result.preferences;
    return result.reply;
  }
  expect((await ask('как работать с этим инструментом?')).content).toContain('Сравни первые два');
  expect((await ask('у меня есть 10 000 руб, куда вложить?')).asked).toContain('цель');
  expect((await ask('хочу получать выплаты')).asked).toContain('месяцев');
  const risk = await ask('через 5 лет');
  expect(risk.asked).toContain('снижение');
  const reply = await ask('не знаю');
  expect(reply.content).toMatch(/9\s500 ₽/u);
  expect(reply.asked).toBe(risk.asked);
  expect((await ask('пока не знаю')).content).toContain('Оставим вопрос о риске открытым');
  expect(context.preferences).toEqual({
    amount: 10000,
    currency: 'RUB',
    goal: 'income',
    income_mode: 'payouts',
    horizon: 'long',
    horizon_months: 60,
  });
  expect(context.generator).toHaveBeenCalledTimes(9);
});

test.each(['что такое фонд?', 'Что  такое фонд?'])(
  'Определение и активная ссылка ФинМаяка после приветствия — %s',
  async (question) => {
    const { generatePanelCall } = await import('../../src/llm/panel-adapter');
    const { unusedEngine } = await import('../llm/unused-engine');
    const choose = vi.fn(async () => ['explain_fund_term']);
    const { splitFundLinks } = await import('../../src/panel/trusted-links');
    const context = greeting();
    context.generator.mockImplementation((prompt, options) =>
      generatePanelCall(unusedEngine, prompt, options, {
        choose,
        request: async () => ({ kind: 'call', name: 'explain_fund_term', params: { topic: 'pif' } }),
      }),
    );
    const { reply } = await toolQuestion({
      ...context,
      question,
      messages: [
        ...context.messages,
        { role: 'assistant', content: 'Привет! Чем могу вам помочь с вопросами о фондах сегодня?' },
        { role: 'user', content: question },
      ],
    });
    expect(choose).toHaveBeenCalledOnce();
    const url = 'https://finmayak.com/learn/pif-i-bpif';
    expect(reply.content).toContain('Паевой инвестиционный фонд объединяет');
    expect(splitFundLinks(reply.content, reply.links)).toContainEqual({ text: url, href: url });
  },
);

async function dialogueWithModel(responses: unknown[]) {
  const { generatePanelCall } = await import('../../src/llm/panel-adapter');
  const { assistantRole } = await import('../../src/llm/assistant');
  const context = greeting();
  const messages: Parameters<typeof answerQuestion>[0]['messages'] = [];
  const prompts: string[] = [];
  const stages: string[] = [];
  const engine: import('../../src/llm/types').Engine = {
    chat: {
      completions: {
        create: async (input) => {
          expect(input.messages[0].role).toBe('system');
          expect(input.extra_body?.enable_thinking).toBe(false);
          expect(input.messages[0].content.startsWith(assistantRole)).toBe(true);
          prompts.push(input.messages.at(-1)!.content);
          const response = responses.shift();
          if (response === undefined) throw new Error('Лишняя генерация');
          return {
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content:
                    '<think>\n\n</think>\n\n' + (typeof response === 'string' ? response : JSON.stringify(response)),
                },
              },
            ],
          };
        },
      },
    },
  };
  context.generator.mockImplementation((prompt, options) =>
    generatePanelCall(engine, prompt, options, { choose: chooseToolNames, progress: (stage) => stages.push(stage) }),
  );
  async function ask(question: string) {
    messages.push({ role: 'user', content: question });
    const result = await toolQuestion({ ...context, messages, question });
    messages.push(result.reply);
    return result.reply;
  }
  return { ask, prompts, stages, context };
}

test('Модель видит историю, выбирает справочник при опечатке и уточняет смысл короткой поправки', async () => {
  const explain = { tools: ['explain_fund_term'] };
  const topic = { topic: 'pif' };
  const { ask, prompts, stages, context } = await dialogueWithModel([
    explain,
    topic,
    explain,
    topic,
    { tools: ['clarify'] },
    { action: 'ask', question: 'Вы имеете в виду сам фонд или долю в нём?' },
    { tools: ['clarify'] },
    topic,
    { tools: ['chat'] },
    'Пожалуйста!',
  ]);
  const first = await ask('что такое пиф');
  const second = await ask('что такое фонтд');
  expect(second.content).toContain('корзину');
  expect(second.content).not.toBe(first.content);
  expect((await ask('фонд')).content).toBe('Вы имеете в виду сам фонд или долю в нём?');
  const example = await ask('что это?');
  expect(example.content).toContain('общее имущество');
  expect(example.content).not.toBe(first.content);
  expect((await ask('спасибо')).content).toBe('Пожалуйста!');
  expect(prompts[0]).toContain('Объяснить понятие');
  expect(prompts[2]).toContain('что такое пиф');
  expect(prompts[2]).toContain('"explainedTopic":"pif"');
  expect(prompts[2]).toContain('Последнее сообщение: что такое фонтд');
  expect(prompts[6]).toContain('Вы имеете в виду');
  expect(prompts[6]).toContain('"explainedTopic":"pif"');
  expect(stages).toEqual(['topic', 'topic', 'topic', 'chat']);
  expect(context.setWork).toHaveBeenCalledWith('Беру объяснение из справочника ФинМаяка…');
  expect(context.setWork).not.toHaveBeenCalledWith('Получаю список фондов из каталога…');
});

test('Непроверенный ответ и повторное уточнение не приводят к зацикливанию', async () => {
  const question = 'Что именно вы хотите узнать?';
  const askAgain = { action: 'ask', question };
  const { ask } = await dialogueWithModel([
    { tools: ['chat'] },
    'Доход гарантирован',
    askAgain,
    { tools: ['clarify'] },
    askAgain,
    { tools: ['clarify'] },
    { action: 'ask', question: 'Хотите купить лучший фонд?' },
  ]);
  expect((await ask('а это?')).content).toBe(question);
  const next = await ask('не понял');
  expect(next.content).not.toBe(question);
  const last = await ask('и?');
  expect(last.content).not.toBe(next.content);
  expect(last.content).not.toContain('купить');
});

test('После двух объяснений одной темы Маячок выясняет, что осталось непонятно', async () => {
  const explain = { tools: ['explain_fund_term'] };
  const topic = { topic: 'unit' };
  const followup = 'Вам пояснить, что даёт пай или как меняется его стоимость?';
  const { ask } = await dialogueWithModel([
    explain,
    topic,
    explain,
    topic,
    explain,
    topic,
    { action: 'ask', question: followup },
  ]);
  expect((await ask('Что такое пай?')).explainedTopic).toBe('unit');
  expect((await ask('можно проще?')).content).toContain('пирог');
  const reply = await ask('всё равно непонятно');
  expect(reply.content).toBe(followup);
  expect(reply.explainedTopic).toBeUndefined();
});

import { readDialogue, emptyDialogue } from '../../src/dialogue/state';
import type { ChatMessage } from '../../src/application/context';
function session() {
  const context = greeting();
  prepareModel(context);
  const messages: ChatMessage[] = [];
  let memory = { dialogue: emptyDialogue(), preferences: {} };
  async function ask(question: string) {
    messages.push({ role: 'user', content: question });
    const result = await answerQuestion({ ...context, ...memory, messages, question });
    messages.push(result.reply);
    const { dialogue, preferences } = readDialogue(
      JSON.parse(JSON.stringify({ dialogue: { ...result.dialogue, preferences: result.preferences } })),
    );
    memory = { dialogue, preferences };
    return { ...memory, reply: result.reply };
  }
  return { ask, context, messages };
}

test('Весь диалог с исправлениями, перезапуском и ответом без единиц', async () => {
  const { ask, context, messages } = session();
  expect((await ask('привет')).reply.content).toContain('Маячок');
  expect((await ask('что это такое?')).reply.content).toContain('ФинМаяка');
  expect((await ask('что такое фонд?')).reply.content).toContain('Паевой инвестиционный фонд');
  expect((await ask('у меня есть 10к руб')).preferences).toMatchObject({ amount: 10000, currency: 'RUB' });
  expect((await ask('у меня есть 900 000 руб')).preferences).toMatchObject({ amount: 900000 });
  expect((await ask('хочу много денег')).dialogue.awaiting).toBe('horizon');
  expect((await ask('что купить?')).dialogue.awaiting).toBe('horizon');
  expect((await ask('хочу потратить 100к куда их вложить?')).preferences).toMatchObject({ amount: 100000 });
  expect((await ask('дай топ 2 фонда для меня')).dialogue.requestedCount).toBe(2);
  expect((await ask('3 года')).preferences).toMatchObject({ horizon_months: 36 });
  expect((await ask('растить')).dialogue.awaiting).toBe('risk');
  messages.at(-1)!.asked = 'Насколько может снизиться стоимость?';
  const units = await ask('5');
  expect(units.dialogue).toMatchObject({ awaiting: 'risk', requestedCount: 2, unitValue: 5 });
  expect(units.reply.content).toContain('проценты');
  expect(units.preferences).toEqual({
    amount: 100000,
    currency: 'RUB',
    horizon: 'long',
    horizon_months: 36,
    goal: 'growth',
  });
  const risk = await ask('процентов');
  expect(risk.preferences).toMatchObject({ risk: 'accept', risk_loss_percent: 5 });
  expect(risk.dialogue.awaiting).toBe('liquidity');
  expect(context.generator.mock.calls.filter(([, o]) => o.tools[0].function.name === 'interpret_turn')).toHaveLength(
    13,
  );
  expect(context.generator.mock.calls.filter(([, o]) => o.tools[0].function.name === 'compose_reply')).toHaveLength(4);
});

test('Срок до цели и короткая цель после перефразирования', async () => {
  const { ask, messages } = session();
  await ask('900 000 руб');
  expect((await ask('3 года')).dialogue.awaiting).toBe('goal');
  messages.at(-1)!.asked = 'Чего хотите добиться?';
  const result = await ask('растить');
  expect(result.preferences).toMatchObject({ goal: 'growth', amount: 900000, horizon_months: 36 });
  expect(result.dialogue.awaiting).toBe('risk');
});

test('Единицы срока уточняются без изменения суммы', async () => {
  const { ask } = session();
  await ask('100к руб');
  await ask('растить');
  expect((await ask('5')).dialogue.unitValue).toBe(5);
  expect((await ask('лет')).preferences).toMatchObject({ amount: 100000, horizon_months: 60 });
});

test('Продолжение подбора по решению модели не требует выдумывать изменения', async () => {
  const { ask, stages } = await dialogueWithModel([{ tools: ['selection'] }]);
  expect((await ask('А что мне могло бы подойти?')).asked).toContain('цель');
  expect(stages).toEqual([]);
});

test('Запрос двух примеров сохраняется до выбора группы', async () => {
  const { ask } = session();
  for (const q of ['100к руб', 'растить', '3 года', 'дай топ 2 фонда для меня', '5%']) await ask(q);
  const result = await ask('могу отложить');
  expect(result.dialogue).toMatchObject({ requestedCount: 2, awaiting: 'group' });
  expect(result.preferences).not.toHaveProperty('group');
  const { describeGuidance } = await import('../../src/domain/category-rules');
  const { makeFund } = await import('../fixtures/fund');
  const { GROUPS } = await import('../../src/domain/groups');
  const catalog = [3, 2, 1].map((id) => makeFund({ id, name: 'Фонд ' + id, group: GROUPS.mixed_moderate }));
  const guidance = describeGuidance(
    { ...result.preferences, group: 'mixed_moderate' },
    catalog,
    null,
    result.dialogue.requestedCount,
  );
  expect(guidance.funds.map((f) => f.id)).toEqual([1, 2]);
  expect(guidance.text).not.toContain('Фонд 3');
});

test('Невозможный процент и повреждённый ключ не меняют профиль', async () => {
  const { ask } = session();
  for (const q of ['100к руб', 'растить', '3 года']) await ask(q);
  const result = await ask('150%');
  expect(result.preferences).not.toHaveProperty('risk');
  expect(result.dialogue.awaiting).toBe('risk');
  const { dialogue } = readDialogue({
    dialogue: { ...result.dialogue, awaiting: '__proto__', requestedCount: -1, unitValue: Infinity },
  });
  expect(dialogue.awaiting).toBeNull();
  expect(dialogue.requestedCount).toBeUndefined();
  expect(dialogue.unitValue).toBeUndefined();
});

test('Единый план с реальным адаптером. Операцию называет модель, сумму рассчитывает приложение', async () => {
  const { generatePanelCall } = await import('../../src/llm/panel-adapter');
  const context = greeting();
  const question = 'Давайте пока обойдёмся половиной прежней суммы';
  const answers = [{ action: 'selection.message' }, { operation: 'half' }];
  const create = vi.fn(async (_request: import('../../src/llm/types').CompletionRequest) => ({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answers.shift()) } }],
  }));
  context.generator.mockImplementation((prompt, options) =>
    generatePanelCall({ chat: { completions: { create } } }, prompt, options, { choose: chooseToolNames }),
  );
  const preferences = { amount: 900000, currency: 'RUB', goal: 'growth' };
  const result = await answerQuestion({
    ...context,
    preferences,
    question,
    messages: [{ role: 'user', content: question }],
  });
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[0][0].response_format?.schema).toContain('action');
  expect(create.mock.calls[1][0].response_format?.schema).toContain('operation');
  expect(result.preferences.amount).toBe(450000);
  expect(preferences.amount).toBe(900000);
  expect(result.reply.content).toContain('Через сколько месяцев или лет');
  expect(result.reply.content).toMatch(/450\s000/);
  expect(result.dialogue.awaiting).toBe('horizon');
});

test.each([
  null,
  { intent: 'selection', changes: [{ tag: 'growth', quote: 'несуществующая цитата' }] },
  { intent: 'tools', changes: [{ tag: 'amount', quote: '5 лет' }] },
])('Отклоняет неподтверждённое решение до инструментов %j', async (raw) => {
  const context = greeting();
  const question = '5 лет';
  context.generator
    .mockResolvedValueOnce(output(raw))
    .mockResolvedValueOnce(output({ text: 'Купите фонд за 500 рублей' }));
  const preferences = { amount: 100000 };
  const dialogue = { ...emptyDialogue(), intent: 'selection' as const, awaiting: 'goal' as const, requestedCount: 2 };
  const result = await answerQuestion({
    ...context,
    question,
    dialogue,
    preferences,
    messages: [{ role: 'user', content: question }],
  });
  expect(result.dialogue).toEqual(dialogue);
  expect(result.preferences).toEqual(preferences);
  expect(result.reply.content).not.toContain('Купите');
  expect(context.generator.mock.calls.map(([, o]) => o.tools[0].function.name)).toEqual([
    'interpret_turn',
    'compose_reply',
  ]);
});

test('Несколько изменений без словаря формулировок и защита проверенного вопроса', async () => {
  const c = greeting();
  const question = 'Хочется приумножить накопленное, но деньги должны быть под рукой';
  c.generator
    .mockResolvedValueOnce(
      output({
        intent: 'selection',
        reply: 'message',
        goal: 'growth',
        liquidity: 'anytime',
      }),
    )
    .mockResolvedValueOnce(output({ quote: 'деньги должны быть под рукой' }))
    .mockResolvedValueOnce(output({ text: 'Какую прибыль гарантировать?' }));
  const result = await answerQuestion({ ...c, question, messages: [{ role: 'user', content: question }] });
  expect(result.preferences).toEqual({ goal: 'growth', liquidity: 'anytime' });
  expect(result.dialogue.awaiting).toBe('amount');
  expect(result.reply.content).toContain('сумму');
});

test('Отказ в подмене результата инструмента и появлении новой ссылки', async () => {
  const c = greeting();
  const question = 'что такое фонд?';
  const { serializeCall } = await import('../../src/llm/panel-adapter');
  c.generator
    .mockResolvedValueOnce(output({ intent: 'tools', reply: 'message' }))
    .mockResolvedValueOnce([{ generated_text: [{ content: serializeCall('explain_fund_term', { topic: 'pif' }) }] }])
    .mockResolvedValueOnce(output({ text: 'Купите фонд, 25% гарантировано https://example.com' }));
  const result = await answerQuestion({ ...c, question, messages: [{ role: 'user', content: question }] });
  expect(result.reply.content).toContain('Паевой инвестиционный фонд');
  expect(result.reply.content).not.toContain('example.com');
  expect(result.reply.content).not.toContain('25%');
  expect(c.generator.mock.calls.at(-1)?.[0].at(-1).content).toContain('Паевой инвестиционный фонд');
});

test('Исправление суммы не принимает случайное изменение цели на выплаты', async () => {
  const c = greeting();
  const question = 'Могу потратить 70к';
  c.generator
    .mockResolvedValueOnce(
      output({
        intent: 'selection',
        reply: 'message',
        amount: 70000,
        goal: 'income',
      }),
    )
    .mockResolvedValueOnce(output({ text: '' }));
  const result = await answerQuestion({
    ...c,
    preferences: { goal: 'growth', amount: 900000 },
    question,
    messages: [{ role: 'user', content: question }],
  });
  expect(result.preferences).toEqual({ goal: 'growth', amount: 70000 });
});

test('Количество примеров не меняет профиль', async () => {
  const c = greeting();
  const question = 'Дай топ 2 фонда';
  c.generator
    .mockResolvedValueOnce(
      output({
        intent: 'selection',
        reply: 'message',
        count: 2,
      }),
    )
    .mockResolvedValueOnce(output({ text: '' }));
  const result = await answerQuestion({ ...c, question, messages: [{ role: 'user', content: question }] });
  expect(result.dialogue.requestedCount).toBe(2);
  expect(result.preferences).toEqual({});
});

test('Запрос совета не подтверждает цель роста', async () => {
  const c = greeting();
  const question = 'Что купить?';
  c.generator
    .mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', goal: 'growth' }))
    .mockResolvedValueOnce(output({ text: '' }));
  const result = await answerQuestion({ ...c, question, messages: [{ role: 'user', content: question }] });
  expect(result.dialogue.awaiting).toBe('goal');
  expect(result.preferences).toEqual({});
});

test('После анкеты показываем выбор один раз и сохраняем число примеров', async () => {
  const { ask } = session();
  for (const q of ['100к руб', 'растить', '3 года', '5%']) await ask(q);
  const conflict = await ask('через 2 года устроит');
  expect(conflict.preferences).toMatchObject({ horizon_months: 36 });
  expect(conflict.reply.content).toContain('24 мес.');
  expect((await ask('срок до 24 мес.')).preferences).toMatchObject({ horizon_months: 24 });
  const menu = await ask('могу отложить');
  expect(menu.dialogue.awaiting).toBe('group');
  expect(menu.reply.content).toContain('6. Смешанные');
  expect(menu.reply.content.length).toBeLessThan(600);
  for (const q of [
    'Предложи пару фондов',
    'так это справка! а мне нужны конкретные фонды',
    'зациклился',
    'покажи топ 3 фонда',
  ]) {
    const result = await ask(q);
    expect(result.dialogue).toMatchObject({ awaiting: 'group', requestedCount: q.includes('3') ? 3 : 2 });
    expect(result.reply.content.length).toBeLessThan(220);
  }

  const site = await import('../../src/browser/site-operation');
  const { makeFund } = await import('../fixtures/fund');
  const { GROUPS } = await import('../../src/domain/groups');
  const read = vi
    .spyOn(site, 'readSite')
    .mockResolvedValueOnce(
      [4, 3, 2, 1].map((id) => makeFund({ id, name: 'Фонд ' + id, group: GROUPS.mixed_moderate })),
    );
  try {
    const result = await ask('6');
    expect(result.preferences).toMatchObject({ group: 'mixed_moderate' });
    expect(result.reply.funds?.map((f) => f.id)).toEqual([1, 2, 3]);
    expect(result.reply.content).toContain('Фонд 1');
    expect(result.reply.links).toContain(result.reply.funds?.[0].url);
  } finally {
    read.mockRestore();
  }
});

test.each([
  ['100 тыщ', 100000, undefined],
  ['100 тр', 100000, 'RUB'],
  ['1 мульон', 1000000, undefined],
  ['1,5 млн', 1500000, undefined],
  ['100 к', 100000, undefined],
] as const)('Разговорная сумма %s', async (question, amount, currency) => {
  const c = greeting();
  c.generator
    .mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', amount: 1, currency: 'RUB' }))
    .mockResolvedValueOnce(output({ text: '' }));
  const result = await answerQuestion({
    ...c,
    question,
    messages: [{ role: 'user', content: question }],
    preferences: { goal: 'preserve', horizon_months: 36, horizon: 'long' },
    dialogue: { ...emptyDialogue(), awaiting: 'amount' },
  });
  expect(result.preferences.amount).toBe(amount);
  expect(result.preferences.currency).toBe(currency);
  expect(result.dialogue.awaiting).toBe(currency ? 'risk' : 'currency');
});

test('Сумма с пробелом сохраняется вместе с целью и сроком', async () => {
  const question = 'Подскажи какой выбрать, если у меня есть 100 к которые мне надо сохранить на 3 года';
  const c = greeting();
  c.generator
    .mockResolvedValueOnce(
      output({ intent: 'selection', reply: 'message', goal: 'preserve', goal_quote: 'сохранить', horizon_months: 36 }),
    )
    .mockResolvedValueOnce(output({ text: '' }));
  const result = await answerQuestion({ ...c, question, messages: [{ role: 'user', content: question }] });
  expect(result.preferences).toMatchObject({ amount: 100000, goal: 'preserve', horizon_months: 36 });
  expect(result.dialogue.awaiting).toBe('currency');
  const { numericEvidence } = await import('../../src/dialogue/preferences');
  expect(numericEvidence('100 к концу года', 'money').size).toBe(0);
});

test.each(['да', 'нет', '200 тр'])(
  'Модель извлекает незнакомые выражения, подтверждение после восстановления — %s',
  async (response) => {
    const c = greeting();
    const question = 'Полтора мульта хочу сберечь года на три';
    c.generator.mockResolvedValueOnce(
      output({
        intent: 'selection',
        reply: 'message',
        goal: 'preserve',
        goal_quote: 'сберечь',
        amount: 1500000,
        horizon_months: 36,
      }),
    );
    const first = await answerQuestion({ ...c, question, messages: [{ role: 'user', content: question }] });
    expect(c.generator.mock.calls[0][0].at(-1).content).not.toContain('availableFields');
    expect(first.preferences).toEqual({ goal: 'preserve' });
    expect(first.reply.content).toMatch(/1\s500\s000/);
    expect(first.reply.content).toContain('36 мес.');
    const { dialogue, preferences } = readDialogue(
      JSON.parse(JSON.stringify({ dialogue: { ...first.dialogue, preferences: first.preferences } })),
    );
    expect(dialogue.proposal).toEqual({ amount: 1500000, horizon_months: 36 });
    c.generator.mockResolvedValueOnce(
      output({ intent: 'selection', reply: response === 'да' ? 'accept' : response === 'нет' ? 'decline' : 'message' }),
    );
    const second = await answerQuestion({
      ...c,
      dialogue,
      preferences,
      question: response,
      messages: [first.reply, { role: 'user', content: response }],
    });
    if (response === '200 тр') expect(second.dialogue.proposal).toEqual({ horizon_months: 36 });
    else expect(second.dialogue.proposal).toBeUndefined();
    if (response === 'да') {
      expect(second.preferences).toMatchObject({ amount: 1500000, horizon_months: 36, goal: 'preserve' });
      expect(second.dialogue.awaiting).toBe('currency');
    } else if (response === 'нет') expect(second.preferences).toEqual({ goal: 'preserve' });
    else expect(second.preferences).toMatchObject({ amount: 200000, currency: 'RUB' });
  },
);

test('Срок из примера не попадает в профиль, исправление срока сохраняет неподтверждённую сумму', async () => {
  const { ask, context } = session();
  await ask('растить');
  context.generator.mockResolvedValueOnce(
    output({ intent: 'selection', reply: 'message', amount: 100000, horizon_months: 24 }),
  );
  const first = await ask('у меня есть сотка тыщ руб');
  expect(first.dialogue.proposal).toEqual({ amount: 100000 });
  expect(first.reply.content).not.toContain('24');
  expect(first.preferences).toMatchObject({ currency: 'RUB' });
  context.generator.mockResolvedValueOnce(
    output({ intent: 'selection', reply: 'message', amount: 500000, horizon_months: 60 }),
  );
  const second = await ask('срок 5 лет');
  expect(second.dialogue.proposal).toEqual({ amount: 100000 });
  expect(second.preferences).toMatchObject({ horizon_months: 60 });
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'accept', confirm_field: 'amount' }));
  const third = await ask('сумма такая');
  expect(third.preferences).toMatchObject({ amount: 100000, currency: 'RUB', horizon_months: 60 });
  expect(third.dialogue.proposal).toBeUndefined();
  expect(third.dialogue.awaiting).toBe('risk');
});

test('Одна реплика подтверждает сумму и задаёт срок, источник переживает перезапуск', async () => {
  const { ask, context } = session();
  await ask('растить');
  context.generator.mockResolvedValueOnce(
    output({ intent: 'selection', reply: 'message', amount: 100000, horizon_months: 24 }),
  );
  await ask('у меня есть сотка тыщ руб');
  context.generator.mockResolvedValueOnce(
    output({ intent: 'selection', reply: 'message', confirm_field: 'amount', horizon_months: 60, amount: 42 }),
  );
  const changed = await ask('сумма верная, срок 5 лет');
  expect(changed.preferences).toMatchObject({ goal: 'growth', amount: 100000, horizon_months: 60, currency: 'RUB' });
  expect(changed.dialogue.sources).toMatchObject({
    amount: 'у меня есть сотка тыщ руб',
    horizon_months: 'сумма верная, срок 5 лет',
  });
  expect(changed.dialogue.awaiting).toBe('risk');
});

test('Короткие ответы на вопросы не переносят выдуманные условия из вывода модели', async () => {
  const { ask, context } = session();
  await ask('растить');
  await ask('хочу потратить 100к куда их вложить?');
  await ask('3 года');
  context.generator.mockResolvedValueOnce(
    output({ intent: 'selection', reply: 'message', amount: 1, risk: 'no', currency: 'RUB', liquidity: 'anytime' }),
  );
  const currency = await ask('рубли');
  expect(currency.dialogue.awaiting).toBe('risk');
  expect(currency.reply.content).not.toContain('Не удалось');
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', confirm_field: 'amount' }));
  const risk = await ask('5%');
  expect(risk.dialogue.awaiting).toBe('liquidity');
  expect(risk.preferences).toMatchObject({ amount: 100000, currency: 'RUB', risk_loss_percent: 5 });
});

test('После двух одинаковых предположений запрашивается прямой ввод без потери профиля', async () => {
  const { ask, context } = session();
  await ask('растить');
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', amount: 100000 }));
  await ask('сотка тысяч');
  const repeat = await ask('что купить?');
  expect(repeat.dialogue.retryConfirmation).toBe(true);
  const retry = await ask('что купить?');
  expect(retry.dialogue.proposal).toBeUndefined();
  expect(retry.dialogue.awaiting).toBe('amount');
  expect(retry.reply.content).toContain('цифрами');
  expect((await ask('100к руб')).preferences).toMatchObject({ amount: 100000, currency: 'RUB', goal: 'growth' });
});

test('Явное ограничение по риску сохраняется даже при пропуске поля моделью', async () => {
  const { ask, context } = session();
  for (const q of ['растить', '100к руб', '3 года']) await ask(q);
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', count: 1 }));
  const answer = await ask('готов потерпеть снижение до 5%');
  expect(answer.dialogue.awaiting).toBe('liquidity');
  expect(answer.dialogue.requestedCount).toBeUndefined();
  expect(answer.preferences).toMatchObject({ risk_loss_percent: 5 });
});

test('После отступления короткое согласие требует нового вопроса о сумме', async () => {
  const { ask, context } = session();
  await ask('растить');
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', amount: 100000 }));
  await ask('сотка тысяч');
  context.generator.mockResolvedValueOnce(output({ intent: 'summary', reply: 'message' }));
  expect((await ask('напомни условия')).dialogue.suspended).toBe(true);
  context.generator.mockResolvedValueOnce(output({ intent: 'confirm', reply: 'accept' }));
  const resumed = await ask('да');
  expect(resumed.preferences).not.toHaveProperty('amount');
  expect(resumed.dialogue.proposal).toEqual({ amount: 100000 });
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'accept' }));
  expect((await ask('да')).preferences).toMatchObject({ amount: 100000 });
});

test('Контекст ответа определяет поле, множитель вычисляет движок', async () => {
  const { ask, context } = session();
  await ask('растить');
  const reply = (fields: Record<string, unknown>) =>
    context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', ...fields }));
  reply({ reply: 'quantity', value: 2, scale: 100000, unit: 'money', amount: 100000 });
  const proposed = await ask('есть пару соток тыщ рублей');
  expect(proposed.dialogue.proposal).toEqual({ amount: 200000 });
  reply({ reply: 'accept', horizon_months: 12 });
  expect((await ask('ага')).dialogue.awaiting).toBe('horizon');
  reply({ reply: 'open_horizon', horizon_months: 24 });
  expect((await ask('тратить не планирую')).preferences).not.toHaveProperty('horizon_months');
  reply({ reply: 'quantity', unit: 'years', value: 5 });
  expect((await ask('через лет 5')).dialogue.awaiting).toBe('risk');
  reply({ reply: 'quantity', unit: 'percent', value: 5, amount: 5 });
  expect((await ask('небольшое, процентов 5')).preferences).toMatchObject({
    amount: 200000,
    horizon_months: 60,
    risk_loss_percent: 5,
  });
});

test.each([
  ['10 тр', { amount: 10000 }, { risk_loss_amount: 10000, risk_loss_currency: 'RUB' }],
  ['небольшое, процентов 5', { risk_loss_percent: 5 }, { risk_loss_percent: 5 }],
])('Короткий ответ о риске %s сохраняет бюджет', async (question, change, expected) => {
  const { ask, context } = session();
  for (const q of ['растить', '100к руб', '3 года']) await ask(q);
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', ...change }));
  const result = await ask(question);
  expect(result.preferences).toMatchObject({ amount: 100000, ...expected });
  expect(result.dialogue.awaiting).toBe('liquidity');
});

test('Запрос сравнения прерывает анкету, значение ожидает единицы после перезапуска', async () => {
  const { ask, context } = session();
  for (const q of ['растить', '100к руб', '3 года']) await ask(q);
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'compare_examples', count: 2 }));
  const comparison = await ask('хорошо а можешь мне топ 2 фонда сравнить?');
  expect(comparison.dialogue.compareCount).toBe(2);
  expect(comparison.reply.content).not.toContain('снижение');
  expect((await ask('5')).dialogue.unitValue).toBe(5);
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'unit', unit: 'percent', value: 99 }));
  expect((await ask('проценты')).preferences).toMatchObject({ amount: 100000, risk_loss_percent: 5 });
});

test('Повторная неудача оставляет вопрос открытым и позволяет вернуться к подбору', async () => {
  const { ask } = session();
  for (const q of ['растить', '100к руб', '3 года', '150%']) await ask(q);
  const pause = await ask('150%');
  expect(pause.reply.content).toContain('сравни два фонда');
  expect(pause.preferences).not.toHaveProperty('risk_loss_percent');
  expect((await ask('5%')).dialogue.awaiting).toBe('liquidity');
});

test('План покупки хранится отдельно от условий подбора и переживает смену задачи', async () => {
  const { ask, context } = session();
  await ask('растить');
  await ask('100к руб');
  const first = await ask('Есть 200 тысяч, хочу через пять лет купить машину. Что посоветуешь?');
  expect(first.dialogue.work?.savings).toEqual({ initial: 200000, months: 60 });
  context.generator.mockResolvedValueOnce(
    output({ intent: 'savings', reply: 'savings', target: 1500000, monthly: 15000 }),
  );
  const plan = await ask('Миллиона полтора. Могу откладывать по 15 тысяч.');
  expect(plan.dialogue.work?.savings).toEqual({ initial: 200000, months: 60, target: 1500000, monthly: 15000 });
  expect(plan.reply.content.replaceAll(' ', ' ')).toContain('не хватает 400 000 ₽');
  expect(plan.preferences).toMatchObject({ amount: 100000, goal: 'growth' });
  expect((await ask('а если 20 тысяч в месяц?')).dialogue.work?.savings?.monthly).toBe(20000);
  expect((await ask('вернемся к подбору')).dialogue.awaiting).toBe('horizon');
  expect((await ask('вернемся к расчету')).reply.content.replaceAll(' ', ' ')).toContain('не хватает 100 000 ₽');
});
test('Отказ не подменяет условие, настройки сохраняются локально', async () => {
  const { ask } = session();
  await ask('отвечай коротко');
  await ask('растить');
  const pause = await ask('не хочу отвечать');
  expect(pause.dialogue.work?.deferred).toBe('declined');
  expect(pause.preferences).not.toHaveProperty('amount');
  const resume = await ask('вернемся к подбору');
  expect(resume.dialogue.settings?.detail).toBe('brief');
  expect(resume.dialogue.awaiting).toBe('amount');
});

test('Запрос меняет приоритет следующего вопроса без добавления выдуманного значения', async () => {
  const { ask, context } = session();
  await ask('растить');
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'ask_liquidity' }));
  const result = await ask('Начнем с того, когда я смогу забрать деньги');
  expect(result.dialogue.awaiting).toBe('liquidity');
  expect(result.preferences).toEqual({ goal: 'growth' });
  const changed = await ask('могу отложить');
  expect(changed.preferences).toMatchObject({ goal: 'growth', liquidity: 'flexible' });
  expect(changed.dialogue.awaiting).toBe('amount');
});

test('Исправление результата при ошибке маршрута не запускает вторую анкету', async () => {
  const { ask, context } = session();
  await ask('растить');
  context.generator
    .mockResolvedValueOnce(output({ intent: 'tools', reply: 'compare' }))
    .mockResolvedValueOnce([{ intent: 'selection', generated_text: [{ content: '' }] }]);
  const result = await ask('Какой из двух мне интереснее?');
  expect(result.reply.content).toContain('Какие фонды сравнить');
  expect(result.preferences).toEqual({ goal: 'growth' });
  expect(result.dialogue.awaiting).toBe('amount');
});

test('Незнакомая формулировка риска требует подтверждения и не заменяет бюджет', async () => {
  const { ask, context } = session();
  for (const q of ['растить', '100к руб', '3 года']) await ask(q);
  context.generator.mockResolvedValueOnce(
    output({ intent: 'selection', reply: 'quantity', value: 5, unit: 'percent' }),
  );
  const first = await ask('одну двадцатую');
  expect(first.dialogue.proposal).toEqual({ risk_loss_percent: 5 });
  expect(first.preferences).not.toHaveProperty('risk_loss_percent');
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'accept' }));
  const result = await ask('именно так');
  expect(result.preferences).toMatchObject({ amount: 100000, risk_loss_percent: 5 });
  expect(result.dialogue.sources?.risk_loss_percent).toBe('одну двадцатую');
});
test('Процент исправляет предположение без подтверждения старого числа', async () => {
  const { ask, context } = session();
  for (const q of ['растить', '100к руб', '3 года']) await ask(q);
  context.generator.mockResolvedValueOnce(
    output({ intent: 'selection', reply: 'quantity', value: 10, unit: 'percent' }),
  );
  await ask('одну десятую');
  const fixed = await ask('5%');
  expect(fixed.dialogue.proposal).toBeUndefined();
  expect(fixed.preferences).toMatchObject({ risk_loss_percent: 5 });
});
test('Отложенный вопрос не возвращается сразу после изменения другого поля', async () => {
  const { ask } = session();
  await ask('растить');
  await ask('не хочу отвечать');
  const result = await ask('3 года');
  expect(result.dialogue.awaiting).not.toBe('amount');
  expect(result.preferences).not.toHaveProperty('amount');
  expect(result.dialogue.work?.deferredField).toBe('amount');
  expect((await ask('вернемся к подбору')).dialogue.awaiting).toBe('amount');
});

test.each([
  [48, 'первое', 48],
  [3, 'второе', 36],
  [3, 'второй вариант', 36],
  [3, 'вариант 2', 36],
] as const)('Выбор единицы %i %s', async (value, choice, months) => {
  const base = greeting();
  const dialogue = {
    version: 1 as const,
    list: [],
    focus: null,
    last: null,
    excluded: [],
    pending: 'На какой срок?',
    awaiting: 'horizon' as const,
    intent: 'selection' as const,
  };
  const preferences = { goal: 'preserve' as const, amount: 100000 };
  base.generator.mockResolvedValue(output({ intent: 'selection', reply: 'message' }));
  const ask = (question: string, state: import('../../src/dialogue/state').Dialogue) =>
    answerQuestion({
      ...base,
      question,
      messages: [{ role: 'user', content: question }],
      preferences,
      dialogue: state,
    });
  const units = await ask(String(value), dialogue);
  expect(units.reply.content).toContain('месяцев или лет');
  base.generator.mockClear();
  const retry = await ask('третий вариант', units.dialogue);
  expect(retry.dialogue.unitValue).toBe(value);
  base.generator.mockResolvedValueOnce(
    output({ intent: 'selection', reply: 'unit', unit: months === value ? 'months' : 'years' }),
  );
  const result = await ask(choice, retry.dialogue);
  expect(result.preferences).toMatchObject({ ...preferences, horizon_months: months });
  expect(result.dialogue.unitValue).toBeUndefined();
  expect(base.generator.mock.calls[0][1].tools[0].function.name).toBe('interpret_turn');
});

test.each([
  ['первое', 'risk_loss_percent'],
  ['второе', 'risk_loss_amount'],
])('Единицы риска — %s', async (question, field) => {
  const base = greeting();
  base.generator.mockResolvedValue(
    output({ intent: 'selection', reply: 'unit', unit: field === 'risk_loss_amount' ? 'money' : 'percent' }),
  );
  const result = await answerQuestion({
    ...base,
    question,
    messages: [{ role: 'user', content: question }],
    preferences: { goal: 'preserve', amount: 100000, horizon_months: 36, currency: 'RUB' },
    dialogue: {
      version: 1,
      list: [],
      focus: null,
      last: null,
      excluded: [],
      pending: '5 — это проценты или сумма в деньгах?',
      awaiting: 'risk',
      intent: 'selection',
      unitValue: 5,
    },
  });
  expect(result.preferences).toMatchObject({ amount: 100000, [field]: 5 });
  expect(base.generator.mock.calls[0][1].tools[0].function.name).toBe('interpret_turn');
});

test('Взнос не меняет подбор даже при ошибочном переключении задачи моделью', async () => {
  const { ask, context } = session();
  await ask('100к руб');
  context.generator.mockResolvedValueOnce(output({ intent: 'savings', reply: 'savings', target: 500000 }));
  const plan = await ask('Накопить полмиллиона');
  expect(plan.dialogue.work?.savings).toEqual({ target: 500000 });
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', amount: 20000 }));
  const correction = await ask('А если каждый месяц по 20 тысяч?');
  expect(correction.reply.content).toContain('или');
  expect(correction.preferences).toMatchObject({ amount: 100000 });
  expect(correction.dialogue.work?.savings).toEqual(plan.dialogue.work?.savings);
});

test('Согласие определяет модель, уточнение не подтверждает сумму', async () => {
  const { ask, context } = session();
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'message', amount: 100000 }));
  await ask('сотка тысяч');
  context.generator.mockResolvedValueOnce(output({ intent: 'clarify', reply: 'message' }));
  const pending = await ask('да');
  expect(pending.preferences).not.toHaveProperty('amount');
  expect(pending.dialogue.proposal?.amount).toBe(100000);
  context.generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'accept' }));
  expect((await ask('в самую точку')).preferences).toMatchObject({ amount: 100000 });
});
