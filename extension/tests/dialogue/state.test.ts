import { test, expect } from 'vitest';
import { advance, readDialogue, emptyDialogue, historyKeys } from '../../src/dialogue/state';
import { persistConversation } from '../../src/dialogue/conversation';
test('Миграция, закрытие и очистка истории', async () => {
  const stored: Record<string, unknown> = {
    preferences: { amount: 5000 },
    messages: [],
    pendingFundResearch: 'старое',
  };
  const { preferences, dialogue } = readDialogue(stored);
  expect(preferences.amount).toBe(5000);
  expect(dialogue).toEqual(emptyDialogue());
  const fund = { id: 3, name: 'В', url: 'https://finmayak.com/funds/3', return1y: 42 };
  const updated = advance(dialogue, 'details', [fund], [2], null);
  await persistConversation(
    {
      async set(data) {
        Object.assign(stored, data);
      },
    },
    { messages: [{ role: 'assistant', content: 'данные', transient: true }], dialogue: { ...updated, preferences } },
  );
  expect(readDialogue(stored).dialogue).toEqual(updated);
  expect(stored.messages).toEqual([]);
  expect(JSON.stringify(stored)).not.toContain('return1y');
  for (const key of historyKeys) delete stored[key];
  expect(stored).toEqual({});
  expect(readDialogue(stored).dialogue).toEqual(emptyDialogue());
});
test('Невалидная позиция не меняет нумерацию остальных фондов', () => {
  const dialogue = {
    ...emptyDialogue(),
    list: [
      { id: -1, name: 'А', url: 'https://finmayak.com/funds/1' },
      { id: 2, name: 'Б', url: 'https://finmayak.com/funds/2' },
    ],
    preferences: { amount: 1000 },
  };
  const restored = readDialogue({ dialogue });
  expect(restored.dialogue.list).toEqual([]);
  expect(restored.preferences.amount).toBe(1000);
});
