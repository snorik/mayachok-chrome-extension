import { isFinmayak } from './site-context.ts';

export async function readSite<T>(
  operation: (context: { ensureSite: () => Promise<void>; signal: AbortSignal }) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let tabId: number | undefined;
  let windowId: number | undefined;
  const cancel = () => controller.abort();
  const onActivated = (info: chrome.tabs.OnActivatedInfo) => {
    if (info.windowId === windowId && info.tabId !== tabId) cancel();
  };
  const onUpdated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
    if (id === tabId && (change.url || change.status === 'loading')) cancel();
  };
  const onRemoved = (id: number) => {
    if (id === tabId) cancel();
  };
  const onFocus = (id: number) => {
    if (id !== chrome.windows.WINDOW_ID_NONE && id !== windowId) cancel();
  };
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    tabId = tab?.id;
    windowId = tab?.windowId;
    const ensureSite = async () => {
      const [current] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (controller.signal.aborted || current?.id !== tabId || !isFinmayak(current?.url))
        throw new Error('Откройте «ФинМаяк» в текущей вкладке и повторите проверку.');
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.windows.onFocusChanged.addListener(onFocus);
    await ensureSite();
    return await operation({ ensureSite, signal: controller.signal });
  } catch (error) {
    throw new Error(
      controller.signal.aborted
        ? 'Проверка прервана: вкладка сайта изменилась.'
        : (error instanceof Error && error.message) || 'Не удалось проверить каталог.',
    );
  } finally {
    chrome.tabs.onActivated.removeListener(onActivated);
    chrome.tabs.onUpdated.removeListener(onUpdated);
    chrome.tabs.onRemoved.removeListener(onRemoved);
    chrome.windows.onFocusChanged.removeListener(onFocus);
  }
}
export interface SiteRequest {
  fetchPage?: (url: string, options: RequestInit) => Promise<Response>;
  ensureSite: () => Promise<void>;
  signal?: AbortSignal;
}
