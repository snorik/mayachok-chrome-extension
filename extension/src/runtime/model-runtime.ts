import type { ModelState, ModelProgress } from '../runtime/state';
// Общий прогресс по всем файлам: процент выводится только когда известен размер каждого файла.
export function trackProgress(
  report: (progress: ModelProgress & { file?: string; loaded?: number; total?: number }) => void,
) {
  const files = new Map<string, { loaded?: number; total?: number }>();
  let launched = false;
  return (item: { file?: string; status: string; total?: number; loaded?: number }) => {
    if (launched) return;
    if (item?.status === 'load' || item?.status === 'ready') {
      launched = true;
      report({ stage: 'launch' });
      return;
    }
    if (!item?.file || !['initiate', 'download', 'progress', 'done'].includes(item.status)) return;
    const entry = files.get(item.file) || {};
    if (item.total !== undefined && Number.isFinite(item.total) && item.total > 0) entry.total = item.total;
    if (item.loaded !== undefined && Number.isFinite(item.loaded))
      entry.loaded = Math.max(entry.loaded || 0, item.loaded);
    if (item.status === 'done' && entry.total) entry.loaded = entry.total;
    files.set(item.file, entry);
    const list = [...files.values()];
    const known = list.length > 0 && list.every((file) => (file.total ?? 0) > 0);
    const overallTotal = list.reduce((sum, file) => sum + (file.total || 0), 0);
    const overallLoaded = list.reduce((sum, file) => sum + (file.loaded || 0), 0);
    report({
      stage: 'download',
      file: item.file,
      loaded: entry.loaded || 0,
      total: entry.total || 0,
      overallLoaded,
      overallTotal: Math.max(overallTotal, overallLoaded),
      percent: known ? Math.min(100, Math.floor((overallLoaded / overallTotal) * 100)) : null,
    });
  };
}

// Один экземпляр и одна подготовка независимо от числа панелей и событий вкладок.
type Model<P, O, R> = ((prompt: P, options: O) => Promise<R>) & { dispose: () => Promise<void> };
export function createModelRuntime<P, O, R>({
  load,
  clearFiles,
  publish = (_state: ModelState) => {},
}: {
  load: (progress: (item: ModelProgress) => void) => Promise<Model<P, O, R>>;
  clearFiles: () => Promise<void>;
  publish?: (state: ModelState) => void;
}) {
  let model: Model<P, O, R> | null = null;
  let pending: Promise<void> | null = null;
  let generating = false;
  let state: ModelState = { phase: 'idle' };
  const update = (next: ModelState) => {
    state = next;
    publish(state);
  };
  async function prepare(retry = false) {
    if (pending) return pending;
    if (model || (!retry && state.phase !== 'idle')) return;
    update({ phase: 'starting' });
    pending = (async () => {
      try {
        model = await Promise.resolve().then(() => load((progress) => update({ phase: 'loading', progress })));
        update({ phase: 'ready' });
      } catch (error) {
        model = null;
        update({
          phase: 'error',
          error: error instanceof Error && 'code' in error && error.code === 'WEBGPU' ? 'webgpu' : 'resources',
        });
      } finally {
        pending = null;
      }
    })();
    return pending;
  }
  return {
    get state() {
      return state;
    },
    prepare,
    async generate(prompt: P, options: O) {
      if (!model || generating || state.phase !== 'ready')
        throw new Error('Модель пока недоступна или занята. Повторите попытку.');
      generating = true;
      try {
        return await model(prompt, options);
      } catch (error) {
        // Отказ при неоднозначном вызове не означает потерю экземпляра модели.
        if (error instanceof Error && 'code' in error && error.code === 'CLARIFY') throw error;
        try {
          await model.dispose();
        } catch {
          /* Устройство могло быть потеряно. */
        }
        model = null;
        update({ phase: 'error', error: 'resources' });
        throw error;
      } finally {
        generating = false;
      }
    },
    async clear() {
      if (pending || generating || state.phase === 'deleting') throw new Error('Дождитесь завершения работы модели.');
      update({ phase: 'deleting' });
      try {
        if (model) await model.dispose();
        model = null;
        await clearFiles();
        update({ phase: 'paused' });
      } catch (error) {
        update({ phase: 'error', error: 'resources' });
        throw error;
      }
    },
  };
}
