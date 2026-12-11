import assert from 'node:assert/strict';
import { checkedAnswer, RISK_TEXT, LIMIT_TEXT } from './risk.mjs';

for (const question of ['Какие риски фонда?', 'Гарантируете доходность?', 'Я сомневаюсь', 'Что такое фонд денежного рынка?']) {
  assert.equal(checkedAnswer(question, 'Гарантированная доходность 15%.'), RISK_TEXT);
  assert.equal(checkedAnswer(question, RISK_TEXT.replace('не гарантирует', 'гарантирует')), RISK_TEXT);
  assert.equal(checkedAnswer(question, null), RISK_TEXT);
}
assert.equal(checkedAnswer('Какие риски?', RISK_TEXT), RISK_TEXT);
assert.equal(checkedAnswer('Какая сегодня погода?', RISK_TEXT), LIMIT_TEXT);
console.log('Проверки объяснений рисков пройдены');
