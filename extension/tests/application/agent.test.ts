import { expect, test, vi } from 'vitest';
import { Agent, actionKey } from '../../src/application/agent';
import { decodeMeaning, InvalidInterpretation } from '../../src/dialogue/contract';
import { nextField } from '../../src/dialogue/preferences';
import { reviewSearch } from '../../src/application/review-search';
import { makeFund } from '../fixtures/fund';

test('Одинаковые аргументы в разном порядке не запускают инструмент повторно', async () => {
  const agent = new Agent(async () => {});
  const execute = vi.fn(async () => {});
  await expect(
    agent.run('test', {
      next: () => ({ run: execute.mock.calls.length ? { name: 'a', id: 1 } : { id: 1, name: 'a' } }),
      key: actionKey,
      execute,
      limit: 4,
    }),
  ).rejects.toThrow('продвинуться');
  expect(execute).toHaveBeenCalledOnce();
});
test('Лимит цикла действует и при постоянно новых аргументах', async () => {
  const agent = new Agent(async () => {});
  let completed = 0;
  await expect(
    agent.run('test', {
      next: () => ({ run: completed }),
      key: actionKey,
      async execute() {
        completed++;
      },
      limit: 3,
    }),
  ).rejects.toThrow();
  expect(completed).toBe(3);
});
test('Уход со страницы после выполнения отменяет публикацию результата', async () => {
  const check = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('Смена страницы'));
  let done = false;
  await expect(
    new Agent(check).run('test', {
      next: () => (done ? { done: true } : { run: 'read' }),
      key: actionKey,
      async execute() {
        done = true;
      },
      limit: 1,
    }),
  ).rejects.toThrow('Смена страницы');
});
test('Контракт отбрасывает неизвестные действия и нечисловые аргументы', () => {
  for (const bad of [
    { reply: 'invented' },
    { amount: '5' },
    { amount: Infinity },
    { count: 1.5 },
    { goal: 'best' },
    { toString: 'x' },
  ])
    expect(() => decodeMeaning({ intent: 'selection', ...bad })).toThrow(InvalidInterpretation);
  expect(decodeMeaning({ intent: 'tools', reply: 'compare' }).objective).toBe('compare');
  expect(decodeMeaning({ intent: 'selection', reply: 'ask_risk' }).focus).toBe('risk');
});
test('Модель может поменять порядок вопросов, но не вернуть уже известный параметр', () => {
  expect(nextField({ goal: 'growth' }, 'liquidity')).toBe('liquidity');
  expect(nextField({ goal: 'growth' }, 'goal')).toBe('amount');
  expect(nextField({ risk_loss_amount: 5000 }, 'goal')).toBe('risk_loss_currency');
  expect(nextField({ risk: 'no' }, 'goal')).toBeNull();
});
test('Совпавшие решения интерпретатора и ревьюера продолжают поиск без ключевого слова', async () => {
  const requireSite = async () => {};
  const inspect = vi.fn().mockResolvedValue('Различия по расходам');
  const funds = [makeFund(), makeFund({ id: 2 })];
  const result = await reviewSearch({
    agent: new Agent(requireSite),
    question: 'Чем они выделяются на фоне друг друга?',
    objective: 'compare',
    funds,
    turns: [],
    requireSite,
    setWork() {},
    generator: vi.fn().mockResolvedValue({ action: 'compare' }),
    inspect,
  });
  expect(result).toBe('Различия по расходам');
  expect(inspect).toHaveBeenCalledWith(funds, false);
});

test('Действия модели ограничены выбранной задачей', () => {
  for (const raw of [
    { intent: 'selection' },
    { intent: 'summary', reply: 'message', amount: 123 },
    { intent: 'chat', reply: 'forget_savings' },
    { intent: 'savings', reply: 'savings', goal: 'growth' },
    { intent: 'tools', reply: 'compare', amount: 123 },
    { intent: 'selection', reply: 'message', monthly: 10000 },
  ])
    expect(() => decodeMeaning(raw)).toThrow(InvalidInterpretation);
});
