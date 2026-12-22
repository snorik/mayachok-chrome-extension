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
    .mockResolvedValueOnce(output({ action: 'summary' }))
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
    .mockResolvedValueOnce(output({ intent: 'tools', reply: 'details', position: 2, reference: 'list' }))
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
