import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { readSite } from '../../src/browser/site-operation.ts';
const event = () => {
  const callbacks = new Set<(...args: unknown[]) => void>();
  return {
    addListener: (fn: (...args: unknown[]) => void) => callbacks.add(fn),
    removeListener: (fn: (...args: unknown[]) => void) => callbacks.delete(fn),
    fire: (...args: unknown[]) => {
      for (const fn of callbacks) fn(...args);
    },
    get size() {
      return callbacks.size;
    },
  };
};
test('Запросы ограничены активной вкладкой; отмена и снятие слушателей', async () => {
  let tab = { id: 1, windowId: 2, url: 'https://example.com/' };
  const chrome = {
    tabs: { query: async () => [tab], onActivated: event(), onUpdated: event(), onRemoved: event() },
    windows: { onFocusChanged: event(), WINDOW_ID_NONE: -1 },
  };
  vi.stubGlobal('chrome', chrome);
  let called = false;
  await assert.rejects(
    readSite(async () => {
      called = true;
    }),
    /Откройте/,
  );
  assert.equal(called, false);
  tab.url = 'https://finmayak.com/';
  for (const change of [
    () => chrome.tabs.onActivated.fire({ windowId: 2, tabId: 3 }),
    () => chrome.tabs.onUpdated.fire(1, { status: 'loading' }),
    () => chrome.windows.onFocusChanged.fire(4),
    () => chrome.tabs.onRemoved.fire(1),
  ]) {
    await assert.rejects(
      readSite(async ({ ensureSite, signal }) => {
        await ensureSite();
        change();
        assert.equal(signal.aborted, true);
        await ensureSite();
      }),
      /Проверка прервана/,
    );
    assert.equal(
      chrome.tabs.onActivated.size +
        chrome.tabs.onUpdated.size +
        chrome.tabs.onRemoved.size +
        chrome.windows.onFocusChanged.size,
      0,
    );
  }
  assert.equal(
    await readSite(async ({ ensureSite }) => {
      await ensureSite();
      return 'готово';
    }),
    'готово',
  );
  vi.unstubAllGlobals();
});
