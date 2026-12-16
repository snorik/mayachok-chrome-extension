import { makeFund } from '../fixtures/fund';
import { test, expect, vi } from 'vitest';
import { resolveCompany, normalizeCompanyPage, describeCompany, fetchCompany } from '../../src/tools/company-tool.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';
import { splitFundLinks } from '../../src/panel/trusted-links.ts';
const catalog = [
  { managerId: 8, manager: 'УК Пример' },
  { managerId: 8, manager: 'УК Пример' },
  { managerId: 9, manager: 'Другая УК' },
].map(makeFund);
const page = () => ({
  component: 'companies/show',
  props: {
    company: { id: 8, name: 'УК Пример' },
    ratingAsOf: '2026-11-30',
    summary: { funds_total: 2, funds_rated: 1, aum_bln: 3.5 },
    funds: [{ id: 143, full_name: 'Фонд' }],
  },
});
test('компания берётся только из полного каталога и слов пользователя', () => {
  expect(resolveCompany(catalog, 'Пример', 'Расскажи об УК Пример').company?.id).toBe(8);
  expect(() => resolveCompany(catalog, 'Пример', 'Расскажи об УК Другая')).toThrow();
  expect(() => resolveCompany(catalog, 'Пример', 'Купи Пример')).toThrow();
  expect(resolveCompany(catalog, 'УК', 'Расскажи про УК').company).toBeNull();
  expect(
    parseToolCall('<tool_call><function=get_company_details><parameter=query>Пример</parameter></function></tool_call>')
      .params,
  ).toMatchObject({ query: 'Пример' });
});
test('карточка проверяет идентичность, неполноту и источник', async () => {
  const d = normalizeCompanyPage(page(), 8);
  expect(describeCompany(d)).toContain('список может быть неполным');
  expect(describeCompany(d)).toContain('дата СЧА не указана');
  expect(splitFundLinks(d.url, [d.url])[0].href).toBe(d.url);
  expect(() => normalizeCompanyPage(page(), 9)).toThrow();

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
    expect(
      (
        await fetchCompany({
          id: 8,
          ensureSite: async () => {
            checks++;
          },
          fetchPage: async (url, opts) => {
            expect(opts.cache).toBe('no-store');
            return Object.defineProperty(new Response(''), 'url', { value: url });
          },
        })
      ).funds.length,
    ).toBe(1);
    expect(checks).toBe(2);
    await expect(
      fetchCompany({
        id: 8,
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
