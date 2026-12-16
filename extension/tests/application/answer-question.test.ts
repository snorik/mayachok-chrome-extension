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

test('Приветствие не передаёт модели инструменты и сохраняет историю до подтверждения ответа', async () => {
  const context = greeting();
  const result = await answerQuestion(context);
  expect(context.generator).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ tools: [] }));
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
