import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeComparison, describeComparisonRisk } from './comparison-result.mjs';
const funds = [1,2].map(id => ({ id, name:`Фонд ${id}`, group:'Денежный рынок', return1y:0.1, actualFeePercent:0.3, url:`https://finmayak.com/funds/${id}` }));
for (const fallback of [false,true]) test(`Дисклеймер непосредственно в результате сравнения: fallback=${fallback}`, () => {
 const result = describeComparison({ comparison:{date:'2026-12-09',total:2}, selected:funds, fallback });
 assert.match(result, /Не является инвестиционной рекомендацией\n\nФонд 1/);
 assert.equal(result.split('Не является инвестиционной рекомендацией').length,2);
 assert.match(result,fallback ? /Выбор модели не удалось проверить/ : /Модель выбрала/);
});
test('выбор по названию не объявляется ошибкой модели',()=>{
 const text=describeComparison({comparison:{date:'2026-12-09',total:3},selected:funds,alphabetical:true});
 assert.match(text,/первые 2 из 3 фондов по названию/); assert.doesNotMatch(text,/Выбор модели/);
});
test('риски показывают собственные окна, даты и пропуски без выдуманного сравнения',()=>{
 const text=describeComparisonRisk([{name:'А',url:'https://finmayak.com/funds/1',analytics:{asOf:'2026-11-30',value:{windows:{12:{volatility:0.1,max_drawdown:0.02}}}}},{name:'Б',url:'https://finmayak.com/funds/2',analytics:{value:null}}]);
 assert.match(text,/окно 12 мес\., дата 2026-11-30/); assert.match(text,/волатильность 10%/); assert.match(text,/Б: показатели риска недоступны/); assert.match(text,/нельзя автоматически сопоставлять/);
});
