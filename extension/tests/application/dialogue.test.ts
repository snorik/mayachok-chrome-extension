import '../fixtures/decisions';
import { splitFundLinks } from '../../src/panel/trusted-links';
import { Evidence } from '../../src/application/evidence';
import { beforeEach, expect, test, vi } from 'vitest';
import { toolQuestion as answerQuestion } from '../fixtures/semantic';
import { advance, emptyDialogue, restoreDialogue } from '../../src/dialogue/state';
import { makeFund, makeDetails } from '../fixtures/fund';
import { serializeCall } from '../../src/llm/panel-adapter';
import type { ChatMessage } from '../../src/application/context';
import { GROUPS } from '../../src/dialogue/intent';

const funds = ['Альфа', 'Бета', 'Вега'].map((name, i) =>
  makeFund({
    name,
    id: i + 1,
    ticker: ['AAAA', 'BBBB', 'CCCC'][i],
    group: GROUPS.money_rub,
    return1y: 1,
    returnsAsOf: '2025-01-01',
  }),
);
const { catalog, details } = vi.hoisted(() => ({ catalog: vi.fn(), details: vi.fn() }));
vi.mock('../../src/browser/site-operation', () => ({ readSite: (fn: Function) => fn({ ensureSite: async () => {} }) }));
vi.mock('../../src/browser/catalog', () => ({ fetchCatalog: catalog }));
vi.mock('../../src/browser/fund-details', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchFundDetails: details,
}));
beforeEach(() => {
  vi.clearAllMocks();
  catalog.mockResolvedValue([...funds].reverse());
  details.mockImplementation(({ id }) => {
    const d = makeDetails(id, funds[id - 1].name);
    d.holdings.asOf = '2025-03-31';
    d.holdings.coveragePercent = 61;
    return d;
  });
});
function chat() {
  let dialogue = advance(emptyDialogue(), 'search', funds, [], null);
  let messages: ChatMessage[] = [];
  const generator = vi.fn();
  async function ask(
    question: string,
    steps: [string, string, string?][] = [],
    page = 1,
    meaning: Record<string, unknown> = {},
  ) {
    const actions = steps.map(([action, target, evidence = question]) => ({ action, target, evidence }));
    generator.mockResolvedValue([{ generated_text: [{ content: JSON.stringify({ actions }) }] }]);
    messages.push({ role: 'user', content: question });
    const result = await answerQuestion(
      {
        question,
        dialogue,
        suggestionFunds: dialogue.list,
        messages,
        preferences: {},
        siteUrl: funds[page - 1].url,
        conditional: null,
        confirmed: false,
        pendingBefore: null,
        pendingFundResearch: null,
        researchFollowup: false,
        generator,
        setWork: vi.fn(),
        requireSite: async () => {},
      },
      { reply: steps.length ? 'plan' : 'message', ...meaning },
    );
    dialogue = result.dialogue;
    messages.push(result.reply);
    return result.reply.content;
  }
  return {
    ask,
    generator,
    get reply() {
      return messages.at(-1)!;
    },
    get state() {
      return dialogue;
    },
    reopen() {
      dialogue = restoreDialogue(JSON.parse(JSON.stringify(dialogue)));
      messages = [];
    },
    intro(text: string) {
      messages.push({ role: 'assistant', content: text });
    },
  };
}
test('Исключение, исправление, закрытие, перестановка каталога и исчезновение позиции', async () => {
  const c = chat();
  expect(
    await c.ask('Убери второй, а первый оставь', [
      ['exclude', 'second', 'Убери второй'],
      ['keep', 'first', 'первый оставь'],
    ]),
  ).toContain('Бета');
  expect(c.state.list.map((f) => f.id)).toEqual([1, 3]);
  expect(await c.ask('Разбери не второй, а первый', [['details', 'first', 'Разбери не второй, а первый']])).toContain(
    'Альфа',
  );
  c.reopen();
  expect(await c.ask('Вернёмся ко второму', [['details', 'second']])).toContain('Вега');
  expect(c.state.focus?.id).toBe(3);
  expect(c.state.excluded).toEqual([2]);
  catalog.mockResolvedValueOnce(funds.slice(0, 2));
  expect(await c.ask('А второй?', [['details', 'second']])).toContain('больше нет');
  expect(details.mock.calls.map(([p]) => p.id)).toEqual([1, 3]);
  expect(c.state.list.map((f) => f.id)).toEqual([1, 3]);
});
test('Короткие вопросы продолжают разбор после смены страницы, явная ссылка меняет фонд', async () => {
  const c = chat();
  await c.ask('Разбери второй', [['details', 'second']]);
  for (const q of ['Риски?', 'Какие у него риски?'])
    expect(await c.ask(q, [['details', 'focus']], 3)).toContain('Бета');
  const text = await c.ask('Есть ли золото в составе этого фонда?', [['details', 'focus']], 1, { metric: 'gold' });
  expect(text).toMatch(/Бета[\s\S]*не доказывает[\s\S]*2025-03-31[\s\S]*61%/);
  expect(text).not.toContain('в названиях и метках');
  expect(await c.ask('А какие риски у фонда на открытой странице?', [['details', 'page']])).toContain('Альфа');
  expect(details.mock.calls.map(([p]) => p.id)).toEqual([2, 2, 2, 2, 1]);
});
test('Запреты, неоднозначность и неверная цитата не запускают инструменты', async () => {
  const c = chat();
  await c.ask('Не сравнивай их', [['compare', 'all']]);
  expect(await c.ask('Сравни оба', [['compare', 'pair']])).toContain('Какие два');
  await c.ask('Убери второй, а первый оставь', [['exclude', 'first', 'первый оставь']]);
  await c.ask('Не убирай второй', [['exclude', 'second', 'убирай второй']]);
  await c.ask('Риски?', [['details', 'page', 'со страницы']]);
  expect(catalog).not.toHaveBeenCalled();
  expect(details).not.toHaveBeenCalled();
  expect(c.state.excluded).toEqual([]);
  expect(c.state.list.map((f) => f.id)).toEqual([1, 2, 3]);
});
test.each(['Сопоставил фонды', 'Различия по расходам'])('Продолжение сравнения после «%s»', async (intro) => {
  const c = chat();
  await c.ask('Сравни второй и первый', [
    ['compare', 'second'],
    ['compare', 'first'],
  ]);
  c.intro(intro);
  const text = await c.ask('Чем отличается первый?', [['compare', 'first']]);
  expect(text.indexOf('Бета')).toBeLessThan(text.indexOf('Альфа'));
  expect(c.state.last).toEqual({ type: 'compare', ids: [2, 1] });
  expect(details.mock.calls.map(([p]) => p.id)).toEqual([2, 1, 2, 1]);
});
test('Уточнение инструментом, затем смена темы на конкретный тикер', async () => {
  const c = chat();
  expect(await c.ask('100000 рублей куда вложить?')).toContain('?');
  expect(c.generator).toHaveBeenCalledOnce();
  c.generator.mockClear();
  c.generator.mockResolvedValueOnce([
    { generated_text: [{ content: serializeCall('get_fund_details', { query: 'BBBB' }) }] },
  ]);
  expect(await c.ask('Какие расходы у BBBB?')).toContain('Бета');
  expect(c.state.pending).toBeNull();
  expect(c.generator).toHaveBeenCalledTimes(1);
});
test('Расчёт и поиск похожих привязаны к предмету обсуждения', async () => {
  const c = chat();
  await c.ask('Разбери второй', [['details', 'second']]);
  expect(
    await c.ask('Как в прошлом менялись бы 100 тысяч рублей за три месяца?', [['calculate', 'focus']], 3),
  ).toContain('Бета');
  expect(c.state.last).toEqual({ type: 'calculate', ids: [2] });
  expect(await c.ask('Найди похожие и сравни первые два', [['similar', 'focus']], 1)).toContain(
    'Альтернативы для Бета',
  );
  expect(c.state.last).toEqual({ type: 'compare', ids: [1, 3] });
});
test('Конфликт ссылок, запрет и подмена объекта в многошаговом плане', async () => {
  const c = chat();
  await c.ask('Сравни его с первым', [['compare', 'first']]);
  await c.ask('Риски второго на открытой странице?', [['clarify', 'none']]);
  await c.ask('Убери второй, а первый оставь', [
    ['exclude', 'first', 'Убери второй'],
    ['keep', 'second', 'первый оставь'],
  ]);
  await c.ask('Не нужно исключать второй', [['exclude', 'second', 'исключать второй']]);
  expect(catalog).not.toHaveBeenCalled();
  expect(details).not.toHaveBeenCalled();
  expect(c.state.excluded).toEqual([]);
});
test('Ошибка второго вызова отклоняет весь план до первого запроса', async () => {
  const c = chat();
  const content =
    serializeCall('get_fund_details', { query: 'BBBB' }) +
    serializeCall('compare_named_funds', { first_query: 'BBBB', second_query: 'CCCC' });
  c.generator.mockResolvedValueOnce([{ generated_text: [{ content }] }]);
  const text = 'Какие именно фонды сравнить между собой?';
  c.generator
    .mockResolvedValueOnce([{ generated_text: [{ content: JSON.stringify({ text }) }] }])
    .mockResolvedValueOnce([{ generated_text: [{ content: JSON.stringify({ verdict: 'allow' }) }] }]);
  expect(await c.ask('Разбери BBBB и сравни с AAAA')).toBe(text);
  expect(catalog).not.toHaveBeenCalled();
  expect(details).not.toHaveBeenCalled();
});
test('Панель передаёт ограниченную схему локальной модели и проверяет её единственный ответ', async () => {
  const { generatePanelCall } = await import('../../src/llm/panel-adapter');
  const create = vi.fn().mockResolvedValue({
    choices: [
      {
        finish_reason: 'stop',
        message: {
          content: JSON.stringify({
            actions: [{ action: 'details', target: 'third', evidence: 'Разбери третий вариант из списка' }],
          }),
        },
      },
    ],
  });
  const c = chat();
  c.generator.mockImplementationOnce((messages, options) =>
    generatePanelCall({ chat: { completions: { create } } }, messages, options),
  );
  expect(await c.ask('Разбери третий вариант из списка', [], 1, { reply: 'plan' })).toContain('Вега');
  expect(create).toHaveBeenCalledTimes(1);
  expect(JSON.parse(create.mock.calls[0][0].response_format.schema).properties.actions.items.required).toEqual([
    'action',
    'target',
    'evidence',
  ]);
});

