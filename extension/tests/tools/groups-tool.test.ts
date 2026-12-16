import { test, expect, vi } from 'vitest';
import {
  normalizeGroupsPage,
  validateGroupsCall,
  fetchFundGroups,
  describeFundGroups,
} from '../../src/tools/groups-tool.ts';
import { splitFundLinks } from '../../src/panel/trusted-links.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';

const page = () => ({
  component: 'groups/index',
  props: {
    ratingAsOf: '2026-11-30',
    categories: [
      {
        title: 'Денежный рынок',
        slug: 'denezhnyj-rynok',
        total: 29,
        rated: 0,
        children: [{ title: 'Рубли', slug: 'rubli', total: 25, rated: 0 }],
      },
    ],
  },
});
test('группы принимают только проверенные данные и прямой запрос', () => {
  expect(normalizeGroupsPage(page()).categories[0].children[0].total).toBe(25);
  expect(() => validateGroupsCall({}, 'Покажи категории фондов')).not.toThrow();
  expect(() => validateGroupsCall({}, 'Какие расходы у LQDT?')).toThrow();
  expect(parseToolCall('<tool_call><function=get_fund_groups></function></tool_call>').params).toEqual({});
  const invalid = page();
  invalid.props.categories[0].slug = '../funds/1';
  expect(() => normalizeGroupsPage(invalid)).toThrow();
});
test('активируется только ссылка из страницы, а дата относится к рейтингу', async () => {
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return {
          querySelector: () => ({ textContent: JSON.stringify(page()) }),
          querySelectorAll: (selector: string) => (selector.includes('/groups/rubli') ? [{}] : []),
        };
      }
    },
  );
  try {
    const data = await fetchFundGroups({
      ensureSite: async () => {},
      fetchPage: async (url, opts) => {
        expect(opts.cache).toBe('no-store');
        return Object.defineProperty(new Response(''), 'url', { value: url });
      },
    });
    expect(data.categories[0].url).toBeNull();
    expect(data.categories[0].children[0].url).toBe('https://finmayak.com/groups/rubli');
    expect(describeFundGroups(data)).toContain('отдельная дата числа фондов не указана');
    expect(
      splitFundLinks('https://finmayak.com/groups/rubli https://finmayak.com/groups/not-seen', [
        data.categories[0].children[0].url ?? '',
      ]).filter((part) => part.href),
    ).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
