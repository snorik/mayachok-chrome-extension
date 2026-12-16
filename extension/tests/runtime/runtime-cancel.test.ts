import { test } from 'vitest';
import assert from 'node:assert/strict';

test('остановка генерации освобождает worker и разрешает повторную подготовку', async () => {
  const listeners = [];
  const workers = [];
  const published = [];
  globalThis.Worker = class {
    constructor() {
      workers.push(this);
    }
    postMessage(data) {
      this.last = data;
    }
    terminate() {
      this.terminated = true;
    }
  };
  globalThis.chrome = {
    runtime: {
      id: 'test',
      onMessage: { addListener: (fn) => listeners.push(fn) },
      sendMessage: async (msg) => published.push(msg),
    },
  };
  await import('../../src/runtime/runtime.ts');
  const send = (action, extra = {}) =>
    new Promise((resolve) => listeners[0]({ target: 'model-runtime', action, ...extra }, { id: 'test' }, resolve));
  const generating = send('generate');
  assert.equal(workers[0].last.action, 'generate');
  assert.deepEqual(await send('cancel'), { result: true });
  assert.match((await generating).error, /остановлена/);
  assert.equal(workers[0].terminated, true);
  assert.equal(workers.length, 2);
  assert.equal((await send('state')).result.error, 'interrupted');
  assert.equal(published.at(-1).state.error, 'interrupted');
  const retry = send('prepare', { retry: true });
  assert.equal(workers[1].last.action, 'prepare');
  workers[1].onmessage({ data: { id: workers[1].last.id, result: { phase: 'starting' } } });
  assert.equal((await retry).result.phase, 'starting');
  const nativeTimeout = globalThis.setTimeout;
  let expire;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 120000) {
      expire = fn;
      return {};
    }
    return nativeTimeout(fn, ms, ...args);
  };
  let slow;
  try {
    slow = send('generate');
  } finally {
    globalThis.setTimeout = nativeTimeout;
  }
  assert.equal(typeof expire, 'function');
  expire();
  assert.match((await slow).error, /превышено время ожидания/);
  assert.equal(workers[1].terminated, true);
  assert.equal((await send('state')).result.error, 'interrupted');
  delete globalThis.Worker;
  delete globalThis.chrome;
});