test('Параллельные чтения используют один снимок только до конца реплики', async () => {
  const request = { ensureSite: vi.fn(async () => {}), id: 1 };
  const first = new Evidence();
  await Promise.all([first.catalog(request), first.catalog(request), first.details(request), first.details(request)]);
  expect(catalog).toHaveBeenCalledTimes(1);
  expect(details).toHaveBeenCalledTimes(1);
  const second = new Evidence();
  await second.catalog(request);
  await second.details(request);
  expect(catalog).toHaveBeenCalledTimes(2);
  expect(details).toHaveBeenCalledTimes(2);
  request.ensureSite.mockRejectedValueOnce(Error('Сменили вкладку'));
  await expect(second.details(request)).rejects.toThrow('Сменили вкладку');
});

async function askExpenses() {
  const c = chat();
  const candidates = [
    makeFund({ id: 1, name: 'А Ликвидность Юань', ticker: 'CNYM' }),
    makeFund({ id: 2, name: 'БПИФ «Ликвидность»', ticker: 'LQDT', isin: 'RU0000000002' }),
  ];
  catalog.mockResolvedValue(candidates);
  c.generator.mockResolvedValueOnce([
    { generated_text: [{ content: serializeCall('get_fund_details', { query: 'Ликвидность' }) }] },
  ]);
  const question = 'Какие расходы у фонда «Ликвидность»?';
  expect(await c.ask(question, [], 1, { reply: 'details', reference: 'new', metric: 'costs' })).toContain(
    'Нашлось несколько фондов',
  );
  expect(c.state.detailsQuestion).toBe(question);
  expect(splitFundLinks(c.reply.content, c.reply.links).flatMap((p) => (p.href ? [p.href] : []))).toEqual(
    candidates.map((f) => f.url),
  );
  expect(c.reply.persistentContent).toContain('LQDT');
  expect(c.reply.persistentContent).not.toContain('https://');
  return { c, candidates };
}
test('Смена темы снимает выбор фонда', async () => {
  const { c } = await askExpenses();
  c.generator.mockResolvedValueOnce([
    { generated_text: [{ content: serializeCall('explain_fund_term', { topic: 'pif' }) }] },
  ]);
  expect(await c.ask('Что такое ПИФ?')).toContain('Паевой инвестиционный фонд');
  expect(c.state.detailsQuestion).toBeUndefined();
  expect(details).not.toHaveBeenCalled();
});
test('Исчезнувший кандидат не подменяется другим фондом', async () => {
  const { c, candidates } = await askExpenses();
  catalog.mockResolvedValue([candidates[0]]);
  expect(await c.ask('LQDT', [], 1, { reply: 'details', reference: 'named' })).toContain('изменились');
  expect(details).not.toHaveBeenCalled();
});
test.each(['LQDT', 'второй вариант', 'последний', '2', 'RU0000000002', 'БПИФ «Ликвидность»'])(
  'Выбор %s продолжает вопрос о расходах',
  async (choice) => {
    const { c, candidates } = await askExpenses();
    c.reopen();
    catalog.mockResolvedValue([...candidates].reverse());
    c.generator.mockClear();
    expect(await c.ask('вот этот', [], 1, { reply: 'ambiguous' })).toContain('LQDT');
    expect(details).not.toHaveBeenCalled();
    expect(await c.ask(choice, [], 1, { reply: 'details', reference: 'list', position: 2 })).toContain(
      'Фактические расходы',
    );
    expect(c.state.focus?.id).toBe(2);
    expect(c.state.detailsQuestion).toBeUndefined();
    expect(c.generator).not.toHaveBeenCalled();
  },
);
