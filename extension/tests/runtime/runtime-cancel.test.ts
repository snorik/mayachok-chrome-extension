import { test, vi, afterEach } from 'vitest';
import assert from 'node:assert/strict';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
test('остановка генерации освобождает worker и разрешает повторную подготовку', async () => {
  type Reply = { error?: string; result?: { phase: string; error?: string } | boolean };
  type Listener = (
    message: { target: string; action: string },
    sender: { id: string },
    respond: (reply: Reply) => void,
  ) => void;
  const listeners: Listener[] = [];
  const workers: FakeWorker[] = [];
  const published: { state: { error?: string } }[] = [];
  class FakeWorker {
    last?: { action: string; id: number };
    terminated = false;
    onmessage?: (event: {
      data: { id: number; result: { phase: string } } | { state: { phase: string; error: string } };
    }) => void;
    constructor() {
      workers.push(this);
    }
    postMessage(data: { action: string; id: number }) {
      this.last = data;
    }
    terminate() {
      this.terminated = true;
    }
  }
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'test',
      onMessage: { addListener: (fn: Listener) => listeners.push(fn) },
      sendMessage: async (msg: (typeof published)[number]) => published.push(msg),
    },
  });
  await import('../../src/runtime/runtime.ts');
  const send = (action: string, extra = {}) =>
    new Promise<Reply>((resolve) =>
      listeners[0]({ target: 'model-runtime', action, ...extra }, { id: 'test' }, resolve),
    );
  const generating = send('generate');
  assert.equal(workers[0].last?.action, 'generate');
  assert.deepEqual(await send('cancel'), { result: true });
  assert.match((await generating).error ?? '', /остановлена/);
  assert.equal(workers[0].terminated, true);
  assert.equal(workers.length, 2);
  assert.deepEqual((await send('state')).result, { phase: 'error', error: 'interrupted' });
  assert.equal(published.at(-1)?.state.error, 'interrupted');
  const retry = send('prepare', { retry: true });
  assert.equal(workers[1].last?.action, 'prepare');
  assert.ok(workers[1].onmessage && workers[1].last);
  workers[1].onmessage({ data: { id: workers[1].last.id, result: { phase: 'starting' } } });
  assert.deepEqual((await retry).result, { phase: 'starting' });
  vi.useFakeTimers();
  const slow = send('generate');
  vi.advanceTimersByTime(120000);
  assert.match((await slow).error ?? '', /превышено время ожидания/);
  assert.equal(workers[1].terminated, true);
  assert.deepEqual((await send('state')).result, { phase: 'error', error: 'interrupted' });

  workers[2].onmessage?.({ data: { state: { phase: 'error', error: 'resources' } } });
  const restart = send('prepare', { retry: true });
  assert.equal(workers[2].terminated, true);
  assert.ok(workers[3].last && workers[3].onmessage);
  workers[3].onmessage({ data: { id: workers[3].last.id, result: { phase: 'starting' } } });
  assert.deepEqual((await restart).result, { phase: 'starting' });
});
