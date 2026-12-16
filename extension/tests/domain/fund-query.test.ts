import { makeFund } from '../fixtures/fund';
import assert from 'node:assert/strict';
import { queryFunds, describeFund, checkFundQueryEvidence } from '../../src/domain/fund-query.ts';
const f = (id: number, name: string, group: string, date: string | null, ret: number, fee: number | null) =>
  makeFund({
    id,
    name,
    group,
    returnsAsOf: date,
    return1y: ret,
    actualFeePercent: fee,
    ticker: id === 1 ? 'LQDT' : null,
    url: `https://finmayak.com/funds/${id}`,
  });
const data = [
  f(1, 'Ликвидность', 'Фонд денежного рынка — RUB', '2026-12-01', 0.15, 0.2),
  f(2, 'Альфа', 'Фонд денежного рынка — RUB', '2026-12-01', 0.18, null),
  f(3, 'Бета', 'Фонд денежного рынка — RUB', '2026-11-30', 0.5, 0.1),
  f(4, 'Акции', 'Акции', '2026-12-01', 0.9, 0.4),
];
data[2].isin = 'RU000A10F6R9';
data[2].manager = 'Финам Менеджмент';
assert.equal(queryFunds(data).funds.length, 4);
assert.equal(queryFunds(data, { query: 'lqdt' }).funds[0].id, 1);
assert.doesNotThrow(() => checkFundQueryEvidence({ query: 'LQDT' }, 'Найди LQDT'));
assert.throws(() => checkFundQueryEvidence({ group: 'stocks_small' }, 'Покажи фонды'), /групп/);
assert.throws(() => checkFundQueryEvidence({ group: 'money_cny' }, 'Покажи фонды денежного рынка в рублях'), /групп/);
assert.doesNotThrow(() => checkFundQueryEvidence({ group: 'money_rub' }, 'Покажи фонды денежного рынка в рублях'));
assert.doesNotThrow(() => checkFundQueryEvidence({ group: 'money_rub' }, 'Покажи рублёвые фонды денежного рынка'));
assert.throws(
  () => checkFundQueryEvidence({ group: 'money_rub' }, 'У меня рубли, покажи фонды денежного рынка в юанях'),
  /валют/,
);
assert.throws(() => checkFundQueryEvidence({ query: 'LQDT' }, 'Найди SBMM'), /названные фонды/);
assert.throws(() => checkFundQueryEvidence({}, 'Найди LQDT'), /названные фонды/);
assert.throws(() => checkFundQueryEvidence({ query: 'LQDT' }, 'Найди LQDT и SBMM'), /названные фонды/);
assert.throws(() => checkFundQueryEvidence({ sort: 'return_3y_desc' }, 'Покажи фонды'), /сортировать/);
assert.throws(() => checkFundQueryEvidence({ sort: 'return_3y_desc' }, 'Отсортируй по доходности за год'), /период/);
assert.doesNotThrow(() => checkFundQueryEvidence({ sort: 'return_3y_desc' }, 'Отсортируй по доходности за три года'));
assert.equal(queryFunds(data, { query: 'ликвидность' }).funds[0].id, 1);
assert.equal(queryFunds(data, { query: 'RU000A10F6R9' }).funds[0].id, 3);
assert.equal(queryFunds(data, { query: 'финам менеджмент' }).funds[0].id, 3);
assert.equal(queryFunds(data, { query: 'неизвестный фонд' }).funds.length, 0);
assert.deepEqual(
  queryFunds(data, { group: 'Фонд денежного рынка — RUB', sort: 'return_1y_desc' }).funds.map((x) => x.id),
  [2, 1],
);
assert.throws(() => queryFunds(data, { sort: 'return_1y_desc' }), /разные группы/);
assert.throws(() => queryFunds([data[0]], { sort: 'return_1y_desc' }), /общую дату/);
assert.match(describeFund(data[0]), /15 %/);
assert.match(describeFund(data[1]), /расходы: нет данных/i);
assert.match(describeFund(data[0]), /СЧА: нет данных, дата неизвестна/);
console.log('Проверки поиска и показателей фондов пройдены');

assert.throws(
  () =>
    queryFunds([f(1, 'А', 'Фонд акций', '2026-12-01', 0.1, 0.2), f(2, 'Б', 'Фонд акций', '2026-12-01', 0.2, 0.3)], {
      sort: 'return_1y_desc',
    }),
  /разные группы/,
);

import { test } from 'vitest';
import { approximateNames, searchTopic, topicMatches, lowerFeeAlternatives } from '../../src/domain/fund-query.ts';
test('неточные совпадения отделены от расчётов', () => {
  assert.deepEqual(approximateNames(data, 'Ликвиднсоть'), [data[0]]);
  assert.deepEqual(approximateNames(data, 'LQDD'), []);
  assert.deepEqual(queryFunds(data, { query: 'Ликвиднсоть' }).funds, []);
  const topic = searchTopic('Есть что-нибудь связанное с золотом?');
  assert.ok(topic);
  assert.deepEqual(
    topicMatches([{ name: 'Фонд Золото' }, { name: 'Gold' }, { name: 'Акции' }].map(makeFund), topic).map(
      (f) => f.name,
    ),
    ['Фонд Золото', 'Gold'],
  );
  assert.equal(searchTopic('Покажи всё кроме золота'), null);
});
test('меньшие расходы сравниваются внутри одной группы по свежим значениям', () => {
  assert.deepEqual(lowerFeeAlternatives(data, [makeFund({ ...data[0], actualFeePercent: 0 })]), [data[2]]);
  assert.equal(lowerFeeAlternatives(data, [data[1]]), null);
  assert.equal(lowerFeeAlternatives(data, [data[0], data[3]]), null);
  assert.equal(lowerFeeAlternatives(data, [{ id: 999 }]), null);
});
