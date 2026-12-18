import { test, expect } from 'vitest';
import { reduceProfile } from '../../src/dialogue/profile-reducer';
import { emptyDialogue, readDialogue, finishDialogue } from '../../src/dialogue/state';
import { selectionPolicy } from '../../src/dialogue/policy';

const pending = {
  ...emptyDialogue(),
  pending: 'Подтверждаете?',
  proposal: { amount: 100000, horizon_months: 36 },
  pendingSources: { amount: 'сотка тысяч', horizon_months: 'года на три' },
  requestedCount: 2,
};

test('Подтверждение и исправление независимы от порядка событий и не мутируют исходные данные', () => {
  const original = structuredClone(pending);
  const events = [
    { type: 'confirm', field: 'amount' },
    { type: 'set', patch: { horizon_months: 60 }, evidence: 'срок 5 лет', label: 'срок' },
  ] as const;
  const result = reduceProfile({}, pending, [...events], 'Сумма верная, срок 5 лет');
  expect(reduceProfile({}, pending, [...events].reverse(), 'Сумма верная, срок 5 лет')).toEqual(result);
  expect(pending).toEqual(original);
  expect(result.proposal).toEqual({});
  expect(result.preferences).toMatchObject({ amount: 100000, horizon_months: 60 });
  expect(result.sources).toMatchObject({ amount: 'сотка тысяч', horizon_months: 'Сумма верная, срок 5 лет' });
});

test('Отказ от замены сохраняет старую сумму и не отклоняет срок', () => {
  const original = { amount: 50000 };
  const result = reduceProfile(original, pending, [{ type: 'decline', field: 'amount' }], 'Сумма неверная');
  expect(result.preferences).toEqual(original);
  expect(result.proposal).toEqual({ horizon_months: 36 });
  expect(result.pendingSources).toEqual({ horizon_months: 'года на три' });
  expect(selectionPolicy(result, pending).intent).toBe('proposal');
});

test('Невалидное исправление не затирает предположение и не отменяет проверенное поле', () => {
  const result = reduceProfile(
    {},
    pending,
    [
      { type: 'set', patch: { amount: -5 }, label: 'сумму' },
      { type: 'set', patch: { currency: 'RUB' }, label: 'валюту', evidence: 'рубли' },
    ],
    'рубли',
  );
  expect(result.preferences).toEqual({ currency: 'RUB' });
  expect(result.proposal).toEqual(pending.proposal);
  expect(result.rejected).toEqual(['сумму']);
});

test('Отступление приостанавливает подтверждение и сохраняет источник после восстановления', () => {
  const dialogue = finishDialogue(pending, emptyDialogue(), {
    turn: { kind: 'route' },
    selection: false,
    field: null,
    awaiting: null,
    displayed: false,
  });
  expect(readDialogue({ dialogue: structuredClone(dialogue) }).dialogue).toMatchObject({
    suspended: true,
    proposal: pending.proposal,
    pendingSources: pending.pendingSources,
    requestedCount: 2,
  });
});

test('Восстановление отбрасывает поддельные поля подтверждения и источники без значения', () => {
  const { dialogue } = readDialogue({
    dialogue: {
      ...pending,
      proposal: { amount: 2000, goal: 'growth' },
      sources: { amount: '5000', goal: 'x'.repeat(400) },
      preferences: { goal: 'growth' },
    },
  });
  expect(dialogue.proposal).toBeUndefined();
  expect(dialogue.pendingSources).toBeUndefined();
  expect(dialogue.sources).toBeUndefined();
});

test('При отказе от риска отложенный вопрос о сумме не возвращается', () => {
  const previous = { ...emptyDialogue(), work: { deferredField: 'amount' as const } };
  const profile = reduceProfile({ risk: 'no' }, previous, [], '');
  expect(selectionPolicy(profile, previous).turn).toEqual({ kind: 'selection' });
});
