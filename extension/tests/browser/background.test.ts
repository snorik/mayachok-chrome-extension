import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
const event = () => {
  const listeners = new Set<(...args: unknown[]) => void>();
  return {
    addListener: (fn: (...args: unknown[]) => void) => listeners.add(fn),
    removeListener: (fn: (...args: unknown[]) => void) => listeners.delete(fn),
    fire: (...args: unknown[]) => {
      for (const fn of listeners) fn(...args);
    },
  };
};
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise(setImmediate);
};
test('Координатор: граница сайта, подготовка только при открытой панели, пауза удаления и явный повтор', async () => {
  let tab = { id: 1, url: 'https://example.com/', windowId: 2 };
  let created = 0;
  let loads = 0;
  let panel = false;
  let fail = false;
  let state = { phase: 'idle' };
  const stored: Record<string, unknown> = {};
  const chrome = {
    tabs: { query: async () => [tab], onActivated: event(), onUpdated: event(), onRemoved: event() },
    windows: { onFocusChanged: event() },
    sidePanel: { setPanelBehavior: async () => {} },
    storage: {
      session: {
        get: async (keys: string | string[]) =>
          Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((k) => [k, stored[k]])),
        set: async (data: Record<string, unknown>) => Object.assign(stored, data),
        remove: async (key: string) => {
          delete stored[key];
        },
      },
    },
    offscreen: {
      createDocument: async () => {
        created++;
      },
    },
    runtime: {
      id: 'test',
      getURL: (p: string) => p,
      getContexts: async ({ contextTypes }: { contextTypes: string[] }) => {
        if (contextTypes.includes('SIDE_PANEL')) return panel ? [{}] : [];
        return created ? [{}] : [];
      },
      onInstalled: event(),
      onStartup: event(),
      onMessage: event(),
      sendMessage: async (message: { action?: string; retry?: boolean }) => {
        if (message.action === 'prepare' && (message.retry || state.phase === 'idle')) {
          loads++;
          state = fail ? { phase: 'error' } : { phase: 'ready' };
        }
        if (message.action === 'clear') state = { phase: 'paused' };
        return { result: state };
      },
    },
  };
  vi.stubGlobal('chrome', chrome);
  const command = (action: string, fromPanel = false, extra = {}) =>
    new Promise<{ result?: typeof state; error?: string }>((resolve) =>
      chrome.runtime.onMessage.fire(
        { target: 'coordinator', action, ...extra },
        fromPanel ? { id: 'test', url: 'chrome-extension://test/panel.html' } : { id: 'test' },
        resolve,
      ),
    );
  const siteEvents = async () => {
    chrome.tabs.onUpdated.fire(1, { status: 'complete' });
    chrome.tabs.onActivated.fire();
    await settle();
  };
  await import('../../src/browser/background.ts');
  await settle();
  assert.equal(created, 0);
  tab.url = 'https://finmayak.com.example.org/';
  chrome.tabs.onActivated.fire();
  await settle();
  assert.equal(created, 0);
  // S18: вход на сайт с закрытой панелью не запускает подготовку.
  tab.url = 'https://finmayak.com/';
  await siteEvents();
  assert.equal(created, 0);
  assert.ok((await command('state')).result);
  assert.equal(created, 0);
  // Открытие панели на ФинМаяке запускает подготовку без кнопки.
  assert.equal((await command('state', true)).result?.phase, 'ready');
  assert.deepEqual([created, loads], [1, 1]);
  panel = true;
  // S19: повторные события переиспользуют подготовку и готовый экземпляр.
  await siteEvents();
  assert.deepEqual([created, loads], [1, 1]);
  assert.ok(!(await command('generate', true, { tabId: 1 })).error);
  // Удаление: файлы не скачиваются немедленно; новое открытие панели запускает загрузку.
  await command('clear', true);
  await siteEvents();
  assert.equal(loads, 1);
  assert.equal(state.phase, 'paused');
  assert.equal((await command('state', true)).result?.phase, 'ready');
  assert.equal(loads, 2);
  await command('clear', true);
  panel = false;
  // Активация вкладки и восстановление с закрытой панелью не запускают подготовку.
  tab.url = 'https://example.com/';
  chrome.tabs.onActivated.fire();
  await settle();
  assert.equal((await command('state', true)).result?.phase, 'paused');
  assert.ok((await command('generate', false, { tabId: 1 })).error);
  tab.url = 'https://finmayak.com/';
  chrome.tabs.onActivated.fire();
  await settle();
  assert.equal(loads, 2);
  chrome.runtime.onStartup.fire();
  await settle();
  assert.deepEqual([created, loads], [1, 2]);
  assert.equal((await command('state', true)).result?.phase, 'ready');
  assert.equal(loads, 3);
  // S21: ошибка не повторяется автоматически; явная попытка после устранения причины доступна.
  fail = true;
  state = { phase: 'error' };
  await siteEvents();
  assert.equal(loads, 3);
  chrome.runtime.onStartup.fire();
  await settle();
  assert.equal(loads, 3);
  fail = false;
  await command('retry', true);
  assert.equal(loads, 4);
  vi.unstubAllGlobals();
});
