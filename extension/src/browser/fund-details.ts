import { isRecord as record } from '../validation';
import type { SiteRequest } from './site-operation';
export type FundDetails = ReturnType<typeof normalizeFundDetails> & { sections?: string[] };
export type AnalyticsWindows = Record<string, Record<string, number | boolean | null>>;
// Внутренний контракт funds/show; результат живёт только в текущей операции.
const ORIGIN = 'https://finmayak.com';
const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const string = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const date = (v: unknown) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const parsed = new Date(v);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === v ? v : null;
};
const boolean = (v: unknown) => (typeof v === 'boolean' ? v : null);
const rows = (v: unknown): unknown[] => (v == null ? [] : Array.isArray(v) ? v : fail());
function analytics(value: unknown) {
  if (value == null) return null;
  if (!record(value) || !record(value.windows)) fail();
  const windows: AnalyticsWindows = {};
  for (const [months, window] of Object.entries(value.windows)) {
    if (!/^[1-9]\d*$/.test(months) || !Number.isSafeInteger(Number(months)) || !record(window)) fail();
    const normalized: Record<string, number | boolean | null> = {};
    for (const key of [
      'ear',
      'volatility',
      'sharpe',
      'max_drawdown',
      'alpha',
      'beta',
      'r_squared',
      'tev',
      'benchmark_months',
    ])
      normalized[key] = number(window[key]);
    normalized.capm_caveat = boolean(window.capm_caveat);
    windows[months] = normalized;
  }
  return { benchmarkKey: string(value.benchmark_key), benchmarkLabel: string(value.benchmark_label), windows };
}
function fail(): never {
  throw new Error('Формат подробностей фонда изменился.');
}

