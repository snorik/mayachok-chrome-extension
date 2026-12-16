import { test, expect } from 'vitest';
import { clearModelCache } from '../../src/runtime/model-cache.ts';

const model = 'https://huggingface.co/example/qwen/resolve/' + 'a'.repeat(40) + '/';
const record = { model, model_lib: 'chrome-extension://example/qwen.wasm' };
function fixture(urls: string[], stuck = false) {
  const cache = {
    keys: async () => urls.map((url) => new Request(url)),
    delete: async (req: { url: string }) => {
      if (!stuck) urls.splice(urls.indexOf(req.url), 1);
      return !stuck;
    },
  };
  return { has: async (name: string) => name === 'webllm/model', open: async () => cache };
}
test('удаление без сети не требует полного индекса и сохраняет другие ревизии', async () => {
  for (const index of [[], [model + 'tensor-cache.json']]) {
    const other = model.replace('a'.repeat(40), 'b'.repeat(40)) + 'params.bin';
    const urls = [...index, model + 'params_shard_19.bin', other];
    await clearModelCache(fixture(urls), record);
    expect(urls).toEqual([other]);
  }
});
test('отказ удаления и отсутствие закреплённой ревизии не выдаются за успех', async () => {
  const storage = fixture([model + 'tensor-cache.json'], true);
  await expect(clearModelCache(storage, record)).rejects.toThrow('удалить');
  await expect(clearModelCache(storage, { ...record, model: 'https://huggingface.co/' })).rejects.toThrow('ревизию');
});
