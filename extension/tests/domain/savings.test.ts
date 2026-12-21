import { test, expect } from 'vitest';
import { readSavings, describeSavings } from '../../src/domain/savings';
import { restoreWorkspace } from '../../src/dialogue/workspace';
import { savingsTask } from '../../src/dialogue/savings-task';

test('Для заданного старта и срока вычисляется эффективная годовая ставка', () => {
  expect(describeSavings({ initial: 100000, target: 110000, monthly: 0, months: 12 })).toContain('10% годовых');
  expect(describeSavings({ initial: 0, target: 120000, monthly: 10000, months: 12 })).toContain('достижима');
  expect(describeSavings({ initial: 0, target: 120000, monthly: 0, months: 12 })).not.toContain('годовых');
});
test('Повреждённые настройки и невозможные параметры не восстанавливаются', () => {
  expect(readSavings({ initial: Infinity, monthly: -1, target: 0, months: 1.5 })).toEqual({});
  expect(restoreWorkspace({ settings: { detail: 'инструкция' }, work: { active: 'other', paused: 'true' } })).toEqual(
    {},
  );
});
test('Валюты и диапазоны нельзя молча конвертировать', () => {
  const work = { active: 'savings', savings: { initial: 100000 } } as const;
  for (const question of ['цель 500 евро', 'цель 200–300 тысяч', 'взнос -500 руб']) {
    const response = savingsTask(question, { reply: 'savings' }, work, {});
    expect(response?.work.savings).toEqual({ initial: 100000 });
  }
});
