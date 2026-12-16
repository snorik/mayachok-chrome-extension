import { makeFund } from '../fixtures/fund';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { compareFunds, similarFunds } from '../../src/domain/comparison.ts';

test('comparison', async () => {
  const fund = (id: number, name: string, group: string, date: string | null, annualReturn: number) =>
    makeFund({
      id,
      name,
      group,
      returnsAsOf: date,
      return1y: annualReturn,
    });
  const funds = [
    fund(1, 'Бета', 'Фонд денежного рынка — RUB', '2026-12-01', 0.1),
    fund(2, 'Альфа', 'Фонд денежного рынка — RUB', '2026-12-01', 0.2),
    fund(3, 'Гамма', 'Фонд денежного рынка — CNY', '2026-12-01', 0.3),
    fund(4, 'Дельта', 'Фонд денежного рынка — RUB', '2026-12-02', 0.4),
    fund(5, 'Ещё', 'Фонд денежного рынка — RUB', null, 0.5),
  ];
  const result = compareFunds(funds, 'Фонд денежного рынка — RUB');
  assert.equal(result.date, '2026-12-01');
  assert.deepEqual(
    result.funds.map((item) => item.name),
    ['Альфа', 'Бета'],
  );
  assert.equal(compareFunds(funds, 'Фонд денежного рынка — CNY').funds.length, 0);
  assert.equal(compareFunds(funds, 'Отсутствует').funds.length, 0);
  assert.throws(() => compareFunds(funds, ''), /Выберите группу/);
  const many = [
    fund(1, 'Г', 'Фонд денежного рынка — RUB', '2026-12-02', 0.1),
    fund(2, 'В', 'Фонд денежного рынка — RUB', '2026-12-02', 0.3),
    fund(3, 'Б', 'Фонд денежного рынка — RUB', '2026-12-02', 0.2),
    fund(4, 'А', 'Фонд денежного рынка — RUB', '2026-12-02', 0.4),
  ];
  assert.deepEqual(
    compareFunds(many, 'Фонд денежного рынка — RUB').funds.map((item) => item.name),
    ['А', 'Б', 'В'],
  );
  assert.equal(compareFunds(many, 'Фонд денежного рынка — RUB').total, 4);
  assert.deepEqual(
    similarFunds(many, many[0]).funds.map((item) => item.name),
    ['А', 'Б'],
  );
  assert.equal(similarFunds(many, many[0]).total, 3);
  assert.equal(similarFunds(many, makeFund({ id: 20, group: 'неизвестно' })).funds.length, 0);

  assert.equal(
    compareFunds(
      [fund(1, 'А', 'Фонд акций', '2026-12-01', 0.1), fund(2, 'Б', 'Фонд акций', '2026-12-01', 0.2)],
      'Фонд акций',
    ).funds.length,
    0,
  );
});
