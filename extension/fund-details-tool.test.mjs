import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveDetailsFund, describeFundDetails } from './fund-details-tool.mjs';
import { normalizeFundDetails } from './fund-details.mjs';
const funds = [
 { id:143, name:'Ликвидность', ticker:'LQDT', isin:'RU000A1014L8', url:'https://finmayak.com/funds/143' },
 { id:1, name:'Другая ликвидность', ticker:'OTHER', url:'https://finmayak.com/funds/1' },
];
test('Точное совпадение, отсутствие и неоднозначность фонда', () => {
 assert.equal(resolveDetailsFund(funds, 'lqdt').fund.id, 143);
 assert.equal(resolveDetailsFund(funds, 'RU000A1014L8').fund.id, 143);
 assert.equal(resolveDetailsFund(funds, 'Ликвидность').fund.id, 143);
 assert.equal(resolveDetailsFund(funds, 'ликвид').fund, null);
 assert.match(resolveDetailsFund(funds, 'ликвид').message, /Уточните/);
 assert.match(resolveDetailsFund(funds, 'NOTFOUND').message, /не найден/);
});
test('Структурированный результат сохраняет неизвестные данные и не выдумывает числа или якоря', () => {
 const d = normalizeFundDetails({component:'funds/show',props:{fund:{id:143,full_name:'Ликвидность'}}},143);
 const answer = describeFundDetails(d);
 assert.match(answer, /Показатели риска недоступны/);
 assert.match(answer, /Полнота месячной истории выплат не подтверждена/);
 assert.match(answer, /Не является инвестиционной рекомендацией/);
 assert.match(answer, /https:\/\/finmayak.com\/funds\/143/);
 assert.doesNotMatch(answer, /undefined|NaN|#holdings|#costs/);
});
