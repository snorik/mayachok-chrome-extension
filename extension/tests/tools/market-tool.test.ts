import { test, expect, vi } from 'vitest';
import { normalizeMarketPage, validateMarketCall, describeMarket, fetchMarket } from '../../src/tools/market-tool.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';

const page = () => ({
  component: 'market/index',
  props: {
    asOf: '2026-11-30',
    navHistory: { asOf: '2026-12-10', totalBn: 4907.2 },
    marketMap: { nodes: [{ label: 'Денежный рынок', navBn: 2489.3, count: 29 }] },
    fees: {
      marketTer: 1.2,
      marketTerThrough: '2026-10',
      rows: [
        { level: 'class', label: 'Акции', count: 109, actualTerMedian: 2.92, declaredMedian: 3.05 },
        { level: 'group', label: 'Группа', count: 3, actualTerMedian: 5 },
      ],
    },
  },
});

test('витрина сохраняет отдельные даты и только классы', () => {
  const data = normalizeMarketPage(page());
  expect(data.sizeAsOf).toBe('2026-12-10');
  expect(data.feesThrough).toBe('2026-10');
  expect(data.rows).toHaveLength(1);
  expect(describeMarket(data, 'size')).toContain('4 907,2 млрд ₽');
  expect(describeMarket(data, 'size')).toContain('Денежный рынок: 2 489,3 млрд ₽, фондов: 29');
  expect(describeMarket(data, 'fees')).toContain('Акции: 2,92%');
  expect(describeMarket(data, 'fees')).toContain('не обязательно равно');
  expect(() => normalizeMarketPage({ ...page(), component: 'funds/index' })).toThrow();
});

test('модель не может запустить неподтверждённую тему рынка', () => {
  expect(validateMarketCall({ topic: 'fees' }, 'Какие расходы на рынке фондов?').topic).toBe('fees');
  expect(validateMarketCall({ topic: 'size' }, 'Какой размер рынка фондов?').topic).toBe('size');
  expect(() => validateMarketCall({ topic: 'fees' }, 'Какие расходы у LQDT?')).toThrow();
  expect(() => validateMarketCall({ topic: 'fees' }, 'Какой размер рынка фондов?')).toThrow();
  expect(
    parseToolCall('<tool_call><function=get_market_summary><parameter=topic>fees</parameter></function></tool_call>')
      .params,
  ).toMatchObject({ topic: 'fees' });
});

test('запрос требует свежую страницу и повторно проверяет вкладку', async () => {
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return { querySelector: () => ({ textContent: JSON.stringify(page()) }) };
      }
    },
  );
  let checks = 0;
  try {
    const data = await fetchMarket({
      ensureSite: async () => {
        checks++;
      },
      fetchPage: async (url, opts) => {
        expect(url).toBe('https://finmayak.com/market');
        expect(opts.cache).toBe('no-store');
        return Object.defineProperty(new Response(''), 'url', { value: url });
      },
    });
    expect(data.totalBn).toBe(4907.2);
    expect(checks).toBe(2);
    await expect(
      fetchMarket({
        ensureSite: async () => {},
        fetchPage: async () => {
          throw Error('offline');
        },
      }),
    ).rejects.toThrow('недоступны');
  } finally {
    vi.unstubAllGlobals();
  }
});
