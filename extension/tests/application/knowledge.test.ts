import '../fixtures/decisions';
import { chooseToolNames } from '../../../experiments/webllm-mv3/tool-router';
// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest';
import { generatePanelCall } from '../../src/llm/panel-adapter';
import { toolQuestion as answerQuestion } from '../fixtures/semantic';
import { knowledgeReport } from '../../src/tools/knowledge';
import { splitFundLinks } from '../../src/panel/trusted-links';
import type { ChatMessage } from '../../src/application/context';
import type { CompletionRequest } from '../../src/llm/types';

const fetchPage = vi.hoisted(() => vi.fn());
vi.mock('../../src/browser/site-operation', () => ({
  readSite: (fn: Function) => fn({ fetchPage, ensureSite: async () => {} }),
}));
const base = 'https://finmayak.com/learn';
const props = {
  articles: [
    { slug: 'pif-i-bpif', title: 'Паевые фонды', description: 'Как устроены паи' },
    { slug: 'fondy-zolota', title: 'Фонды золота', description: 'Особенности фондов золота' },
    { slug: 'vyplaty', title: 'Выплаты дохода ПИФ', description: 'Как они влияют на результат' },
  ],
  faq: [{ articleSlug: 'pif-i-bpif', question: 'Кто управляет активами?', answer: 'Управляющая компания.' }],
};

function session() {
  const messages: ChatMessage[] = [];
  const create = vi.fn(async (_input: CompletionRequest) => ({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(responses.shift()) } }],
  }));
  const responses: unknown[] = [];
  const generator = vi.fn((prompt, options) =>
    generatePanelCall({ chat: { completions: { create } } }, prompt, options, { choose: chooseToolNames }),
  );
  async function ask(question: string, ...results: unknown[]) {
    responses.push(...results);
    messages.push({ role: 'user', content: question });
    const result = await answerQuestion(
      {
        question,
        messages,
        preferences: {},
        suggestionFunds: [],
        siteUrl: 'https://finmayak.com/',
        conditional: null,
        confirmed: false,
        pendingBefore: null,
        pendingFundResearch: null,
        researchFollowup: false,
        generator: generator as import('../../src/application/context').QuestionContext['generator'],
        requireSite: async () => {},
        setWork: vi.fn(),
      },
      { reply: results[0] && typeof results[0] === 'object' && 'actions' in results[0] ? 'plan' : 'message' },
    );
    expect(result.preferences).toEqual({});
    messages.push(result.reply);
    return result.reply;
  }
  return { ask, create };
}

test('Модель выбирает объяснение по смыслу и получает историю следующего вопроса', async () => {
  const { ask, create } = session();
  const name = 'explain_fund_term';
  const explain = (topic: string) => ({ topic });
  const first = 'А фонд это вообще что за штука?';
  expect((await ask(first, { tools: [name] }, explain('pif'))).content).toContain('Паевой инвестиционный фонд');
  expect((await ask('А я могу там потерять деньги?', { tools: [name] }, explain('risk'))).content).toContain(
    'возможен убыток',
  );
  expect(create.mock.calls[2][0].messages.at(-1)?.content).toContain(first);
  expect(
    (
      await ask(
        'С чего здесь лучше начать?',
        { tools: ['get_assistant_capabilities'] },
        { text: 'Напишите «Сравни первые два фонда по расходам».' },
        { verdict: 'allow' },
      )
    ).content,
  ).toContain('Сравни первые два');
});
test('Статья и справка через оба маршрута, на сайт уходит только адрес базы знаний', async () => {
  const { ask } = session();
  fetchPage.mockImplementation(async () =>
    Object.defineProperty(
      new Response(
        '<script data-page type="application/json">' +
          JSON.stringify({ component: 'learn/index', props }) +
          '</script>',
      ),
      'url',
      { value: base },
    ),
  );
  const question = 'Найди статью про фонды золота';
  const reply = await ask(question, { actions: [{ action: 'search_knowledge', target: 'none', evidence: question }] });
  const url = base + '/fondy-zolota';
  expect(splitFundLinks(reply.content, reply.links)).toContainEqual({ text: url, href: url });
  expect((await ask('Кто управляет активами?', { tools: ['search_knowledge'] })).content).toContain(
    'Управляющая компания.',
  );
  expect(fetchPage).toHaveBeenCalledTimes(2);
  for (const [address, options] of fetchPage.mock.calls) {
    expect(address).toBe(base);
    expect(options.body).toBeUndefined();
    expect(options.credentials).toBe('omit');
  }
});
test('Нет совпадения, неизвестный адрес и посторонняя ссылка', () => {
  expect(knowledgeReport('Как устроены выплаты?', props).links).toEqual([base + '/vyplaty']);
  expect(
    knowledgeReport('астрономия', {
      ...props,
      faq: [{ articleSlug: 'pif-i-bpif', question: 'астрономия', answer: 'https://example.org' }],
    }).links,
  ).toEqual([base]);
  expect(() => knowledgeReport('пай', { articles: [{ ...props.articles[0], slug: '../x' }] })).toThrow();
});
