import type { ExtensionMessage, ModelState } from '../runtime/state';
let worker: Worker;
let failed = false;
let sequence = 0;
const pending = new Map<number, (reply: unknown) => void>();
let state: ModelState = { phase: 'idle' };
let generationId: number | null = null;
let generationTimer: ReturnType<typeof setTimeout> | null = null;
const GENERATION_TIMEOUT_MS = 120_000;
function clearGeneration() {
  generationId = null;
  if (generationTimer !== null) clearTimeout(generationTimer);
  generationTimer = null;
}
function publish() {
  void chrome.runtime.sendMessage({ target: 'runtime-state', state }).catch(() => {});
}
function stopGeneration(message: string) {
  if (generationId === null) return false;
  clearGeneration();
  worker.terminate();
  for (const respond of pending.values()) respond({ error: message });
  pending.clear();
  startWorker();
  state = { phase: 'error', error: 'interrupted' };
  publish();
  return true;
}
function startWorker() {
  worker = new Worker('model-bundle.js', { type: 'module' });
  failed = false;
  worker.onmessage = ({ data }: MessageEvent<import('./state').WorkerReply>) => {
    if ('target' in data) {
      void chrome.runtime.sendMessage(data).catch(() => {});
      return;
    }
    if ('state' in data) {
      state = data.state;
      publish();
      return;
    }
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.id === generationId) clearGeneration();
    request(data.error ? { error: data.error } : { result: data.result });
  };
  worker.onerror = () => {
    clearGeneration();
    failed = true;
    state = { phase: 'error', error: 'resources' };
    for (const respond of pending.values()) respond({ error: 'Не удалось запустить модель. Повторите попытку.' });
    pending.clear();
    publish();
  };
}
startWorker();
chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.target !== 'model-runtime') return;
  if (message.action === 'state') {
    respond({ result: state });
    return;
  }
  if (message.action === 'cancel') {
    respond({ result: stopGeneration('Подготовка ответа остановлена. Повторите запуск модели.') });
    return;
  }
  // После аварии WASM повторный load в том же Worker может снова получить Aborted().
  const restart =
    state.phase === 'error' && state.error === 'resources' && message.action === 'prepare' && message.retry;
  if (failed || restart) {
    if ((message.action === 'prepare' && message.retry) || message.action === 'clear') {
      worker.terminate();
      clearGeneration();
      for (const complete of pending.values()) complete({ error: 'Модель перезапущена. Повторите запрос.' });
      pending.clear();
      startWorker();
      state = { phase: 'starting' };
    } else {
      respond({ error: 'Модель недоступна. Повторите подготовку.' });
      return;
    }
  }
  const id = ++sequence;
  pending.set(id, respond);
  if (message.action === 'generate') {
    if (generationId !== null) {
      pending.delete(id);
      respond({ error: 'Модель уже готовит ответ.' });
      return;
    }
    generationId = id;
    generationTimer = setTimeout(
      () => stopGeneration('Подготовка ответа остановлена: превышено время ожидания. Повторите запуск модели.'),
      GENERATION_TIMEOUT_MS,
    );
  }
  worker.postMessage({ ...message, id });
  return true;
});
