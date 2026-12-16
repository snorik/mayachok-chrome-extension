import { makeFund } from '../fixtures/fund';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { GROUPS } from '../../src/domain/groups.ts';
import { routeCategories, describeGuidance } from '../../src/domain/category-rules.ts';
const base = {
  goal: 'preserve',
  amount: 100000,
  horizon: 'short',
  horizon_months: 3,
  currency: 'RUB',
  risk: 'accept',
  risk_loss_percent: 1,
  liquidity: 'by_date',
};
test('При неполных условиях предлагает пример и не выдумывает профиль', () => {
  const state = { amount: 50000, currency: 'RUB' };
  const result = describeGuidance(state);
  assert.match(result.text, /покажи фонды денежного рынка/);
  assert.match(result.text, /не вывод о том, что они вам подходят/);
  assert.equal(result.route.status, 'clarify');
  assert.deepEqual(state, { amount: 50000, currency: 'RUB' });
});
test('Все 16 групп доступны для прямого изучения', () => {
  assert.equal(Object.keys(GROUPS).length, 16);
  for (const [group, label] of Object.entries(GROUPS))
    assert.deepEqual(routeCategories({ ...base, group }).groups, [label]);
});
test('Короткий рублёвый и юаневый сценарии не смешиваются; другие валюты не подменяются', () => {
  assert.deepEqual(routeCategories(base).groups, [GROUPS.money_rub]);
  assert.deepEqual(routeCategories({ ...base, currency: 'CNY' }).groups, [GROUPS.money_cny]);
  assert.deepEqual(routeCategories({ ...base, currency: 'USD' }).groups, []);
  assert.match(describeGuidance(base).text, /не гарантия/);
  assert.match(describeGuidance(base).text, /Не является инвестиционной рекомендацией/);
});
test('Диапазон срока отображается полностью и сохраняется в условиях подбора', () => {
  const state = { ...base, horizon_min_months: 2, horizon_months: 3 };
  assert.match(describeGuidance(state).text, /Срок: 2–3 мес\./);
  assert.match(describeGuidance(state).text, /более ранняя граница/);
  assert.deepEqual(routeCategories(state).groups, [GROUPS.money_rub]);
});
test('Нет гарантированного соответствия при нулевом риске и жёстком лимите', () => {
  for (const p of [
    { ...base, risk: 'no' },
    { ...base, hard_loss_limit: true },
  ]) {
    assert.equal(routeCategories(p).status, 'unmatched');
    assert.deepEqual(routeCategories(p).groups, []);
  }
  assert.equal(routeCategories({ ...base, risk: 'unknown' }).status, 'clarify');
});
test('Число допустимой потери не выбирает акционный стиль; срок сам по себе не даёт безопасности', () => {
  const a = routeCategories({ ...base, goal: 'growth', horizon: 'long', risk_loss_percent: 5 });
  const b = routeCategories({ ...base, goal: 'growth', horizon: 'long', risk_loss_percent: 10 });
  assert.deepEqual(a.groups, b.groups);
  assert.equal(a.groups.length, 7);
  assert.match(a.limitations.join(' '), /не подтверждено/);
});
test('Нет кандидатов: отсутствующие данные не подменяются; первые по названию не объявляются лучшими', () => {
  assert.match(describeGuidance(base, []).text, /нет фондов/);
  const text = describeGuidance(base, [
    makeFund({ id: 1, name: 'А', group: GROUPS.money_rub, url: 'https://finmayak.com/funds/1' }),
  ]).text;
  assert.match(text, /не рейтинг/);
  assert.match(text, /нет данных/);
  assert.match(text, /дивизион/);
  const result = describeGuidance(base, [
    makeFund({ id: 1, name: 'А', group: GROUPS.money_rub, url: 'https://finmayak.com/funds/1' }),
  ]);
  assert.deepEqual(
    result.funds.map((f) => f.id),
    [1],
  );
});
test('Выплаты не выводятся из названия категории', () => {
  const r = routeCategories({ ...base, goal: 'income', income_mode: 'payouts' });
  assert.deepEqual(r.groups, []);
  assert.match(r.reasons.join(' '), /не гарантирует/);
});
test('Критерии различаются между облигациями, смешанными и металлами', () => {
  assert.match(describeGuidance({ ...base, group: 'foreign_bonds' }).text, /дюрация/);
  assert.match(describeGuidance({ ...base, group: 'mixed_conservative' }).text, /доли классов активов/i);
  assert.match(describeGuidance({ ...base, group: 'metals' }).text, /базовый металл/);
});
