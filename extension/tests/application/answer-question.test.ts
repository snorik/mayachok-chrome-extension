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

test('Приветствие проходит через общий выбор действия и сохраняет историю до подтверждения ответа', async () => {
  const context = greeting();
  const result = await answerQuestion(context);
  expect(context.generator).toHaveBeenCalledWith(
    expect.any(Array),
    expect.objectContaining({ tools: expect.arrayContaining([expect.any(Object)]) }),
  );
  expect(result.reply).toMatchObject({ role: 'assistant', content: 'Здравствуйте!', verified: true });
  expect(context.messages).toHaveLength(1);
});

test('Смена вкладки во время генерации прерывает ответ', async () => {
  const context = greeting();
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
  context.generator.mockResolvedValue([{ conversational: true, generated_text: [{ content: 'Рад за вас!' }] }]);
  const result = await answerQuestion({ ...context, question, messages: [{ role: 'user', content: question }] });
  expect(result.reply.content).toBe('Рад за вас!');
});

test('От знакомства до примера риска без подстановки согласия', async () => {
  const { serializeCall } = await import('../../src/llm/panel-adapter');
  const context = greeting();
  const messages: import('../../src/application/context').ChatMessage[] = [];
  async function ask(question: string, patch?: Record<string, string | number>) {
    if (patch)
      context.generator.mockResolvedValueOnce([
        { generated_text: [{ content: serializeCall('update_preferences', patch) }] },
      ]);
    messages.push({ role: 'user', content: question });
    const result = await answerQuestion({ ...context, messages, question });
    messages.push(result.reply);
    context.preferences = result.preferences;
    return result.reply;
  }
  expect((await ask('как работать с этим инструментом?')).content).toContain('Сравни первые два');
  expect((await ask('у меня есть 10 000 руб, куда вложить?')).asked).toContain('цель');
  expect((await ask('хочу получать выплаты', { goal: 'income', income_mode: 'payouts' })).asked).toContain('месяцев');
  const risk = await ask('через 5 лет', { horizon_months: 60 });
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
  expect(context.generator).toHaveBeenCalledTimes(2);
});

test.each(['что такое фонд?', 'Что  такое фонд?'])(
  'Определение и активная ссылка ФинМаяка после приветствия — %s',
  async (question) => {
    const { generatePanelCall } = await import('../../src/llm/panel-adapter');
    const { unusedEngine } = await import('../llm/unused-engine');
    const { splitFundLinks } = await import('../../src/panel/trusted-links');
    const context = greeting();
    context.generator.mockImplementation((prompt, options) => generatePanelCall(unusedEngine, prompt, options));
    const { reply } = await answerQuestion({
      ...context,
      question,
      messages: [
        ...context.messages,
        { role: 'assistant', content: 'Привет! Чем могу вам помочь с вопросами о фондах сегодня?' },
        { role: 'user', content: question },
      ],
    });
    const url = 'https://finmayak.com/learn/pif-i-bpif';
    expect(reply.content).toContain('Паевой инвестиционный фонд объединяет');
    expect(splitFundLinks(reply.content, reply.links)).toContainEqual({ text: url, href: url });
  },
);
