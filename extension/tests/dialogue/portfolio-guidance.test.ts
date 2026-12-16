import { makeFund } from '../fixtures/fund';
import { test, expect } from 'vitest';
import { portfolioGuidance } from '../../src/dialogue/portfolio-guidance.ts';
import { GROUPS } from '../../src/domain/groups.ts';
const state = {
  goal: 'growth',
  amount: 300000,
  horizon: 'long',
  horizon_months: 24,
  currency: 'RUB',
  risk: 'accept',
  risk_loss_percent: 10,
  liquidity: 'flexible',
};
const funds = [
  { id: 1, name: 'Денежный', group: GROUPS.money_rub, url: 'https://finmayak.com/funds/1' },
  { id: 2, name: 'Акции', group: GROUPS.stocks_growth, url: 'https://finmayak.com/funds/2' },
].map(makeFund);
test('предлагает направление по проверенным группам, не обещая диверсификацию', () => {
  const text = portfolioGuidance(funds, state);
  expect(text).toContain('облигационные фонды');
  expect(text).toContain('нельзя заключить');
  expect(text).toContain(funds[0].url);
  expect(text).toContain(funds[1].url);
});
test('не делает вывод без существенных условий или проверенных групп', () => {
  expect(portfolioGuidance(funds, { ...state, liquidity: undefined })).toBeNull();
  expect(portfolioGuidance(funds, { ...state, risk: 'no' })).toBeNull();
  expect(portfolioGuidance([funds[0], { ...funds[1], url: 'https://example.com' }], state)).toBeNull();
  expect(portfolioGuidance([funds[0], { ...funds[1], group: null }], state)).toBeNull();
});
