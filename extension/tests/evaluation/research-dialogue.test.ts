import { expect, test, vi } from 'vitest';
import { answerSession, restoreSession, sessionRecord } from '../../src/application/session';
import { GROUPS } from '../../src/domain/groups';
import { makeFund, makeDetails } from '../fixtures/fund';
import { output } from '../fixtures/semantic';

const { catalog, details } = vi.hoisted(() => ({ catalog: vi.fn(), details: vi.fn() }));
vi.mock('../../src/browser/site-operation', () => ({ readSite: (fn: Function) => fn({ ensureSite: async () => {} }) }));
vi.mock('../../src/browser/catalog', () => ({ fetchCatalog: catalog }));
vi.mock('../../src/browser/fund-details', async (original) => ({
  ...(await original<object>()),
  fetchFundDetails: details,
}));

test('Сравнение после перезапуска использует именно показанные фонды, без повторного отбора по группе', async () => {
  const funds = [1, 2, 3, 4].map((id) => makeFund({ id, name: 'Фонд ' + id, nav: id * 100, group: GROUPS.money_rub }));
  catalog.mockResolvedValueOnce(funds).mockResolvedValue(funds.map((f) => ({ ...f, nav: 1000 - f.nav! })));
  details.mockImplementation(({ id }) => {
    const d = makeDetails(id, 'Фонд ' + id);
    d.group = GROUPS.money_rub;
    d.actualFeePercent.value = id / 10;
    d.actualFeePercent.asOf = '2026-10-01';
    d.returns = [
      {
        period: '1y',
        startDate: '2025-01-01',
        asOf: '2026-01-01',
        fraction: id / 100,
        priceSource: 'moex',
        source: d.url,
      },
    ];
    return d;
  });
  let state = restoreSession();
  async function ask(question: string, ...answers: unknown[]) {
    state.messages.push({ role: 'user', content: question });
    const generator = vi.fn().mockImplementation(async () => {
      if (!answers.length) throw Error('Лишний вызов модели');
      return output(answers.shift());
    });
    const { session, reply } = await answerSession(state, {
      question,
      generator,
      requireSite: async () => {},
      siteUrl: 'https://finmayak.com/',
      setWork() {},
    });
    expect(answers).toHaveLength(0);
    state = restoreSession(JSON.parse(JSON.stringify(sessionRecord(session))));
    expect(reply.asked).toBeFalsy();
    expect(state.dialogue.awaiting).toBeFalsy();
    expect(state.dialogue.list.map((f) => f.id)).toEqual([4, 3, 2]);
    return reply.content;
  }
  const list = await ask(
    'Покажи 3 основных фонда денежного рынка',
    { action: 'list_funds' },
    { verdict: 'allow' },
    { group: 'money_rub', order: 'size', count: 3 },
  );
  expect(list).toContain('СЧА');
  const result = await ask(
    'у кого из них меньше всего расходов',
    { scope: 'compare' },
    {
      reference: 'list',
      metric: 'costs',
      direction: 'min',
    },
  );
  expect(result).toContain('Минимальные фактические расходы у Фонд 2');
  expect(details).toHaveBeenCalledTimes(3);
  expect(state.dialogue.focus?.id).toBe(2);
  expect(await ask('Почему?', { scope: 'reason' })).toContain('0,1 п. п.');
  expect(
    await ask('А какая у него доходность?', { scope: 'details' }, { reference: 'focus', metric: 'returns' }),
  ).toContain('Доходность за год: 2%');
  expect(await ask('А у второго?', { scope: 'details' }, { reference: 'second', metric: 'general' })).toContain(
    'Доходность за год: 3%',
  );
  expect(state.dialogue.focus?.id).toBe(3);
});
