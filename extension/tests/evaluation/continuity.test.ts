import '../fixtures/decisions';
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
  async function ask(question: string, meaning?: Record<string, unknown>) {
    if (meaning) generator.mockResolvedValueOnce(output({ intent: 'tools', reply: 'message', ...meaning }));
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
const list = { reply: 'list', group: 'money_rub', count: 2 };
const compareCosts = { reply: 'compare', reference: 'list', metric: 'costs' };
const pair = 'Покажи два фонда денежного рынка в рублях';
test('После выбора заново читаем состав, упрощаем его и переносим тему на другой фонд', async () => {
  const { ask, generator } = session();
  generator
    .mockResolvedValueOnce(output({ intent: 'tools', reply: 'details', reference: 'new', metric: 'costs' }))
    .mockResolvedValueOnce([{ generated_text: [{ content: serializeCall('get_fund_details', { query: 'Баланс' }) }] }]);
  await ask('Какие комиссии у фонда «Баланс»?');
  expect((await ask('BBBB', { reply: 'details', reference: 'named', first_query: 'BBBB' })).reply.content).toContain(
    'Фактические расходы',
  );
  generator.mockClear();
  expect(
    (await ask('Во что он инвестирует?', { reply: 'details', reference: 'focus', metric: 'holdings' })).reply.content,
  ).toContain('Состав');
  const simple = await ask('Можно попроще?', { reply: 'simplify' });
  expect(simple.reply.content).toMatch(/состав|позиц/iu);
  expect(simple.reply.content).not.toContain('Фактические расходы');
  expect(
    (await ask('А последний?', { reply: 'details', reference: 'list', position: -1, metric: 'inherit' })).dialogue.focus
      ?.id,
  ).toBe(3);
  expect(
    (await ask('А у предыдущего выплаты?', { reply: 'details', reference: 'previous_focus', metric: 'payout' }))
      .dialogue.focus?.id,
  ).toBe(2);
  expect(
    generator.mock.calls
      .map(([, options]) => options.tools[0].function.name)
      .filter((name) => name !== 'compose_reply'),
  ).toEqual(Array(4).fill('interpret_turn'));
});
test('Список без фокуса требует уточнения, выбор сохраняет тему', async () => {
  const { ask } = session();
  await ask(pair, list);
  const q = await ask('Что у него внутри?', { reply: 'holdings', reference: 'focus' });
  expect(q.reply.content).toContain('Уточните тикер');
  expect(q.dialogue.awaiting).toBeFalsy();
  expect(details).not.toHaveBeenCalled();
  expect(
    (await ask('второй', { reply: 'details', reference: 'list', position: 2, metric: 'inherit' })).reply.content,
  ).toMatch(/Б Баланс[\s\S]*Состав/);
});
test.each([['У кого из них расходы ниже?'], ['Сравни комиссии обоих']])('Сопоставление без анкеты — %s', async (q) => {
  const { ask } = session();
  await ask(pair, list);
  const r = await ask(q, compareCosts);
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
  await ask(pair, list);
  details.mockResolvedValueOnce(card(1, value, date));
  const r = await ask('У какого из них меньше расходы?', { ...compareCosts, direction: 'min' });
  expect(r.dialogue.focus).toBeNull();
  expect(r.reply.content).toMatch(value === 0.2 ? /одинаков|равны/iu : /сопостав|нельзя/iu);
});
test('Идентификатор с изменённым тикером не разрешает чтение карточки', async () => {
  const { ask } = session();
  await ask(pair, list);
  catalog.mockResolvedValueOnce([{ ...funds[0], ticker: 'OTHER' }, funds[1]]);
  expect((await ask('Состав первого?', { reply: 'holdings', reference: 'list', position: 1 })).reply.content).toMatch(
    /изменил/,
  );
  expect(details).not.toHaveBeenCalled();
});
async function selection() {
  const s = session();
  s.generator.mockResolvedValueOnce(
    output({
      intent: 'selection',
      reply: 'message',
      goal: 'preserve',
      goal_quote: 'сохранить',
      amount: 200000,
      currency: 'RUB',
      horizon_months: 24,
    }),
  );
  expect((await s.ask('Хочу сохранить 200 тысяч рублей на два года')).dialogue.awaiting).toBe('risk');
  return s;
}
test.each(['Нет, я имел в виду 5 процентов.', 'Точнее, 7%', 'не деньги, а 6 процентов'])(
  'Замена единиц — %s',
  async (q) => {
    const { ask } = await selection();
    await ask('5');
    expect((await ask('второе', { intent: 'selection', reply: 'unit', unit: 'money' })).dialogue.awaiting).toBe(
      'risk_loss_currency',
    );
    const r = await ask(q, {
      intent: 'selection',
      reply: 'quantity',
      unit: 'percent',
      value: Number(q.match(/\d/)![0]),
    });
    expect(r.preferences.risk_loss_percent).toBe(Number(q.match(/\d/)![0]));
    expect(r.preferences.risk_loss_amount).toBeUndefined();
    expect(r.preferences.amount).toBe(200000);
    expect(r.dialogue.awaiting).toBe('liquidity');
  },
);
test('Встречный вопрос и исследование не отвечают за пользователя', async () => {
  const { ask, generator } = await selection();
  generator.mockResolvedValue(output({ intent: 'selection', reply: 'message', risk: 'no' }));
  const r = await ask('А можно совсем без риска?', { reply: 'risk_question' });
  expect(r.reply.content).not.toContain('Не удалось');
  expect(r.reply.content).toMatch(/гаранти/);
  expect(r.reply.content).toMatch(/снижа|сниз|потер/);
  expect(r.preferences.risk).toBeUndefined();
  await ask(pair, list);
  await ask('Расходы последнего?', { reply: 'details', reference: 'list', position: -1, metric: 'costs' });
  expect((await ask('Вернёмся к подбору', { intent: 'selection', reply: 'resume' })).dialogue.awaiting).toBe('risk');
  expect((await ask('4%')).preferences.risk_loss_percent).toBe(4);
});
test('Модель выделяет цель в составной реплике', async () => {
  const { ask, generator } = session();
  generator.mockResolvedValueOnce(
    output({
      intent: 'selection',
      reply: 'message',
      goal: 'preserve',
      goal_quote: 'сберечь',
      amount: 100000,
      currency: 'RUB',
    }),
  );
  const q = 'У меня есть сто тысяч рублей, хочу сберечь их. Какие фонды посмотреть?';
  await ask(q);
  const r = await ask('Да', { intent: 'selection', reply: 'accept' });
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
  const failed = failedSession(state, Error('Уточните запрос: неизвестное действие'));
  expect(failed.preferences.goal).toBe('growth');
  expect(failed.dialogue.awaiting).toBeUndefined();
  expect(failed.messages.at(-1)?.content).not.toContain('сумм');
});
test('Последняя позиция берётся из указанного списка, а пересечение не заменяется сравнением', async () => {
  const { ask } = session();
  await ask(pair, list);
  await ask('Покажи три фонда денежного рынка', { ...list, count: 3 });
  expect(
    (
      await ask('Риски последнего из прошлого списка?', {
        reply: 'details',
        reference: 'previous_list',
        position: -1,
        metric: 'risk',
      })
    ).dialogue.focus?.id,
  ).toBe(2);
  expect(
    (await ask('Они пересекаются по эмитентам?', { reply: 'overlap', reference: 'list' })).dialogue.last?.type,
  ).toBe('overlap');
});
test('Опечатка в теме не меняет позицию и не разрешает исправлять тикер', async () => {
  const { ask } = session();
  await ask(pair, list);
  const r = await ask('Что в сосатве второго?', { reply: 'holdings', reference: 'list', position: 2 });
  expect(r.reply.content).toMatch(/Б Баланс[\s\S]*Состав/);
  expect(r.reply.content).not.toContain('Фактические расходы');
});
test('Ложное поле модели не создаёт ошибку при явной цели и сроке', async () => {
  const { ask, generator } = session();
  generator.mockResolvedValueOnce(
    output({
      intent: 'selection',
      reply: 'message',
      goal: 'preserve',
      goal_quote: 'сберечь',
      amount: 120000,
      risk: 'no',
      currency: 'RUB',
      horizon_months: 36,
    }),
  );
  const r = await ask('У меня есть 120 тысяч рублей, хочу сберечь их на три года. Какие фонды посмотреть?');
  expect(r.preferences).toMatchObject({ amount: 120000, goal: 'preserve', horizon_months: 36 });
  expect(r.preferences.risk).toBeUndefined();
  expect(r.reply.content).not.toContain('Не удалось');
});
test('Тема из контракта модели не даёт ей права менять профиль', async () => {
  const { ask, generator } = session();
  await ask(pair, list);
  generator.mockResolvedValueOnce(output({ intent: 'tools', reply: 'holdings', amount: 4000 }));
  const r = await ask('Какие бумаги он покупает?');
  expect(r.preferences).toEqual({});
  expect(r.dialogue.detailsQuestion).toBeUndefined();
  expect(details).not.toHaveBeenCalled();
  const clarified = await ask('Какие бумаги он покупает?', { reply: 'holdings', reference: 'focus' });
  expect(clarified.dialogue.detailsQuestion).toBeDefined();
  expect(
    (await ask('второй', { reply: 'details', reference: 'list', position: 2, metric: 'inherit' })).reply.content,
  ).toContain('Состав');
});
test('Сводка показывает исправленное значение, не подменяя ответ на вопрос о доступе', async () => {
  const { ask } = await selection();
  await ask('7');
  await ask('второе', { intent: 'selection', reply: 'unit', unit: 'money' });
  await ask('Ой, вернее 8%', { intent: 'selection', reply: 'quantity', value: 8, unit: 'percent' });
  const r = await ask('Повтори мои параметры', { intent: 'summary', reply: 'message' });
  expect(r.reply.content).toContain('8%');
  expect(r.dialogue.awaiting).toBe('liquidity');
  expect(r.preferences.risk_loss_currency).toBeUndefined();
});
test('Короткий вопрос о третьем фонде не требует нового выбора инструмента', async () => {
  const { ask, generator } = session();
  await ask('Покажи три фонда денежного рынка', { ...list, count: 3 });
  generator.mockClear();
  expect(
    (await ask('Риски третьего?', { reply: 'details', reference: 'list', position: 3, metric: 'risk' })).reply.content,
  ).toContain('В Баланс');
  expect(
    generator.mock.calls
      .map(([, options]) => options.tools[0].function.name)
      .filter((name) => name !== 'compose_reply'),
  ).toEqual(Array(1).fill('interpret_turn'));
});
test('Отрицание и вопрос о ставке не заменяют сумму допустимой потери', async () => {
  const { ask, generator } = await selection();
  await ask('9');
  await ask('второе', { intent: 'selection', reply: 'unit', unit: 'money' });
  generator.mockResolvedValue(output({ intent: 'selection', reply: 'message', risk_loss_percent: 7 }));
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
  await ask(pair, list);
  const r = await ask('второй', { reply: 'details', reference: 'list', position: 2, metric: 'inherit' });
  expect(r.dialogue.focus?.id).toBe(2);
  expect(r.preferences.risk_loss_amount).toBeUndefined();
  expect((await ask('Вернёмся к подбору', { intent: 'selection', reply: 'resume' })).reply.content).toContain(
    '6 — это проценты',
  );
  expect(
    (await ask('первое', { intent: 'selection', reply: 'unit', unit: 'percent' })).preferences.risk_loss_percent,
  ).toBe(6);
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
  await ask(pair, list);
  await ask('Комиссии первого?', { reply: 'details', reference: 'list', position: 1, metric: 'costs' });
  details.mockResolvedValueOnce(card(1, 0.44));
  const r = await ask('Объясни короче', { reply: 'simplify' });
  expect(r.reply.content).toContain('0,44%');
  expect(r.reply.content).not.toContain('0,1%');
  expect(r.dialogue.focus).not.toHaveProperty('actualFeePercent');
  expect(details).toHaveBeenCalledTimes(2);
});

test('Сохраняем пару и критерий после опечатки, короткого вопроса и уточнения названий', async () => {
  const { ask, generator } = session();
  const names = ['БПИФ  «АТОН – Накопительный в рублях»', 'БПИФ «АК БАРС – Денежный рынок»'];
  catalog.mockResolvedValue([
    ...funds.slice(0, 2).map((f, i) => ({ ...f, name: names[i] })),
    { ...funds[2], name: 'Я Баланс' },
  ]);
  details.mockImplementation(({ id }) => ({ ...card(id), name: names[id - 1] }));
  await ask('Покажи пару фондов денежного рынка', list);
  generator.mockClear();
  for (const q of [
    'У кого из них коммисия пониже?',
    'Так у кого ниже?',
    '"АК БАРС денежный рынок" и "АТОН Накопительный в рублях"',
  ]) {
    const r = await ask(
      q,
      q.startsWith('У') ? compareCosts : { reply: 'clarify_result', reference: 'comparison', metric: 'inherit' },
    );
    expect(r.reply.content).toMatch(/Минимальные фактические расходы у .*АТОН/);
    expect(r.dialogue.frame).toEqual({ operation: 'compare', topics: ['costs'] });
    expect(r.dialogue.last?.ids).toEqual(q.startsWith('"') ? [2, 1] : [1, 2]);
  }
  expect(
    generator.mock.calls
      .map(([, options]) => options.tools[0].function.name)
      .filter((name) => name !== 'compose_reply'),
  ).toEqual(Array(3).fill('interpret_turn'));
});

test('После общего сравнения уточняем показатель и сохраняем пару', async () => {
  const { ask, generator } = session();
  await ask(pair, list);
  await ask('Сравни их', { reply: 'compare', reference: 'list' });
  generator.mockClear();
  expect(
    (await ask('Так у кого ниже?', { reply: 'clarify_result', reference: 'comparison', metric: 'inherit' })).dialogue
      .pending,
  ).toContain('Какой показатель');
  expect(
    (await ask('Расходы', { reply: 'compare', reference: 'comparison', metric: 'costs' })).reply.content,
  ).toContain('Минимальные фактические расходы');
  expect(
    (await ask('«Баланс» и «Б Баланс»', { reply: 'compare', reference: 'named', metric: 'inherit' })).dialogue.pending,
  ).toContain('тикеры');
  const r = await ask('BBBB и AAAA', {
    reply: 'compare',
    reference: 'named',
    first_query: 'BBBB',
    second_query: 'AAAA',
    metric: 'inherit',
  });
  expect(r.dialogue.last?.ids).toEqual([2, 1]);
  expect(r.dialogue.frame?.topics).toEqual(['costs']);
  expect(
    generator.mock.calls
      .map(([, options]) => options.tools[0].function.name)
      .filter((name) => name !== 'compose_reply'),
  ).toEqual(Array(4).fill('interpret_turn'));
});

test('Одинаковые слова не переопределяют выбранную моделью задачу', async () => {
  const { ask, generator } = session();
  await ask(pair, list);
  const text = 'У кого из них расходы ниже?';
  const question = 'Сравнить расходы у обоих показанных фондов?';
  generator
    .mockResolvedValueOnce(output({ intent: 'clarify', reply: 'message' }))
    .mockResolvedValueOnce(output({ text: question }))
    .mockResolvedValueOnce(output({ verdict: 'allow' }));
  const clarification = await ask(text);
  expect(clarification.reply.content).toBe(question);
  expect(details).not.toHaveBeenCalled();
  expect((await ask(text, compareCosts)).reply.content).toContain('Минимальные фактические расходы');
});

test('Модель выбирает направление, приложение пересчитывает максимум после восстановления', async () => {
  const { ask } = session();
  await ask(pair, list);
  const first = await ask('Где содержание дороже?', { ...compareCosts, direction: 'max' });
  expect(first.reply.content).toMatch(/Максимальные фактические расходы у Б Баланс/);
  details.mockResolvedValueOnce(card(1, 0.7));
  const next = await ask('А теперь?', { reply: 'clarify_result', reference: 'comparison', metric: 'inherit' });
  expect(next.reply.content).toMatch(/Максимальные фактические расходы у А Баланс/);
});

test.each([
  { reference: 'list', position: 4 },
  { reference: 'named', first_query: 'AAAA', second_query: 'BBBB' },
  { reference: 'comparison' },
  { reference: 'list', position: 1, second_position: 1 },
])('Непроверенные ссылки не запускают чтение карточек — %j', async (invalid) => {
  const { ask } = session();
  await ask(pair, list);
  const result = await ask('А эти?', { ...compareCosts, ...invalid });
  expect(result.reply.content).toContain('?');
  expect(details).not.toHaveBeenCalled();
});

test('Явный тикер не заменяется показанным списком', async () => {
  const { ask } = session();
  await ask(pair, list);
  await ask('Сравни AAAA и CCCC', compareCosts);
  expect(details).not.toHaveBeenCalled();
});

test('Модель может запросить открытую карточку с темой независимо от фокуса', async () => {
  const { ask } = session();
  await ask(pair, list);
  await ask('Первый', { reply: 'details', reference: 'list', position: 1 });
  details.mockClear();
  const r = await ask('Как дорого обойдётся выход?', { reply: 'details', reference: 'page', metric: 'costs' });
  expect(r.reply.content).toContain('Откройте карточку');
  expect(details).not.toHaveBeenCalled();
});

test('Недопустимый показатель не подменяется знакомыми словами в реплике', async () => {
  const { ask } = session();
  await ask(pair, list);
  const r = await ask('Сравни их расходы', { ...compareCosts, metric: 'invented' });
  expect(r.dialogue.list.map((f) => f.id)).toEqual([1, 2]);
  expect(details).not.toHaveBeenCalled();
});

test('Отдельное уточнение модели связывает позиции только с нужным действием', async () => {
  const { ask, generator } = session();
  await ask('Три примера', { ...list, count: 3 });
  const first = { intent: 'tools', ...compareCosts, position: 1, second_position: 2 };
  generator
    .mockResolvedValueOnce(output(first))
    .mockResolvedValueOnce(output({ quote: 'третий с первым', first: 3, second: 1 }));
  const r = await ask('Второй пока оставим, сопоставь третий с первым по расходам');
  expect(r.dialogue.last).toEqual({ type: 'compare', ids: [3, 1] });
  expect(details.mock.calls.map(([c]) => c.id)).toEqual([3, 1]);
});

test('Придуманная цитата не разрешает читать карточки', async () => {
  const { ask, generator } = session();
  await ask('Три примера', { ...list, count: 3 });
  generator
    .mockResolvedValueOnce(output({ intent: 'tools', ...compareCosts, position: 1, second_position: 2 }))
    .mockResolvedValueOnce(output({ quote: 'несуществующая пара', first: 1, second: 3 }));
  const r = await ask('Сравни первый со вторым');
  expect(details).not.toHaveBeenCalled();
  expect(r.dialogue.list.map((f) => f.id)).toEqual([1, 2, 3]);
});

test('Семь реплик с восстановлением состояния, без выдуманной цели и списка', async () => {
  const { ask, generator } = session();
  const { continuity } = await import('./scenarios');
  const [first, budget, term, show, fees, definition, simple] = continuity[0].questions;
  await ask(first, { intent: 'selection' });
  expect((await ask(budget, { intent: 'selection', amount: 300000 })).preferences).toEqual({
    amount: 300000,
    currency: 'RUB',
  });
  const profile = await ask(term, { intent: 'selection', risk: 'low', horizon_months: 24 });
  expect(profile.preferences).toMatchObject({ horizon_months: 24, risk_preference: 'low' });
  expect(profile.preferences.risk).toBeUndefined();
  expect((await ask(show, { intent: 'selection', reply: 'examples', count: 3 })).reply.content).not.toEqual(
    profile.reply.content,
  );
  expect((await ask(fees, { reply: 'compare', reference: 'list' })).reply.content).toContain('Какие фонды');
  generator.mockResolvedValueOnce(output({ intent: 'lesson', reply: 'explain', topic: 'money_market' }));
  const lesson = await ask(definition);
  expect(lesson.reply.explainedTopic).toBe('money_market');
  expect((await ask(simple, { intent: 'lesson', reply: 'simplify' })).reply.content).not.toBe(lesson.reply.content);
  expect(catalog).not.toHaveBeenCalled();
  expect(details).not.toHaveBeenCalled();
});
test('Последнее объяснение важнее старого списка, объекты остаются доступны', async () => {
  const { ask } = session();
  await ask(pair, list);
  const explanation = await ask('Расскажи о фондах денежного рынка', {
    intent: 'lesson',
    reply: 'explain',
    topic: 'money_market',
  });
  const simple = await ask('Можно доступнее?', { reply: 'simplify', reference: 'list', metric: 'holdings' });
  expect(simple.reply.explainedTopic).toBe('money_market');
  expect(simple.reply.content).not.toEqual(explanation.reply.content);
  expect(simple.dialogue.list).toHaveLength(2);
  expect(details).not.toHaveBeenCalled();
  expect((await ask('У какого расходы ниже?', { ...compareCosts, direction: 'min' })).dialogue.frame?.direction).toBe(
    'min',
  );
});
test('Цель, придуманная вместе с суммой, не записывается', async () => {
  const { ask } = session();
  const result = await ask('У меня есть 300 тысяч рублей', { intent: 'selection', goal: 'growth', amount: 300000 });
  expect(result.preferences).toEqual({ amount: 300000, currency: 'RUB' });
});
test('Модель подтверждает смысл процента до замены денежного ограничения', async () => {
  const { ask, generator } = await selection();
  await ask('5');
  await ask('второе', { intent: 'selection', reply: 'unit', unit: 'money' });
  generator.mockResolvedValueOnce(output({ intent: 'clarify', reply: 'message' }));
  expect((await ask('А ставка 7%?')).preferences.risk_loss_amount).toBe(5);
  generator.mockResolvedValueOnce(output({ intent: 'selection', reply: 'quantity', value: 7, unit: 'percent' }));
  const answer = await ask('Поправлюсь, я про 7%');
  expect(answer.preferences.risk_loss_percent).toBe(7);
  expect(answer.preferences.risk_loss_amount).toBeUndefined();
});
