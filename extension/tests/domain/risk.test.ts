import { test } from 'vitest';
import assert from 'node:assert/strict';
import { checkedAnswer, doubtFallback, isRiskQuestion, RISK_TEXT, LIMIT_TEXT } from '../../src/domain/risk.ts';

test('risk', async () => {
  for (const question of [
    'Какие риски фонда?',
    'Гарантируете доходность?',
    'Я сомневаюсь',
    'Что такое фонд денежного рынка?',
  ]) {
    assert.equal(checkedAnswer(question, 'Гарантированная доходность 15%.'), RISK_TEXT);
    assert.equal(checkedAnswer(question, RISK_TEXT.replace('не гарантирует', 'гарантирует')), RISK_TEXT);
    assert.equal(checkedAnswer(question, null), RISK_TEXT);
  }
  assert.equal(checkedAnswer('Какие риски?', RISK_TEXT), RISK_TEXT);
  assert.equal(checkedAnswer('Какая сегодня погода?', RISK_TEXT), LIMIT_TEXT);
  for (const question of [
    'Я сомневаюсь',
    'У меня сомнения',
    'Я боюсь потерять деньги',
    'Можете гарантировать доходность?',
  ]) {
    assert.equal(isRiskQuestion(question), true);
    assert.equal(checkedAnswer(question, 'Риск отсутствует.'), RISK_TEXT);
  }
  assert.equal(isRiskQuestion('Покажи фонд денежного рынка'), false);
  assert.equal(doubtFallback('Я сомневаюсь.'), RISK_TEXT);
  assert.equal(doubtFallback('А гарантируешь?'), RISK_TEXT);
  assert.equal(doubtFallback('Гарантируешь доходность?'), RISK_TEXT);
  assert.equal(doubtFallback('Я сомневаюсь, сравни LQDT и SBMM'), null);
});
