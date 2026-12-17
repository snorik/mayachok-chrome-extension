import { test, expect } from 'vitest';
import { describeFund } from '../../src/domain/fund-query.ts';
import { splitFundCards } from '../../src/panel/fund-cards.ts';

test('карточки сохраняют полное проверенное описание и окружающие оговорки', () => {
  const fund = {
    id: 1,
    name: 'Фонд',
    url: 'https://finmayak.com/funds/1',
    return1y: 0.1234,
    returnsAsOf: '2026-12-01',
    actualFeePercent: null,
  };
  const description = describeFund(fund);
  const content = `Риск и дисклеймер\n\n${description}\n\nДанные могут различаться.`;
  const parts = splitFundCards(content, [fund]);
  expect(parts.map((part) => (part.card ? part.card.join('\n') : part.text)).join('')).toBe(content);
  expect(parts[1].highlights).toEqual([
    'Доходность за год — 12,34 % на 2026-12-01',
    'Фактические расходы — нет данных',
  ]);
  expect(parts[1].card?.join('\n')).toContain('нет данных');
  expect(splitFundCards(description.replace('12,34', '99'), [fund])).toEqual([
    { text: description.replace('12,34', '99') },
  ]);
});

test('известные дивизионы рейтинга понятны, неизвестные не теряются', () => {
  const fund = { name: 'Фонд', url: 'https://finmayak.com/funds/1' };
  expect(describeFund({ ...fund, ratingDivision: 'main' })).toContain('дивизион: основной');
  expect(describeFund({ ...fund, ratingDivision: 'young' })).toContain('дивизион: молодые фонды');
  expect(describeFund({ ...fund, ratingDivision: 'new' })).toContain('дивизион: new');
});
