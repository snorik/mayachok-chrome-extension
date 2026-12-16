interface ModelStorage {
  has(name: string): Promise<boolean>;
  open(name: string): Promise<{ keys(): Promise<readonly Request[]>; delete(request: Request): Promise<boolean> }>;
}
// WebLLM 0.2.89 хранит конфигурацию и части весов в Cache Storage.
// Не загружаем индекс для удаления: после обрыва он может отсутствовать.
export async function clearModelCache(storage: ModelStorage, record: { model: string; model_lib: string }) {
  const base = new URL(record.model);
  if (!base.pathname.endsWith('/') || !/\/resolve\/[a-f0-9]{40}\/$/.test(base.pathname)) {
    throw new Error('Не удалось проверить ревизию модели.');
  }
  for (const name of ['webllm/config', 'webllm/model', 'webllm/wasm']) {
    if (!(await storage.has(name))) continue;
    const cache = await storage.open(name);
    const matches = (request: Request) =>
      name === 'webllm/wasm' ? request.url === record.model_lib : request.url.startsWith(base.href);
    const entries = (await cache.keys()).filter(matches);
    await Promise.all(entries.map((request: Request) => cache.delete(request)));
    if ((await cache.keys()).some(matches)) throw new Error('Не удалось удалить все файлы модели.');
  }
}
