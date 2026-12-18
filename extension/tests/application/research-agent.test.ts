import { test, expect, vi } from 'vitest';
import { research, comparisonReport } from '../../src/application/research-agent';
import { makeFund, makeDetails } from '../fixtures/fund';
import { GROUPS } from '../../src/domain/groups';
const group = GROUPS.mixed_moderate;
const task = { group, count: 2, operation: 'compare' } as const;
const tools = () => ({
  ensure: vi.fn(async () => {}),
  catalog: vi.fn(async () => [4, 3, 2, 1].map((id) => makeFund({ id, name: 'Фонд ' + id, group }))),
  details: vi.fn(async (funds: { id: number; name: string }[]) =>
    funds.map(({ id, name }) => ({ ...makeDetails(id, name), group: id === 1 ? 'другая' : group })),
  ),
});
test('Если карточка устарела, план меняется без повторного чтения каталога', async () => {
  const adapter = tools();
  const result = await research(task, adapter, new Set([4]));
  expect(result.steps).toEqual(['catalog', 'select', 'inspect', 'select', 'inspect', 'finish']);
  expect(result.funds.map((f) => f.id)).toEqual([2, 3]);
  expect(adapter.catalog).toHaveBeenCalledOnce();
  const report = comparisonReport(result.details!, 'compare', {});
  expect(report.cards).toHaveLength(2);
  expect(report.body).toContain('Расходы неизвестны');
  expect(report.body).toContain('Недостаточно сопоставимых данных');
});
test('Для списка не загружаются карточки. Изменение вкладки прерывает цикл', async () => {
  const adapter = tools();
  await research({ ...task, operation: 'list' }, adapter, new Set());
  expect(adapter.details).not.toHaveBeenCalled();
  adapter.ensure.mockRejectedValueOnce(Error('вкладка'));
  await expect(research(task, adapter, new Set())).rejects.toThrow('вкладка');
  expect(adapter.catalog).toHaveBeenCalledOnce();
});
test('Чужую карточку нельзя использовать в сравнении', async () => {
  const adapter = tools();
  adapter.details.mockResolvedValueOnce([]);
  await expect(research(task, adapter, new Set())).rejects.toThrow('не совпали');
});
