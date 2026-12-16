export interface Fund {
  id: number;
  name: string;
  url: string;
  type: string | null;
  group: string | null;
  manager: string | null;
  managerId: number | null;
  status: string | null;
  ticker: string | null;
  isin: string | null;
  return1y: number | null;
  return2y: number | null;
  return3y: number | null;
  return4y: number | null;
  returnsAsOf: string | null;
  ratingAsOf: string | null;
  stars: number | null;
  ratingDivision: string | null;
  actualFeePercent: number | null;
  limitFeePercent: number | null;
  nav: number | null;
  rulesDate: string | null;
  ratingReason: string | null;
  stars12m: number | null;
  stars24m: number | null;
  stars36m: number | null;
  stars48m: number | null;
  strategyTags: string[];
  sourceFields: Record<string, unknown>;
}
export type FundReference = Pick<Fund, 'id' | 'url' | 'name'> &
  Partial<Pick<Fund, 'ticker' | 'isin' | 'actualFeePercent' | 'return1y'>>;