export function normalizeFundDetails(page: unknown, id: number) {
  if (!record(page) || !record(page.props) || !record(page.props.fund)) fail();
  const p = page?.props,
    f = page.props.fund;
  if (page?.component !== 'funds/show' || !Number.isSafeInteger(id) || id <= 0 || f?.id !== id || !string(f.full_name))
    fail();
  const url = `${ORIGIN}/funds/${id}`;
  const fact = <T>(value: T, asOf: string | null = null) => ({ value, asOf, source: url });
  const months = new Set<string>();
  const monthlySeries = rows(p.monthlySeries)
    .map((r) => {
      if (!record(r) || typeof r.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(r.month) || months.has(r.month))
        fail();
      months.add(r.month);
      if (r.fund != null && (typeof r.fund !== 'number' || !Number.isFinite(r.fund) || r.fund < -1)) fail();
      return {
        month: r.month,
        fund: number(r.fund),
        benchmark: number(r.benchmark),
        riskFree: number(r.risk_free),
        peer: number(r.peer),
        source: url,
      };
    })
    .sort((a, b) => a.month.localeCompare(b.month));
  const h = p.holdings;
  if (h != null && !record(h)) fail();
  if (p.latestNav != null && !record(p.latestNav)) fail();
  const latestNav =
    p.latestNav == null
      ? null
      : {
          asOf: date(p.latestNav.as_of_date),
          unitPrice: number(p.latestNav.unit_price),
          nav: number(p.latestNav.nav),
          upstreamSource: string(p.latestNav.source),
          source: url,
        };
  const priceHistory = rows(p.priceHistory).map((row) => {
    if (!record(row)) fail();
    return {
      asOf: date(row.as_of_date),
      price: number(row.price),
      nav: number(row.nav),
      upstreamSource: string(row.source),
      source: url,
    };
  });
  const flowMonths = new Set<string>();
  const flows = rows(p.flows)
    .map((row) => {
      if (
        !record(row) ||
        typeof row.month !== 'string' ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month) ||
        flowMonths.has(row.month)
      )
        fail();
      flowMonths.add(row.month);
      return { month: row.month, rub: number(row.flow), source: url };
    })
    .sort((a, b) => a.month.localeCompare(b.month));
  const normalizeRating = (row: unknown, division: string) => {
    if (!record(row)) fail();
    const stars = number(row.stars_overall);
    if (stars !== null && (!Number.isInteger(stars) || stars < 1 || stars > 5)) fail();
    return {
      asOf: date(row.as_of_date),
      group: string(row.rating_group),
      stars,
      division,
      priceSource: string(row.price_source),
      source: url,
    };
  };
  const ratings = [
    ...rows(p.ratings).map((row) => normalizeRating(row, 'main')),
    ...rows(p.youngRatings).map((row) => normalizeRating(row, 'young')),
  ];
  const coverage = number(h?.coverage);
  if (coverage !== null && (coverage < 0 || coverage > 100)) fail();
  return {
    id,
    name: String(f.full_name),
    type: string(f.fund_type),
    group: string(f.rating_group),
    url,
    strategy: fact(string(f.strategy_type), date(f.rules_date)),
    benchmark: fact(string(f.benchmark), date(f.rules_date)),
    returns: rows(f.returns).map((r) => {
      if (!record(r)) fail();
      return {
        period: string(r.period),
        startDate: date(r.start_date),
        asOf: date(r.as_of_date),
        fraction: number(r.return_fraction),
        priceSource: string(r.price_source),
        source: url,
      };
    }),
    monthlySeries,
    monthlyBenchmarkLabel: string(p.monthlyBenchmarkLabel),
    latestNav,
    priceHistory,
    flows,
    ratings,
    returnsIncludePayouts: boolean(p.returnsIncludePayouts),
    payoutCaveat: boolean(p.payoutCaveat),
    returnSemantics: {
      periodFormula: '(endPrice + knownPayouts - startPrice) / startPrice',
      periodReinvestsPayouts: false,
      monthlyChartFormula: 'product(1 + monthlyReturn)',
      // Флаг карточки не подтверждает полноту выплат каждого месячного окна.
      monthlyPayoutCoverage: null,
      cashPayoutBacktestSupported: false,
      source: `${ORIGIN}/learn/vyplaty`,
    },
    holdings: {
      asOf: date(h?.as_of_date),
      coveragePercent: coverage,
      source: url,
      upstreamSource: string(h?.source),
      positions: rows(h?.rows).map((r) => {
        if (!record(r)) fail();
        const weight = number(r.weight_pct);
        if (weight !== null && (weight < 0 || weight > 100)) fail();
        return {
          name: string(r.display_name) || string(r.asset_name),
          legalName: string(r.asset_name),
          type: string(r.asset_type),
          weightPercent: weight,
        };
      }),
    },
    analytics: fact(analytics(p.analytics), date(record(p.analytics) ? p.analytics.as_of : null)),
    actualFeePercent: fact(number(f.actual_ter_pct), date(f.actual_ter_through)),
    limitFeePercent: fact(number(f.limit_fee_pct), date(f.rules_date)),
    payoutTerms: fact(string(f.income_payout_text), date(f.rules_date)),
    entryTerms: fact(string(f.surcharge_text), date(f.rules_date)),
    exitTerms: fact(string(f.discount_text), date(f.rules_date)),
    managementFeeTerms: fact(string(f.mc_fee_text), date(f.rules_date)),
    infrastructureFeeTerms: fact(string(f.infra_fee_text), date(f.rules_date)),
    otherExpenseTerms: fact(string(f.max_expenses_text), date(f.rules_date)),
    // Дата реестра не подставляется как дата неизвестного порога входа.
    minimumInvestmentRub: fact(number(f.min_investment_rub)),
    registryAsOf: date(f.registry_as_of),
    ratingStatus: fact(
      string(record(p.ratingStatus) ? p.ratingStatus.reason : null),
      date(record(p.ratingStatus) ? p.ratingStatus.asOf : null),
    ),
    limitations: [
      'Месячные доходности выражены долями, не процентами. Пробелы истории не заполняются.',
      'Покрытие состава не подтверждает раскрытие отдельных инструментов внутри агрегированных позиций.',
      'Надбавка и скидка не определяют все расходы брокера или сроки продажи.',
      'Дата загрузки не является датой показателей.',
      'Месячный риск не отражает все внутримесячные просадки.',
      'Условия выплат не подтверждают график или будущую сумму выплат.',
    ],
  };
}

export async function fetchFundDetails({ id, ensureSite, fetchPage = fetch, signal }: SiteRequest & { id: number }) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Нужен проверенный идентификатор фонда.');
  if (typeof ensureSite !== 'function') throw new Error('Не удалось проверить открытую страницу сайта.');
  await ensureSite();
  let response: Response;
  try {
    response = await fetchPage(`${ORIGIN}/funds/${id}`, { credentials: 'omit', cache: 'no-store', signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Подробности фонда недоступны. Повторите попытку позже.');
  }
  if (!response.ok || (response.url && response.url !== `${ORIGIN}/funds/${id}`))
    throw new Error('Подробности фонда недоступны.');
  let page: unknown;
  let sections = [];
  try {
    const document = new DOMParser().parseFromString(await response.text(), 'text/html');
    page = JSON.parse(document.querySelector('script[data-page]')?.textContent || '');
    sections = ['chart', 'mrar', 'costs', 'holdings', 'analytics', 'flows'].filter(
      (key) =>
        document.querySelectorAll?.(`section[id="${key}"]`).length === 1 &&
        document.querySelectorAll?.(`a[href="#${key}"]`).length > 0,
    );
  } catch {
    fail();
  }
  await ensureSite();
  if (signal?.aborted) throw new Error('Запрос подробностей прерван.');
  return { ...normalizeFundDetails(page, id), sections };
}
