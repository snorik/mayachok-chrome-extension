import { test } from 'vitest';
import assert from 'node:assert/strict';
import { fundLinks, fundSectionLinks, splitFundLinks } from '../../src/panel/trusted-links.ts';

test('активны только канонические адреса подтверждённых фондов', () => {
  const allowed = fundLinks([
    { id: 143, url: 'https://finmayak.com/funds/143' },
    { id: 2, url: 'https://example.com/funds/2' },
  ]);
  assert.deepEqual(allowed, ['https://finmayak.com/funds/143']);
  const parts = splitFundLinks(
    'https://finmayak.com/funds/143 https://finmayak.com/funds/999 https://finmayak.com/funds/143#fake',
    allowed,
  );
  assert.deepEqual(
    parts.filter((p) => p.href).map((p) => p.href),
    allowed,
  );
  assert.equal(parts.filter((p) => p.text === '[ссылка не подтверждена]').length, 2);
  assert.ok(splitFundLinks('https://finmayak.com/funds/143', []).every((p) => p.href === null));
  const methods = splitFundLinks('https://finmayak.com/learn/vyplaty https://finmayak.com/learn/vyplaty#invented', [
    'https://finmayak.com/learn/vyplaty',
  ]);
  assert.equal(methods.filter((p) => p.href).length, 1);
  assert.ok(methods.some((p) => p.text === '[ссылка не подтверждена]' && !p.href));
});
test('активны только найденные разделы проверенной карточки', () => {
  const details = { id: 143, url: 'https://finmayak.com/funds/143', sections: ['costs', 'holdings', 'fake'] };
  const links = fundSectionLinks(details);
  assert.deepEqual(links, ['https://finmayak.com/funds/143#costs', 'https://finmayak.com/funds/143#holdings']);
  const parts = splitFundLinks('https://finmayak.com/funds/143#costs https://finmayak.com/funds/143#mrar', links);
  assert.equal(parts.filter((p) => p.href).length, 1);
  assert.equal(parts.at(-1)?.text, '[ссылка не подтверждена]');
});
