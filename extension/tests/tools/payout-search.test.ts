import { makeFund, makeDetails } from '../fixtures/fund';
import { test, expect } from 'vitest';
import { validatePayoutSearch, searchPayoutTerms, describePayoutSearch } from '../../src/tools/payout-search.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';

const fund = (id: number) =>
  makeFund({
    id,
    name: `Фонд ${String(id).padStart(2, '0')}`,
    manager: 'УК Пример',
    url: `https://finmayak.com/funds/${id}`,
  });
const details = (id: number, value: string | null) => ({
  ...makeDetails(id, `Фонд ${id}`),
  sections: [],
  id,
  name: `Фонд ${id}`,
  url: `https://finmayak.com/funds/${id}`,
  payoutTerms: { source: `https://finmayak.com/funds/${id}`, value, asOf: '2026-01-01' },
  returnsIncludePayouts: true,
  payoutCaveat: false,
});

test('поиск выплат требует явного запроса и подтверждённого названия', () => {
  expect(validatePayoutSearch({ query: 'Пример' }, 'Найди фонды УК Пример с выплатами').query).toBe('Пример');
  expect(() => validatePayoutSearch({ query: 'Другая' }, 'Найди фонды УК Пример с выплатами')).toThrow();
  expect(() => validatePayoutSearch({ query: 'Пример' }, 'Найди фонды УК Пример')).toThrow();
  expect(
    parseToolCall('<tool_call><function=search_payout_terms><parameter=query>Пример</parameter></function></tool_call>')
      .params,
  ).toMatchObject({ query: 'Пример' });
});

test('ограничение, неизвестные условия и ошибки явно учитываются', async () => {
  const funds = Array.from({ length: 32 }, (_, index) => fund(index + 1));
  const context = { ensureSite: async () => {}, signal: new AbortController().signal };
  let active = 0,
    maximum = 0;
  const result = await searchPayoutTerms(context, funds, 'Пример', async ({ id }) => {
    active++;
    maximum = Math.max(maximum, active);
    await Promise.resolve();
    active--;
    if (id === 3) throw Error('offline');
    return details(id, id === 1 ? 'предусмотрено' : id === 2 ? null : 'не предусмотрено');
  });
  expect(maximum).toBeLessThanOrEqual(4);
  expect(result.matched).toBe(32);
  expect(result.attempted).toBe(30);
  expect(result.failed).toBe(1);
  expect(result.uncertain).toBe(1);
  expect(result.scheduled).toHaveLength(1);
  const text = describePayoutSearch(result);
  expect(text).toContain('список неполон');
  expect(text).toContain('не гарантируют');
  expect(text).toContain('https://finmayak.com/funds/1');
  expect(text).toContain('https://finmayak.com/funds');
});

test('смена вкладки прерывает исследование', async () => {
  const controller = new AbortController();
  await expect(
    searchPayoutTerms({ ensureSite: async () => {}, signal: controller.signal }, [fund(1)], 'Пример', async () => {
      controller.abort();
      throw Error('cancel');
    }),
  ).rejects.toThrow();
});
test('для единственного фонда явно показываются отрицательные и неизвестные условия выплат', async () => {
  const context = { ensureSite: async () => {} };
  for (const [value, expected] of [
    ['не предусмотрено', 'Условия выплат: не предусмотрено'],
    [null, 'Условия выплат: данные об условиях отсутствуют'],
  ]) {
    const result = await searchPayoutTerms(context, [fund(1)], 'Пример', async () => details(1, value));
    const answer = describePayoutSearch(result);
    expect(answer).toContain(expected);
    expect(answer).toContain('показатели доходности');
    expect(answer).toContain('не определяет график');
    expect(answer).toContain('Годовую доходность нельзя делить на 12');
  }
});
