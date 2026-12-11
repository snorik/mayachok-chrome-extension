import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getHints } from './suggestions.mjs';
import { describeTool, UNKNOWN_TOOL_ANSWER, UNKNOWN_TOOL_LABEL } from './answer-status.mjs';

const fund = (id, ticker, name) => ({ id, ticker, name, url: `https://finmayak.com/funds/${id}` });
test('Подсказки: старт без кнопок, контекстные продолжения и отказ от небезопасных имён', () => {
  assert.ok(getHints().length >= 3);
  const hints = getHints([fund(5, 'LQDT', 'Фонд LQDT'), fund(6, 'TBRU', 'Фонд <b>x</b>\n')]);
  assert.ok(hints.some(h => h.includes('LQDT')) && hints.some(h => h.includes('TBRU')));
  assert.ok(!getHints([fund(7, '<x>', null)])[0].includes('<'));
  assert.ok(getHints([], true).some(h => !h.startsWith('Например')));
});
test('Статусы инструментов понятны, неизвестный инструмент получает нейтральный текст без имени', () => {
  assert.equal(describeTool('get_funds'), 'Получаю список фондов из каталога…');
  for (const name of ['delete_everything', 'select_funds', 'constructor']) assert.ok(!describeTool(name).includes(name));
  assert.equal(describeTool(null), UNKNOWN_TOOL_LABEL);
  assert.ok(!UNKNOWN_TOOL_ANSWER.includes('delete_everything'));
});
