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
  const changes: Record<string, string[][]> = {
    'у меня есть 10 000 руб, куда вложить?': [
      ['amount', '10 000 руб'],
      ['RUB', 'руб'],
    ],
    'хочу получать выплаты': [['payouts', 'выплаты']],
    'через 5 лет': [['months', '5 лет']],
    'у меня есть 10к руб': [
      ['amount', '10к'],
      ['RUB', 'руб'],
    ],
    'у меня есть 900 000 руб': [
      ['amount', '900 000'],
      ['RUB', 'руб'],
    ],
    '900 000 руб': [
      ['amount', '900 000 руб'],
      ['RUB', 'руб'],
    ],
    'хочу много денег': [['growth', 'много денег']],
    'что купить?': [],
    'хочу потратить 100к куда их вложить?': [['amount', '100к']],
    'дай топ 2 фонда для меня': [['count', '2']],
    '3 года': [['months', '3 года']],
    растить: [['growth', 'растить']],
    '5': [],
    процентов: [],
    лет: [],
    '100к руб': [
      ['amount', '100к'],
      ['RUB', 'руб'],
    ],
    '5%': [['loss_percent', '5%']],
    '150%': [['loss_percent', '150%']],
    'могу отложить': [['flexible', 'могу отложить']],
  };
  context.generator.mockImplementation(async (prompt, options) => {
    const name = options.tools?.[0]?.function.name;
    if (name === 'compose_reply') return output({ text: '' });
    if (name === 'interpret_turn') {
      const message = JSON.parse(prompt.at(-1).content).message;
      const tags = changes[message];
      return output({
        intent: tags ? 'selection' : ['привет', 'что это такое?'].includes(message) ? 'intro' : 'tools',
        changes: (tags ?? []).map(([tag, quote]) => ({ tag, quote })),
      });
    }
    const { serializeCall } = await import('../../src/llm/panel-adapter');
    return [{ generated_text: [{ content: serializeCall('explain_fund_term', { topic: 'pif' }) }] }];
  });
}
test('Приветствие знакомит с помощником локально и оставляет историю вызывающему коду', async () => {
  const context = greeting();
  context.generator
    .mockResolvedValueOnce(output({ intent: 'intro', changes: [] }))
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
    .mockResolvedValueOnce(output({ intent: 'chat', changes: [] }))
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
  expect(context.generator).toHaveBeenCalledTimes(12);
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
      generatePanelCall(unusedEngine, prompt, options, { choose }),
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
    generatePanelCall(engine, prompt, options, { progress: (stage) => stages.push(stage) }),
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
  expect(prompts[1]).toContain('что такое пиф');
  expect(prompts[1]).toContain('"explainedTopic":"pif"');
  expect(prompts[1]).toContain('Последнее сообщение: что такое фонтд');
  expect(prompts[5]).toContain('Вы имеете в виду');
  expect(prompts[5]).toContain('"explainedTopic":"pif"');
  expect(stages).toEqual(['topic', 'topic', 'chat']);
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
  expect(context.generator.mock.calls.filter(([, o]) => o.tools[0].function.name === 'compose_reply')).toHaveLength(13);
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

test('Два этапа с реальным адаптером. Операцию называет модель, сумму рассчитывает приложение', async () => {
  const { generatePanelCall } = await import('../../src/llm/panel-adapter');
  const context = greeting();
  const question = 'Давайте пока обойдёмся половиной прежней суммы';
  const answers = [
    { intent: 'selection', changes: [{ tag: 'half', quote: 'половиной' }] },
    { text: 'На какой срок вы хотите вложить деньги?' },
  ];
  const create = vi.fn(async (_request: import('../../src/llm/types').CompletionRequest) => ({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answers.shift()) } }],
  }));
  context.generator.mockImplementation((prompt, options) =>
    generatePanelCall({ chat: { completions: { create } } }, prompt, options),
  );
  const preferences = { amount: 900000, currency: 'RUB', goal: 'growth' };
  const result = await answerQuestion({
    ...context,
    preferences,
    question,
    messages: [{ role: 'user', content: question }],
  });
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[0][0].response_format?.schema).toContain('changes');
  expect(create.mock.calls[1][0].response_format?.schema).toContain('text');
  expect(result.preferences.amount).toBe(450000);
  expect(preferences.amount).toBe(900000);
  expect(result.reply.content).toContain('На какой срок вы хотите вложить деньги?');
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
        changes: [
          { tag: 'growth', quote: 'приумножить накопленное' },
          { tag: 'anytime', quote: 'под рукой' },
        ],
      }),
    )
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
    .mockResolvedValueOnce(output({ intent: 'tools', changes: [] }))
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
        changes: [
          { tag: 'amount', quote: '70к' },
          { tag: 'payouts', quote: 'потратить' },
        ],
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

test('Две цитаты об одном количестве образуют одно условие', async () => {
  const c = greeting();
  const question = 'Дай топ 2 фонда';
  c.generator
    .mockResolvedValueOnce(
      output({
        intent: 'selection',
        changes: [
          { tag: 'count', quote: '2' },
          { tag: 'count', quote: 'топ' },
        ],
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
    .mockResolvedValueOnce(output({ intent: 'selection', changes: [{ tag: 'growth', quote: 'что купить' }] }))
    .mockResolvedValueOnce(output({ text: '' }));
  const result = await answerQuestion({ ...c, question, messages: [{ role: 'user', content: question }] });
  expect(result.dialogue.awaiting).toBe('goal');
  expect(result.preferences).toEqual({});
});
