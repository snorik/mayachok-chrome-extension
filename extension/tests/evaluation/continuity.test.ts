import { beforeEach, expect, test, vi } from 'vitest';
import { answerSession, restoreSession, sessionRecord, failedSession } from '../../src/application/session';

import { persistConversation } from '../../src/dialogue/conversation';

import { GROUPS } from '../../src/domain/groups';
import { makeFund, makeDetails } from '../fixtures/fund';
import { output } from '../fixtures/semantic';
import { serializeCall } from '../../src/llm/panel-adapter';

const { catalog, details } = vi.hoisted(() => ({ catalog: vi.fn(), details: vi.fn() }));
vi.mock('../../src/browser/site-operation', () => ({ readSite: (fn: Function) => fn({ ensureSite: async () => {} }) }));
vi.mock('../../src/browser/catalog', () => ({ fetchCatalog: catalog }));
vi.mock('../../src/browser/fund-details', async (original) => ({
  ...(await original<object>()),
  fetchFundDetails: details,
}));
const funds = ['AAAA', 'BBBB', 'CCCC'].map((ticker, i) =>
  makeFund({ ticker, id: i + 1, name: ['А Баланс', 'Б Баланс', 'В Баланс'][i], group: GROUPS.money_rub }),
);
function card(id: number, fee: number | null = id / 10, date = '2026-01-01') {
  const d = makeDetails(id, funds[id - 1].name);
  d.actualFeePercent.value = fee;
  d.actualFeePercent.asOf = date;
  d.group = GROUPS.money_rub;
  return d;
}
beforeEach(() => {
  vi.resetAllMocks();
  catalog.mockResolvedValue(funds.toReversed());
  details.mockImplementation(({ id }) => card(id));
});
function session() {
  let stored: Record<string, unknown> = {};
  const generator = vi.fn().mockResolvedValue(output({ intent: 'selection', reply: 'message' }));
  async function ask(question: string) {
    const session = restoreSession(stored);
    session.messages.push({ role: 'user', content: question });
    const result = await answerSession(session, {
      question,
      siteUrl: 'https://finmayak.com/',
      setWork() {},
      requireSite: async () => {},
      generator,
    });
    await persistConversation(
      {
        async set(v) {
          stored = JSON.parse(JSON.stringify(v));
        },
      },
      sessionRecord(result.session),
    );
    return { ...result.session, reply: result.reply };
  }
  return { ask, generator };
}
const pair = 'Покажи два фонда денежного рынка в рублях';
test('После выбора заново читаем состав, упрощаем его и переносим тему на другой фонд', async () => {
  const { ask, generator } = session();
  generator
    .mockResolvedValueOnce(output({ intent: 'tools', reply: 'details' }))
    .mockResolvedValueOnce([{ generated_text: [{ content: serializeCall('get_fund_details', { query: 'Баланс' }) }] }]);
  await ask('Какие комиссии у фонда «Баланс»?');
  expect((await ask('BBBB')).reply.content).toContain('Фактические расходы');
  generator.mockClear();
  expect((await ask('Во что он инвестирует?')).reply.content).toContain('Состав');
  const simple = await ask('Можно попроще?');
  expect(simple.reply.content).toMatch(/состав|позиц/iu);
  expect(simple.reply.content).not.toContain('Фактические расходы');
  expect((await ask('А последний?')).dialogue.focus?.id).toBe(3);
  expect((await ask('А у предыдущего выплаты?')).dialogue.focus?.id).toBe(2);
  expect(generator).not.toHaveBeenCalled();
});
test('Список без фокуса требует уточнения, выбор сохраняет тему', async () => {
  const { ask } = session();
  await ask(pair);
  const q = await ask('Что у него внутри?');
  expect(q.reply.content).toContain('Уточните тикер');
  expect(q.dialogue.awaiting).toBeFalsy();
  expect(details).not.toHaveBeenCalled();
  expect((await ask('второй')).reply.content).toMatch(/Б Баланс[\s\S]*Состав/);
});
test.each([['У кого из них расходы ниже?'], ['Сравни комиссии обоих']])('Сопоставление без анкеты — %s', async (q) => {
  const { ask } = session();
  await ask(pair);
  const r = await ask(q);
  expect(r.dialogue.last).toEqual({ type: 'compare', ids: [1, 2] });
  expect(r.reply.content).toMatch(/(?:меньше|ниже|минимальн).*А Баланс/iu);
  expect(r.reply.links).toEqual(expect.arrayContaining(funds.slice(0, 2).map((f) => f.url)));
  expect(r.dialogue.awaiting).toBeFalsy();
});
test.each([
  [null, '2026-01-01'],
  [0.05, '2025-01-01'],
  [0.2, '2026-01-01'],
] as const)('Неполные данные, разные даты и равенство — %s %s', async (value, date) => {
  const { ask } = session();
  await ask(pair);
  details.mockResolvedValueOnce(card(1, value, date));
  const r = await ask('У какого из них меньше расходы?');
  expect(r.reply.content).toMatch(value === 0.2 ? /одинаков|равны/iu : /сопостав|нельзя/iu);
});
test('Идентификатор с изменённым тикером не разрешает чтение карточки', async () => {
  const { ask } = session();
  await ask(pair);
  catalog.mockResolvedValueOnce([{ ...funds[0], ticker: 'OTHER' }, funds[1]]);
  expect((await ask('Состав первого?')).reply.content).toMatch(/изменил/);
  expect(details).not.toHaveBeenCalled();
});
async function selection() {
  const s = session();
  s.generator.mockResolvedValueOnce(
    output({ intent: 'selection', goal: 'preserve', amount: 200000, currency: 'RUB', horizon_months: 24 }),
  );
  expect((await s.ask('Хочу сохранить 200 тысяч рублей на два года')).dialogue.awaiting).toBe('risk');
  return s;
}
test.each(['Нет, я имел в виду 5 процентов.', 'Точнее, 7%', 'не деньги, а 6 процентов'])(
  'Замена единиц — %s',
  async (q) => {
    const { ask } = await selection();
    await ask('5');
    expect((await ask('второе')).dialogue.awaiting).toBe('risk_loss_currency');
    const r = await ask(q);
    expect(r.preferences.risk_loss_percent).toBe(Number(q.match(/\d/)![0]));
    expect(r.preferences.risk_loss_amount).toBeUndefined();
    expect(r.preferences.amount).toBe(200000);
    expect(r.dialogue.awaiting).toBe('liquidity');
  },
);
test('Встречный вопрос и исследование не отвечают за пользователя', async () => {
  const { ask, generator } = await selection();
  generator.mockResolvedValue(output({ intent: 'selection', risk: 'no' }));
  const r = await ask('А можно совсем без риска?');
  expect(r.reply.content).not.toContain('Не удалось');
  expect(r.reply.content).toMatch(/гаранти/);
  expect(r.reply.content).toMatch(/снижа|сниз|потер/);
  expect(r.preferences.risk).toBeUndefined();
  await ask(pair);
  await ask('Расходы последнего?');
  expect((await ask('Вернёмся к подбору')).dialogue.awaiting).toBe('risk');
  expect((await ask('4%')).preferences.risk_loss_percent).toBe(4);
});
test('Модель пропустила цель в составной реплике', async () => {
  const { ask, generator } = session();
  generator.mockResolvedValueOnce(output({ intent: 'selection', amount: 100000, currency: 'RUB' }));
  const q = 'У меня есть сто тысяч рублей, хочу сберечь их. Какие фонды посмотреть?';
  await ask(q);
  const r = await ask('Да');
  expect(r.preferences).toMatchObject({ goal: 'preserve', amount: 100000, currency: 'RUB' });
  expect(r.dialogue.sources?.goal).toBe(q);
  expect(r.dialogue.awaiting).toBe('horizon');
});
test('Восстановление старого снимка и ошибка запроса не запускают подбор', () => {
  const state = restoreSession({
    preferences: { goal: 'growth' },
    messages: [{ role: 'assistant', content: 'не проверено' }],
  });
  expect(state.messages).toEqual([]);
  const failed = failedSession(state, 'Что это?', Error('Уточните запрос: неизвестное действие'));
  expect(failed.preferences.goal).toBe('growth');
  expect(failed.dialogue.awaiting).toBeUndefined();
  expect(failed.messages.at(-1)?.content).not.toContain('сумм');
});
test('Последняя позиция берётся из указанного списка, а пересечение не заменяется сравнением', async () => {
  const { ask } = session();
  await ask(pair);
  await ask('Покажи три фонда денежного рынка');
  expect((await ask('Риски последнего из прошлого списка?')).dialogue.focus?.id).toBe(2);
  expect((await ask('Они пересекаются по эмитентам?')).dialogue.last?.type).toBe('overlap');
});
test('Опечатка в теме не меняет позицию и не разрешает исправлять тикер', async () => {
  const { ask } = session();
  await ask(pair);
  const r = await ask('Что в сосатве второго?');
  expect(r.reply.content).toMatch(/Б Баланс[\s\S]*Состав/);
  expect(r.reply.content).not.toContain('Фактические расходы');
});
test('Ложное поле модели не создаёт ошибку при явной цели и сроке', async () => {
  const { ask, generator } = session();
  generator.mockResolvedValueOnce(
    output({ intent: 'tools', reply: 'list', amount: 120000, risk: 'no', currency: 'RUB', horizon_months: 36 }),
  );
  const r = await ask('У меня есть 120 тысяч рублей, хочу сберечь их на три года. Какие фонды посмотреть?');
  expect(r.preferences).toMatchObject({ amount: 120000, goal: 'preserve', horizon_months: 36 });
  expect(r.preferences.risk).toBeUndefined();
  expect(r.reply.content).not.toContain('Не удалось');
});
test('Тема из контракта модели не даёт ей права менять профиль', async () => {
  const { ask, generator } = session();
  await ask(pair);
  generator.mockResolvedValueOnce(output({ intent: 'tools', reply: 'holdings', amount: 4000 }));
  const r = await ask('Какие бумаги он покупает?');
  expect(r.preferences).toEqual({});
  expect(r.dialogue.detailsQuestion).toBeDefined();
  expect((await ask('второй')).reply.content).toContain('Состав');
});
test('Сводка показывает исправленное значение, не подменяя ответ на вопрос о доступе', async () => {
  const { ask } = await selection();
  await ask('7');
  await ask('второе');
  await ask('Ой, вернее 8%');
  const r = await ask('Повтори мои параметры');
  expect(r.reply.content).toContain('8%');
  expect(r.dialogue.awaiting).toBe('liquidity');
  expect(r.preferences.risk_loss_currency).toBeUndefined();
});
test('Короткий вопрос о третьем фонде обходится без генерации', async () => {
  const { ask, generator } = session();
  await ask('Покажи три фонда денежного рынка');
  generator.mockClear();
  expect((await ask('Риски третьего?')).reply.content).toContain('В Баланс');
  expect(generator).not.toHaveBeenCalled();
});
test('Отрицание и вопрос о ставке не заменяют сумму допустимой потери', async () => {
  const { ask, generator } = await selection();
  await ask('9');
  await ask('второе');
  generator.mockResolvedValue(output({ intent: 'selection', risk_loss_percent: 7 }));
  for (const q of ['Нет, не 7%', 'А ставка 7%?']) {
    const r = await ask(q);
    expect(r.preferences.risk_loss_amount).toBe(9);
    expect(r.preferences.risk_loss_percent).toBeUndefined();
    expect(r.preferences.amount).toBe(200000);
  }
});
test('Переход к фондам приостанавливает выбор единиц, явное возвращение восстанавливает число', async () => {
  const { ask } = await selection();
  await ask('6');
  await ask(pair);
  const r = await ask('второй');
  expect(r.dialogue.focus?.id).toBe(2);
  expect(r.preferences.risk_loss_amount).toBeUndefined();
  expect((await ask('Вернёмся к подбору')).reply.content).toContain('6 — это проценты');
  expect((await ask('первое')).preferences.risk_loss_percent).toBe(6);
});
test('Повреждённые ссылки и темы отбрасываются без потери профиля', () => {
  const d = restoreSession().dialogue;
  const invalid = { ...funds[1], url: 'https://example.org/funds/2' };
  const { dialogue, preferences } = restoreSession({
    dialogue: {
      ...d,
      preferences: { goal: 'growth' },
      frame: { operation: 'details', topics: ['other'] },
      previousList: [invalid],
      previousFocus: invalid,
      compared: [funds[1], funds[1]],
    },
  });
  expect(dialogue).toEqual(d);
  expect(preferences.goal).toBe('growth');
});
test('Упрощение не раскрывает финансовые поля из истории, карточка перечитывается', async () => {
  const { ask } = session();
  await ask(pair);
  await ask('Комиссии первого?');
  details.mockResolvedValueOnce(card(1, 0.44));
  const r = await ask('Объясни короче');
  expect(r.reply.content).toContain('0,44%');
  expect(r.reply.content).not.toContain('0,1%');
  expect(r.dialogue.focus).not.toHaveProperty('actualFeePercent');
  expect(details).toHaveBeenCalledTimes(2);
});
