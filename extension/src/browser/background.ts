import type { ExtensionMessage, ModelState, RuntimeResponse, RuntimeResults } from '../runtime/state';
import { isFinmayak } from './site-context.ts';

let creating: Promise<void> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let contextError: ModelState | null = null;
const serialized = <T>(operation: () => Promise<T>) => {
  const result = queue.then(operation);
  queue = result.catch(() => {});
  return result;
};
async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}
async function ensureRuntime() {
  if (creating) return creating;
  creating = (async () => {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL('runtime.html')],
    });
    if (!contexts.length)
      await chrome.offscreen.createDocument({
        url: 'runtime.html',
        reasons: ['WORKERS'],
        justification: 'Запуск Web Worker с локальной WebGPU-моделью независимо от боковой панели.',
      });
  })();
  try {
    await creating;
  } finally {
    creating = null;
  }
}
async function model<A extends Exclude<keyof RuntimeResults, 'retry'>>(action: A, data: Record<string, unknown> = {}) {
  const response: RuntimeResponse<RuntimeResults[A]> | undefined = await chrome.runtime.sendMessage({
    target: 'model-runtime',
    action,
    ...data,
  });
  if (response?.error !== undefined) throw new Error(response.error);
  if (!response) throw new Error('Локальная модель не отвечает. Повторите попытку.');
  return response.result;
}
async function panelOpen() {
  try {
    return (
      (
        await chrome.runtime.getContexts({
          contextTypes: ['SIDE_PANEL'],
          documentUrls: [chrome.runtime.getURL('panel.html')],
        })
      ).length > 0
    );
  } catch {
    return false;
  }
}
// Открытием панели считается сообщение от её страницы; прочие события вкладок подготовку начинают только при уже открытой панели.
async function reconcile(retry = false, opened = false) {
  const tab = await activeTab();
  const onSite = isFinmayak(tab?.url);
  const stored = await chrome.storage.session.get(['siteVisit', 'modelPaused', 'runtimeFailed']);
  const entered = onSite && stored.siteVisit !== true;
  const paused = (entered ? false : stored.modelPaused === true) && !opened;
  await chrome.storage.session.set({ siteVisit: onSite, modelPaused: paused });
  if (!onSite || (!retry && (stored.runtimeFailed || paused))) return;
  if (!opened && !(await panelOpen())) return;
  if (retry) {
    contextError = null;
    await chrome.storage.session.remove('runtimeFailed');
  }
  try {
    await ensureRuntime();
    // Вкладка могла измениться за время создания документа.
    if (!isFinmayak((await activeTab())?.url)) return;
    const state = await model('state');
    await model('prepare', { retry: retry || state.phase === 'paused' });
  } catch {
    contextError = { phase: 'error', error: 'resources' };
    await chrome.storage.session.set({ runtimeFailed: true });
    void chrome.runtime.sendMessage({ target: 'runtime-state', state: contextError }).catch(() => {});
  }
}
const changed = () => {
  void serialized(() => reconcile()).catch(console.warn);
};
async function enablePanel() {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  changed();
}
chrome.runtime.onInstalled.addListener(() => {
  void enablePanel();
});
chrome.runtime.onStartup.addListener(() => {
  void enablePanel();
});
chrome.tabs.onActivated.addListener(changed);
chrome.tabs.onUpdated.addListener((_id, change) => {
  if (change.url || change.status === 'complete') changed();
});
chrome.tabs.onRemoved.addListener(changed);
chrome.windows.onFocusChanged.addListener(changed);
// Также восстанавливает состояние после выгрузки service worker.
changed();
chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.target !== 'coordinator') return;
  const opened = typeof sender.url === 'string' && sender.url.endsWith('/panel.html');
  void (async () => {
    if (message.action === 'state') {
      if (opened) await serialized(() => reconcile(false, true));
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
      return (
        contextError ||
        (contexts.length
          ? await model('state')
          : {
              phase: (await chrome.storage.session.get('runtimeFailed')).runtimeFailed ? 'error' : 'idle',
              error: 'resources',
            })
      );
    }
    if (message.action === 'generate') {
      const tab = await activeTab();
      if (!isFinmayak(tab?.url) || tab.id !== message.tabId)
        throw new Error('Проверка прервана: вкладка сайта изменилась.');
      const result = await model('generate', { prompt: message.prompt, options: message.options });
      const current = await activeTab();
      if (current?.id !== tab.id || current?.url !== tab.url || !isFinmayak(current?.url))
        throw new Error('Проверка прервана: вкладка сайта изменилась.');
      return result;
    }
    if (message.action === 'cancel') {
      if (!opened) throw new Error('Откройте панель, чтобы остановить ответ.');
      return model('cancel');
    }
    return serialized(async () => {
      if (message.action === 'retry') {
        if (!isFinmayak((await activeTab())?.url)) throw new Error('Откройте «ФинМаяк» и повторите попытку.');
        await chrome.storage.session.set({ modelPaused: false });
        if (!opened && !(await panelOpen())) throw new Error('Откройте панель на ФинМаяке и повторите попытку.');
        await reconcile(true, opened);
        return contextError || (await model('state'));
      }
      if (message.action === 'clear') {
        await chrome.storage.session.set({ modelPaused: true });
        await ensureRuntime();
        return model('clear');
      }
      throw new Error('Неизвестное действие.');
    });
  })().then(
    (result) => respond({ result }),
    (error: unknown) => respond({ error: error instanceof Error ? error.message : 'Модель недоступна.' }),
  );
  return true;
});
