import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFinmayak, fundIdFromUrl } from './site-context.mjs';
test('Только точный origin включает рабочий контекст', () => {
 for (const url of ['https://finmayak.com/', 'https://finmayak.com/funds/143', 'https://finmayak.com:443/funds']) assert.equal(isFinmayak(url), true);
 for (const url of [undefined, '', 'about:blank', 'chrome://extensions', 'http://finmayak.com/', 'https://finmayak.com.example.org/', 'https://finmayak.com@evil.org/', 'https://www.finmayak.com/', 'https://finmayak.com:444/']) assert.equal(isFinmayak(url), false);
});
test('Идентификатор карточки берётся только из проверенного пути', () => {
 assert.equal(fundIdFromUrl('https://finmayak.com/funds/143?foo=1'),143);
 for (const url of ['https://evil.org/funds/143','https://finmayak.com/funds','https://finmayak.com/funds/143/edit','https://finmayak.com/funds/99999999999999999999']) assert.equal(fundIdFromUrl(url),null);
});
