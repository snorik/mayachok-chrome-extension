import { expect, test, vi } from 'vitest';
import { answerSession, restoreSession, sessionRecord } from '../../src/application/session';
import { compactHistory, historyBudget } from '../../src/application/history';
import { expandVerified } from '../../src/application/grounded';
import { emptyDialogue } from '../../src/dialogue/state';
import { actionArguments, decodeMeaning } from '../../src/dialogue/contract';
import { tools } from '../../src/tools/registry';
import { output } from '../fixtures/semantic';
import { savingsTask } from '../../src/dialogue/savings-task';

const input = { siteUrl: 'https://finmayak.com/', requireSite: async () => {}, setWork() {} };
test('Все инструменты доступны одному плану, неизвестный инструмент запрещён', () => {
  for (const t of tools) {
    const reply = t.function.name;
    expect(actionArguments('invoke.' + reply)).toMatchObject({ intent: 'invoke', reply });
    expect(decodeMeaning({ intent: 'invoke', reply }).reply).toBe(reply);
  }
  expect(() => decodeMeaning({ intent: 'invoke', reply: 'unknown' })).toThrow();
});
test('Запрет действия до обращения к каталогу, даже при ошибочном плане', async () => {
  const question = 'Не показывай мне сейчас фонды';
  const generator = vi
    .fn()
    .mockResolvedValueOnce(output({ action: 'list_funds' }))
    .mockResolvedValueOnce(output({ verdict: 'deny' }))
    .mockResolvedValue(output({ text: '' }));
  const original = restoreSession();
  original.messages.push({ role: 'user', content: question });
  const observe = vi.fn();
  const { session } = await answerSession(original, { ...input, question, generator, observe });
  expect(observe.mock.calls.filter(([scope]) => scope !== 'turn')).toHaveLength(0);
  expect(session.preferences).toEqual({});
  expect(session.dialogue.list).toEqual([]);
});
test('Маркеры не допускают подмену критерия, чисел, ссылок, порядка и потерю предупреждения', () => {
  const data = ['Минимальные расходы у А.', 'Б, 2%', 'Не является инвестиционной рекомендацией'];
  for (const text of [
    '[1] [0] [2]',
    '[0] [1]',
    '[0] 5% [1] [2]',
    'https://bad.test [0] [1] [2]',
    'Доходность [0] [1] [2]',
    '[0] [1] [2] [2]',
  ])
    expect(expandVerified(text, data)).toBeUndefined();
  expect(expandVerified('[0] [1] [2]', data)).toBe(data.join('\n\n'));
});
test('Прерывание выдачи не записывает часть ответа или изменения сессии', async () => {
  const session = restoreSession();
  const question = 'Напомни условия';
  session.messages.push({ role: 'user', content: question });
  session.preferences = { amount: 90000, currency: 'RUB', horizon_months: 18 };
  const original = structuredClone(session);
  const fragments: string[] = [];
  const generator = vi
    .fn()
    .mockResolvedValueOnce(output({ action: 'summary.message' }))
    .mockResolvedValue(output({ text: '' }));
  await expect(
    answerSession(session, {
      ...input,
      question,
      generator,
      onFragment: (text) => fragments.push(text),
      requireSite: async () => {
        if (fragments.length) throw Error('отмена');
      },
    }),
  ).rejects.toThrow('отмена');
  expect(fragments).toHaveLength(1);
  expect(session).toEqual(original);
});
test('Сжатие и восстановление v1 не возвращают старую сумму и сохраняют отложенную задачу', () => {
  const s = restoreSession();
  s.messages = Array.from({ length: 80 }, () => ({
    role: 'assistant' as const,
    content: 'тема '.repeat(60),
    verified: true,
    explainedTopic: 'unit',
  }));
  s.preferences = { amount: 120000 };
  s.dialogue.sources = { amount: 'Поправка 120 тысяч' };
  s.dialogue.work = {
    active: 'selection',
    savings: { initial: 80000 },
    savingsSources: { initial: '80 тысяч' },
    reserve: { source: 'часть нужна раньше' },
  };
  const shorter = compactHistory(s.messages, s.dialogue);
  expect(shorter.messages.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(historyBudget);
  const restored = restoreSession(JSON.parse(JSON.stringify(sessionRecord(s))));
  expect(restored.dialogue.work).toMatchObject({ ...s.dialogue.work, summary: 'unit' });
  expect(restored.preferences.amount).toBe(120000);
  expect(restored.dialogue.sources).toEqual(s.dialogue.sources);
  expect(restoreSession().dialogue).toEqual(emptyDialogue());
  const next = savingsTask('вернёмся', { reply: 'resume_savings' }, restored.dialogue.work!, {});
  expect(next?.answer).toContain('резерва');
});
test('Конфликт карточки и позиции не разрешает читать данные фонда', async () => {
  const question = 'Посмотри эту карточку, вторую';
  const s = restoreSession();
  s.messages.push({ role: 'user', content: question });
  s.dialogue.list = [1, 2].map((id) => ({ id, name: 'Фонд ' + id, url: 'https://finmayak.com/funds/' + id }));
  const generator = vi
    .fn()
    .mockResolvedValueOnce(output({ scope: 'other' }))
    .mockResolvedValueOnce(output({ action: 'details' }))
    .mockResolvedValueOnce(output({ verdict: 'allow' }))
    .mockResolvedValueOnce(output({ position: 2, reference: 'list', metric: 'costs' }))
    .mockResolvedValue(output({ text: '' }));
  const setWork = vi.fn();
  const { reply } = await answerSession(s, {
    ...input,
    question,
    siteUrl: 'https://finmayak.com/funds/1',
    generator,
    setWork,
  });
  expect(reply.content).toContain('карточку или');
  expect(reply.funds).toEqual([]);
  expect(setWork.mock.calls.flat().join(' ')).not.toContain('каталога');
});

import { answerQuestion } from '../../src/application/answer-question';
import { chooseToolNames } from '../../../experiments/webllm-mv3/tool-router';
test('Единый план с реальным адаптером. Операцию называет модель, сумму рассчитывает приложение', async () => {
  const { generatePanelCall } = await import('../../src/llm/panel-adapter');
  const context = {
    ...input,
    suggestionFunds: [],
    conditional: null,
    confirmed: false,
    pendingBefore: null,
    pendingFundResearch: null,
    researchFollowup: false,
    generator: vi.fn(),
  };
  const question = 'Давайте пока обойдёмся половиной прежней суммы';
  const answers = [
    { action: 'invest' },
    { operation: 'half' },
    { action: 'selection.ask_horizon' },
    { text: '' },
    { text: '' },
  ];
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
  expect(create).toHaveBeenCalledTimes(5);
  expect(create.mock.calls[0][0].response_format?.schema).toContain('action');
  expect(create.mock.calls[1][0].response_format?.schema).toContain('operation');
  expect(result.preferences.amount).toBe(450000);
  expect(preferences.amount).toBe(900000);
  expect(result.reply.content).toContain('Через сколько месяцев или лет');
  expect(result.preferences.currency).toBe('RUB');
  expect(result.dialogue.awaiting).toBe('horizon');
});

function conversation() {
  let state = restoreSession();
  return async (question: string, ...responses: unknown[]) => {
    state.messages.push({ role: 'user', content: question });
    const generator = vi.fn().mockImplementation(async () => {
      if (!responses.length) throw Error('Лишняя генерация');
      return output(responses.shift());
    });
    const result = await answerSession(state, { ...input, question, generator });
    state = result.session;
    expect(responses).toHaveLength(0);
    return { reply: result.reply, prompt: JSON.parse(generator.mock.calls[0][0].at(-1)!.content) };
  };
}
const allow = { verdict: 'allow' };

const clarify = { action: 'clarify' };
test('Модель видит историю, выбирает справочник при опечатке и уточняет смысл короткой поправки', async () => {
  const ask = conversation();
  const explain = [{ action: 'explain' }, { topic: 'pif' }, { text: '' }];
  const first = await ask('что такое пиф', ...explain);
  const second = await ask('что такое фонтд', ...explain);
  expect(second.prompt.recent[0].content).toBe('что такое пиф');
  expect(second.reply.explainedTopic).toBe('pif');
  expect(first.reply.links.length).toBeGreaterThan(0);
  const text = 'Вы имеете в виду сам фонд или долю в нём?';
  expect((await ask('фонд', clarify, { text }, allow)).reply.content).toBe(text);
  const next = await ask('спасибо', { action: 'chat.message' }, { text: 'Пожалуйста!' }, allow);
  expect(next.prompt.recent.at(-1).content).toBe(text);
  expect(next.reply.content).toBe('Пожалуйста!');
});
test('Непроверенный ответ и повторное уточнение не приводят к зацикливанию', async () => {
  const ask = conversation();
  const text = 'Что именно вы хотите узнать?';
  expect((await ask('а это?', clarify, { text: 'Доход гарантирован' }, { text }, allow)).reply.content).toBe(text);
  const unsafe = { text: 'Хотите купить лучший фонд?' };
  const next = await ask('не понял', clarify, unsafe, unsafe);
  expect(next.reply.content).not.toContain('купить');
  expect(next.reply.content).not.toBe(text);
});
test('После двух объяснений одной темы Маячок выясняет, что осталось непонятно', async () => {
  const ask = conversation();
  const first = await ask('Что такое пай?', { action: 'explain' }, { topic: 'unit' }, { text: '' });
  expect(first.reply.explainedTopic).toBe('unit');
  const simple = await ask('можно проще?', { action: 'simplify' }, { text: '' });
  expect(simple.reply.content).toContain('пирог');
  const text = 'Вам пояснить, что даёт пай или как меняется его стоимость?';
  const { reply } = await ask('всё равно непонятно', clarify, { text }, allow);
  expect(reply.content).toBe(text);
  expect(reply.explainedTopic).toBeUndefined();
});

test('Повтор действия не меняет сумму дважды, незавершённое изменение откатывается', async () => {
  const state = restoreSession();
  state.preferences = { amount: 900000, currency: 'RUB', goal: 'growth' };
  const question = 'Давайте пока обойдёмся половиной прежней суммы';
  state.messages.push({ role: 'user', content: question });
  const generator = vi
    .fn()
    .mockResolvedValueOnce(output({ action: 'invest' }))
    .mockResolvedValueOnce(output({ operation: 'half' }))
    .mockResolvedValue(output({ action: 'invest' }));
  const { session } = await answerSession(state, { ...input, question, generator });
  expect(JSON.parse(generator.mock.calls[2][0].at(-1).content).preferences.amount).toBe(450000);
  expect(session.preferences).toEqual({ amount: 900000, currency: 'RUB', goal: 'growth' });
  expect(session.dialogue.awaiting).toBeFalsy();
});

test('После приветствия справочник отвечает сразу, без анкеты и повторного планирования', async () => {
  const ask = conversation();
  await ask('привет', { action: 'intro.message' }, { text: 'Привет! Я Маячок.' }, allow);
  const { reply, prompt } = await ask(
    'Что такое ПИФ?',
    { action: 'explain', remaining: 'Что такое ПИФ' },
    { topic: 'pif', format: 'text' },
    { text: 'Паевой инвестиционный фонд объединяет деньги пайщиков.' },
    allow,
  );
  expect(prompt.missing).toEqual([]);
  expect(reply.content).toContain('Паевой инвестиционный фонд');
  expect(reply.asked).toBeFalsy();
});

test('Второй шаг выполняется для явно указанного остатка составного запроса', async () => {
  const ask = conversation();
  const { reply } = await ask(
    'Объясни ПИФ и приведи пример',
    { action: 'explain', remaining: 'приведи пример' },
    { topic: 'pif' },
    { action: 'lesson.example' },
    { topic: 'pif' },
    { text: '' },
    { text: '' },
  );
  expect(reply.content).toContain('Паевой инвестиционный фонд');
  expect(reply.content).toContain('несколько человек');
});

test('Повтор вопроса о помощнике получает новый проверенный ответ', async () => {
  const ask = conversation();
  const first = 'Здравствуйте! Я Маячок.';
  await ask('Привет!', { action: 'intro.message' }, { text: first }, allow);
  const second = 'Помогаю искать и сравнивать фонды на ФинМаяке.';
  expect((await ask('Еще раз, кто ты?', { action: 'intro.identity' }, { text: second }, allow)).reply.content).toBe(
    second,
  );
  const third = 'Я Маячок. Работаю в вашем браузере.';
  expect((await ask('Кто ты?', { action: 'intro.identity' }, { text: third }, allow)).reply.content).toBe(third);
  const blocked = await ask(
    'Что умеешь?',
    { action: 'intro.capabilities' },
    { text: 'Могу покупать фонды за вас.' },
    { verdict: 'reject' },
    { text: '' },
  );
  expect(blocked.reply.content).not.toContain('покупать фонды за вас');
});

test('Справка о возможностях не добавляет старый вопрос анкеты и не стирает профиль', async () => {
  const state = restoreSession();
  state.dialogue.awaiting = 'goal';
  state.dialogue.intent = 'selection';
  state.dialogue.pending = 'Какая у вас цель?';
  state.preferences = { amount: 50000 };
  const question = 'А с чем можно к тебе обратиться?';
  state.messages.push(
    { role: 'assistant', content: state.dialogue.pending, asked: state.dialogue.pending },
    { role: 'user', content: question },
  );
  const text = 'Могу, например, сравнить расходы фондов из вашего списка.';
  const generator = vi
    .fn()
    .mockResolvedValueOnce(output({ action: 'invoke.get_assistant_capabilities' }))
    .mockResolvedValueOnce(output(allow))
    .mockResolvedValueOnce(output({ text }))
    .mockResolvedValueOnce(output(allow));
  const { session, reply } = await answerSession(state, { ...input, question, generator });
  expect(reply.content).toBe(text);
  expect(reply.asked).toBeFalsy();
  expect(session.preferences).toEqual(state.preferences);
  expect(session.dialogue.awaiting).toBe('goal');
});

test('Модель формулирует ответ о ходе задачи и сохраняет смысл операции', async () => {
  const text = 'Вернёмся к сравнению, когда будете готовы.';
  const state = restoreSession();
  state.awaitingConfirmation = true;
  const question = 'Отложим сравнение';
  state.messages.push({ role: 'user', content: question });
  const generator = vi
    .fn()
    .mockResolvedValueOnce(output({ action: 'confirm.decline' }))
    .mockResolvedValueOnce(output({ text }))
    .mockResolvedValueOnce(output(allow));
  const { reply } = await answerSession(state, { ...input, question, generator });
  expect(reply.content).toBe(text);
});

test('Дословный повтор и пустой ответ заменяются новой генерацией', async () => {
  const ask = conversation();
  const text = 'Я Маячок, помощник ФинМаяка.';
  await ask('Привет', { action: 'intro.message' }, { text }, allow);
  const fresh = 'Помогаю разобраться в фондах прямо в браузере.';
  expect(
    (await ask('Повтори, кто ты?', { action: 'intro.identity' }, { text }, { text: fresh }, allow)).reply.content,
  ).toBe(fresh);
  expect(
    (await ask('Спасибо', { action: 'chat.message' }, { text: '' }, { text: 'Всегда пожалуйста!' }, allow)).reply
      .content,
  ).toBe('Всегда пожалуйста!');
});
