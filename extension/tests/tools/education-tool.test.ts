import { test, expect } from 'vitest';
import { explainFundTerm } from '../../src/tools/education-tool.ts';
import { parseToolCall } from '../../src/dialogue/intent.ts';
import { splitFundLinks } from '../../src/panel/trusted-links.ts';

test('простые термины объясняются без профиля и с проверенным источником', () => {
  const text = explainFundTerm({ topic: 'nav' }, 'Что означает СЧА фонда?');
  expect(text).toContain('чистых активов');
  expect(text).toContain('https://finmayak.com/learn/pif-i-bpif');
  expect(splitFundLinks(text, ['https://finmayak.com/learn/pif-i-bpif']).some((part) => part.href)).toBe(true);
  expect(explainFundTerm({ topic: 'pif' }, 'Что такое ПИФ?')).toContain('пай');
  expect(
    parseToolCall('<tool_call><function=explain_fund_term><parameter=topic>nav</parameter></function></tool_call>')
      .params,
  ).toMatchObject({ topic: 'nav' });
});
test('неподтверждённая или запрещённая тема отклоняется', () => {
  expect(() => explainFundTerm({ topic: 'fees' }, 'Что такое СЧА?')).toThrow();
  expect(() => explainFundTerm({ topic: 'nav' }, 'Не объясняй СЧА')).toThrow();
  expect(() => explainFundTerm({ topic: 'constructor' }, 'Что такое СЧА?')).toThrow();
});
