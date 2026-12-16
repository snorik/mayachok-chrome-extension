import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { getHints, createHintCycle } from '../../src/panel/suggestions.ts';
import { describeTool, UNKNOWN_TOOL_ANSWER, UNKNOWN_TOOL_LABEL } from '../../src/panel/answer-status.ts';

const fund = (id: number, ticker: string, name: string) => ({
  id,
  ticker,
  name,
  url: `https://finmayak.com/funds/${id}`,
});
test('Подсказки: старт без кнопок, контекстные продолжения и отказ от небезопасных имён', () => {
  assert.ok(getHints().length >= 3);
  const hints = getHints([fund(5, 'LQDT', 'Фонд LQDT'), fund(6, 'TBRU', 'Фонд <b>x</b>\n')]);
  assert.ok(hints.some((h) => h.includes('LQDT')) && hints.some((h) => h.includes('TBRU')));
  const unsafeHints = getHints([{ ...fund(7, '<x>', ''), name: null }]);
  assert.ok(!unsafeHints[0].includes('<'));
  assert.ok(getHints([], true).some((h) => !h.startsWith('Например')));
});
test('Статусы инструментов понятны, неизвестный инструмент получает нейтральный текст без имени', () => {
  assert.equal(describeTool('get_funds'), 'Получаю список фондов из каталога…');
  for (const name of ['delete_everything', 'select_funds', 'constructor'])
    assert.ok(!describeTool(name).includes(name));
  assert.equal(describeTool(null), UNKNOWN_TOOL_LABEL);
  assert.ok(!UNKNOWN_TOOL_ANSWER.includes('delete_everything'));
});
test('фокус и остановка отменяют незавершённое затухание подсказки', async () => {
  const document: { activeElement: unknown } = { activeElement: null };
  vi.stubGlobal('document', document);
  const events: Record<string, () => void> = {};
  const classes = new Set<string>();
  const field = {
    value: '',
    placeholder: 'Старая',
    addEventListener: (name: string, fn: () => void) => {
      events[name] = fn;
    },
    classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) },
  };
  try {
    const cycle = createHintCycle(field);
    cycle.set(['Новая']);
    assert.ok(classes.has('hint-fade'));
    events.focus();
    await new Promise((resolve) => setTimeout(resolve, 180));
    assert.equal(field.placeholder, 'Новая');
    assert.ok(!classes.has('hint-fade'));
    cycle.set(['Следующая']);
    cycle.stop();
    await new Promise((resolve) => setTimeout(resolve, 180));
    assert.equal(field.placeholder, 'Следующая');
    assert.ok(!classes.has('hint-fade'));
    document.activeElement = field;
    cycle.set(['При фокусе']);
    assert.equal(field.placeholder, 'При фокусе');
    assert.ok(!classes.has('hint-fade'));
  } finally {
    vi.unstubAllGlobals();
  }
});

test('при уменьшении движения подсказка меняется сразу', () => {
  const field = {
    value: '',
    addEventListener() {},
    placeholder: '',
    classList: {
      remove() {},
      add() {
        assert.fail('анимация включена');
      },
    },
  };
  const hints = createHintCycle(field, () => true);
  hints.set(['Первая', 'Вторая']);
  hints.next();
  assert.equal(field.placeholder, 'Вторая');
  hints.stop();
});
