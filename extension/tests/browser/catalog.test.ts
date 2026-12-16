import { test, vi, afterEach } from 'vitest';
import assert from 'node:assert/strict';
afterEach(() => {
  vi.unstubAllGlobals();
});
import { fetchCatalog } from '../../src/browser/catalog.ts';

test('catalog', async () => {
  const record = (id: number, fields = {}) => ({ id, full_name: `Фонд ${id}`, ...fields });
  const page = (current: number, data: unknown[]) => ({
    current_page: current,
    last_page: 2,
    per_page: 1,
    total: 2,
    data,
  });
  const initial = {
    component: 'funds/index',
    version: 'v1',
    props: {
      funds: page(1, [
        record(1, {
          fund_type: 'Денежный рынок',
          management_company: 'УК Пример',
          return_1y: 0.1,
          return_2y: 0.25,
          returns_as_of: '2026-12-07',
        }),
      ]),
    },
  };
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString(text: string) {
        return { querySelector: () => ({ textContent: text }) };
      }
    },
  );
  const response = (value: unknown) => Response.json(value);
  const createFetch = (second: unknown) => async (url: string) =>
    url.endsWith('/funds') ? response(initial) : response(second);
  const second = { component: 'funds/index', version: 'v1', props: { funds: page(2, [record(2)]) } };
  let checks = 0;
  const result = await fetchCatalog({
    fetchPage: createFetch(second),
    ensureSite: async () => {
      checks++;
    },
  });
  assert.equal(result.length, 2);
  assert.equal(result[0].type, 'Денежный рынок');
  assert.equal(result[1].type, null);
  assert.equal(result[0].returnsAsOf, '2026-12-07');
  assert.equal(result[0].return2y, 0.25);
  assert.equal(result[0].return3y, null);
  assert.equal(result[0].manager, 'УК Пример');
  assert.equal(result[0].sourceFields.return_2y, 0.25);
  assert.equal(result[1].limitFeePercent, null);
  assert.equal(result[1].return1y, null);
  assert.equal(result[1].ratingAsOf, null);
  assert.equal(result[1].url, 'https://finmayak.com/funds/2');
  const invalidDates = {
    ...second,
    props: {
      funds: page(2, [
        record(2, { returns_as_of: '2026-02-30', rating_as_of: '2026-99-99', rules_date: '2026-13-01' }),
      ]),
    },
  };
  const withInvalidDates = await fetchCatalog({ fetchPage: createFetch(invalidDates), ensureSite: async () => {} });
  assert.equal(withInvalidDates[1].returnsAsOf, null);
  assert.equal(withInvalidDates[1].ratingAsOf, null);
  assert.equal(withInvalidDates[1].rulesDate, null);
  assert.equal(checks, 3);
  await assert.rejects(
    () => fetchCatalog({ fetchPage: createFetch({ ...second, version: 'v2' }), ensureSite: async () => {} }),
    /изменился/,
  );
  await assert.rejects(
    () =>
      fetchCatalog({
        fetchPage: createFetch({ ...second, props: { funds: page(2, [record(1)]) } }),
        ensureSite: async () => {},
      }),
    /Некорректные/,
  );
  await assert.rejects(
    () =>
      fetchCatalog({
        fetchPage: createFetch({ ...second, props: { funds: page(2, []) } }),
        ensureSite: async () => {},
      }),
    /изменился/,
  );
  await assert.rejects(
    () => fetchCatalog({ fetchPage: async () => new Response(null, { status: 500 }), ensureSite: async () => {} }),
    /недоступен/,
  );
  await assert.rejects(
    () =>
      fetchCatalog({
        fetchPage: async () => {
          throw new TypeError('Failed to fetch');
        },
        ensureSite: async () => {},
      }),
    /Проверьте подключение/,
  );
  await assert.rejects(
    () =>
      fetchCatalog({
        fetchPage: async (url) => {
          if (url.endsWith('/funds')) return response(initial);
          throw new TypeError('Failed to fetch');
        },
        ensureSite: async () => {},
      }),
    /Проверьте подключение/,
  );
  await assert.rejects(
    () =>
      fetchCatalog({
        fetchPage: createFetch(second),
        ensureSite: async () => {
          throw new Error('Сайт не открыт');
        },
      }),
    /Сайт не открыт/,
  );
});
