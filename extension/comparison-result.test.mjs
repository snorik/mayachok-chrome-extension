import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeComparison } from './comparison-result.mjs';
const funds = [1,2].map(id => ({ id, name:`Фонд ${id}`, group:'Денежный рынок', return1y:0.1, actualFeePercent:0.3, url:`https://finmayak.com/funds/${id}` }));
for (const fallback of [false,true]) test(`Дисклеймер непосредственно в результате сравнения: fallback=${fallback}`, () => {
 const result = describeComparison({ comparison:{date:'2026-12-09',total:2}, selected:funds, fallback });
 assert.match(result, /Не является инвестиционной рекомендацией\n\nФонд 1/);
 assert.equal(result.split('Не является инвестиционной рекомендацией').length,2);
 assert.match(result,fallback ? /Выбор модели не удалось проверить/ : /Модель выбрала/);
});
