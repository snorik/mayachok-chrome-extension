import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createModelRuntime, trackProgress } from '../../src/runtime/model-runtime.ts';

test('Повторные события переиспользуют подготовку и готовый экземпляр', async () => {
  const deferred = Promise.withResolvers<(() => Promise<string>) & { dispose: () => Promise<void> }>();
  let loads = 0;
  const runtime = createModelRuntime({
    clearFiles: async () => {},
    load: () => {
      loads++;
      return deferred.promise;
    },
  });
  const first = runtime.prepare();
  const second = runtime.prepare();
  await Promise.resolve();
  assert.equal(loads, 1);
  deferred.resolve(Object.assign(async () => 'ответ', { dispose: async () => {} }));
  await Promise.all([first, second]);
  await runtime.prepare();
  assert.equal(loads, 1);
  assert.equal(runtime.state.phase, 'ready');
  assert.equal(await runtime.generate([], {}), 'ответ');
});
test('запрос уточнения не выгружает исправную модель', async () => {
  let disposed = 0;
  const model = Object.assign(
    async () => {
      throw Object.assign(new Error('Уточните запрос'), { code: 'CLARIFY' });
    },
    {
      dispose: async () => {
        disposed++;
      },
    },
  );
  const runtime = createModelRuntime({ clearFiles: async () => {}, load: async () => model });
  await runtime.prepare();
  await assert.rejects(runtime.generate([], {}), /Уточните/);
  assert.equal(runtime.state.phase, 'ready');
  assert.equal(disposed, 0);
});
test('Ошибки не запускают автоматический цикл; явная попытка разрешена', async () => {
  let loads = 0;
  const runtime = createModelRuntime({
    clearFiles: async () => {},
    load: async () => {
      loads++;
      throw Object.assign(new Error(), { code: 'WEBGPU' });
    },
  });
  await runtime.prepare();
  assert.deepEqual(runtime.state, { phase: 'error', error: 'webgpu' });
  await runtime.prepare();
  assert.equal(loads, 1);
  await runtime.prepare(true);
  assert.equal(loads, 2);
});
test('Удаление освобождает экземпляр и файлы, автоматическая попытка остаётся на паузе', async () => {
  let disposed = 0;
  let cleared = 0;
  let loads = 0;
  const runtime = createModelRuntime({
    load: async () => {
      loads++;
      return Object.assign(async () => '', {
        dispose: async () => {
          disposed++;
        },
      });
    },
    clearFiles: async () => {
      cleared++;
    },
  });
  await runtime.prepare();
  await runtime.clear();
  await runtime.prepare();
  assert.deepEqual([disposed, cleared, loads, runtime.state.phase], [1, 1, 1, 'paused']);
  await runtime.prepare(true);
  assert.equal(loads, 2);
});
test('Параллельная генерация и удаление занятой модели отклоняются', async () => {
  const deferred = Promise.withResolvers<string>();
  const runtime = createModelRuntime({
    clearFiles: async () => {},
    load: async () => Object.assign(() => deferred.promise, { dispose: async () => {} }),
  });
  await runtime.prepare();
  const generating = runtime.generate([], {});
  await assert.rejects(runtime.generate([], {}));
  await assert.rejects(runtime.clear());
  deferred.resolve('готово');
  await generating;
});
test('Потерянный экземпляр становится ошибкой, а не готовой моделью', async () => {
  let disposed = 0;
  const runtime = createModelRuntime({
    clearFiles: async () => {},
    load: async () =>
      Object.assign(
        async () => {
          throw new Error('device lost');
        },
        {
          dispose: async () => {
            disposed++;
          },
        },
      ),
  });
  await runtime.prepare();
  await assert.rejects(runtime.generate([], {}));
  assert.equal(runtime.state.phase, 'error');
  assert.equal(disposed, 1);
});

test('Прогресс: процент только при известных размерах, затем отдельный локальный запуск', () => {
  const reports: import('../../src/runtime/state').ModelProgress[] = [];
  const track = trackProgress((item) => reports.push(item));
  track({ status: 'initiate', file: 'config.json' });
  track({ status: 'progress', file: 'config.json', loaded: 100, total: 200 });
  track({ status: 'progress', file: 'model.onnx', loaded: 300, total: 300 });
  track({ status: 'done', file: 'config.json', total: 200, loaded: 50 });
  track({ status: 'progress', file: 'tokenizer.json', loaded: 20 });
  track({ status: 'load', file: 'model.onnx' });
  track({ status: 'progress', file: 'late.bin', loaded: 1, total: 2 });
  assert.deepEqual(
    reports.map((item) => item.percent),
    [null, 50, 80, 100, null, undefined],
  );
  assert.equal(reports.at(-1)?.stage, 'launch');
  assert.equal(reports.length, 6);
  const cache: typeof reports = [];
  trackProgress((item) => cache.push(item))({ status: 'progress', file: 'a', loaded: 5 });
  assert.equal(cache[0].percent, null);
  assert.equal(cache[0].overallTotal, 5);
});

test('Синхронный отказ загрузчика также допускает явную повторную попытку', async () => {
  let attempts = 0;
  const runtime = createModelRuntime({
    clearFiles: async () => {},
    load: () => {
      attempts++;
      throw new Error('failed');
    },
  });
  await runtime.prepare();
  await runtime.prepare(true);
  assert.equal(attempts, 2);
});
