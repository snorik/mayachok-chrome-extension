import { normalizeFundDetails } from '../../src/browser/fund-details';
import type { Fund } from '../../src/domain/fund';
export function makeFund(overrides: Partial<Fund> = {}): Fund {
  return {
    id: 1,
    name: 'Фонд',
    url: `https://finmayak.com/funds/${overrides.id ?? 1}`,
    type: null,
    group: null,
    manager: null,
    managerId: null,
    status: null,
    ticker: null,
    isin: null,
    return1y: null,
    return2y: null,
    return3y: null,
    return4y: null,
    returnsAsOf: null,
    ratingAsOf: null,
    stars: null,
    ratingDivision: null,
    actualFeePercent: null,
    limitFeePercent: null,
    nav: null,
    rulesDate: null,
    ratingReason: null,
    stars12m: null,
    stars24m: null,
    stars36m: null,
    stars48m: null,
    strategyTags: [],
    sourceFields: {},
    ...overrides,
  };
}

export function makeDetails(id: number, name: string, monthlySeries: { month: string; fund: number | null }[] = []) {
  return normalizeFundDetails({ component: 'funds/show', props: { fund: { id, full_name: name }, monthlySeries } }, id);
}
