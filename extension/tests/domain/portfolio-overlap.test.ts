import { makeDetails } from '../fixtures/fund';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { disclosedIssuerOverlap, describeIssuerOverlap } from '../../src/domain/portfolio-overlap.ts';

const fund = (
  id: number,
  asOf: string | null,
  coveragePercent: number | null,
  positions: { legalName: string; type: string; weightPercent: number }[],
) => {
  const d = makeDetails(id, `Фонд ${id}`);
  d.holdings = { ...d.holdings, asOf, coveragePercent, positions: positions.map((p) => ({ ...p, name: p.legalName })) };
  return d;
};
test('пересечения показывают эмитента, исходные веса, покрытие и разные даты', () => {
  const rows = [
    fund(1, '2026-01-01', 50, [
      { legalName: 'Публичное акционерное общество «Компания А»', type: 'Акции', weightPercent: 10 },
      { legalName: 'Денежные средства и прочее', type: 'Деньги', weightPercent: 40 },
    ]),
    fund(2, '2026-02-01', 70, [
      { legalName: 'Публичное акционерное общество «Компания А»', type: 'Облигации', weightPercent: 20 },
      { legalName: 'Денежные средства и прочее', type: 'Деньги', weightPercent: 50 },
    ]),
  ];
  const result = disclosedIssuerOverlap(rows);
  assert.equal(result.overlaps.length, 1);
  assert.deepEqual(
    result.overlaps[0].funds.map((f) => f.positions[0].weightPercent),
    [10, 20],
  );
  assert.deepEqual(
    result.funds.map((f) => f.asOf),
    ['2026-01-01', '2026-02-01'],
  );
  assert.deepEqual(
    result.funds.map((f) => f.coveragePercent),
    [50, 70],
  );
  assert.match(result.limitation, /не доказывает совпадение выпуска/);
  assert.match(describeIssuerOverlap(result), /2026-01-01/);
  assert.match(describeIssuerOverlap(result), /https:\/\/finmayak.com\/funds\/2/);
  assert.throws(() => disclosedIssuerOverlap([rows[0], rows[0]]));
});
test('отсутствие имён и покрытие не превращаются в полную диверсификацию', () => {
  const result = disclosedIssuerOverlap([fund(1, null, null, []), fund(2, null, 20, [])]);
  assert.deepEqual(result.overlaps, []);
  assert.match(result.limitation, /не доказывает диверсификацию/);
});
