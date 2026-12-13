import { test, expect } from 'bun:test';
import { explainFundTerm } from './education-tool.mjs';
import { parseToolCall } from './intent.mjs';
import { splitFundLinks } from './trusted-links.mjs';

test('простые термины объясняются без профиля и с проверенным источником', () => {
  const text = explainFundTerm({topic:'nav'},'Что означает СЧА фонда?');
  expect(text).toContain('чистых активов');
  expect(text).toContain('https://finmayak.com/learn/pif-i-bpif');
  expect(splitFundLinks(text,['https://finmayak.com/learn/pif-i-bpif']).some(part => part.href)).toBe(true);
  expect(explainFundTerm({topic:'pif'},'Что такое ПИФ?')).toContain('пай');
  expect(parseToolCall('<tool_call><function=explain_fund_term><parameter=topic>nav</parameter></function></tool_call>').params.topic).toBe('nav');
});
test('неподтверждённая или запрещённая тема отклоняется', () => {
  expect(() => explainFundTerm({topic:'fees'},'Что такое СЧА?')).toThrow();
  expect(() => explainFundTerm({topic:'nav'},'Не объясняй СЧА')).toThrow();
  expect(() => explainFundTerm({topic:'constructor'},'Что такое СЧА?')).toThrow();
});
