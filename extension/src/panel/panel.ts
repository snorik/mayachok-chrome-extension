import { emptyDialogue, readDialogue, isFundReference, historyKeys } from '../dialogue/state';
import { isRecord } from '../validation';
import type { ReviewGenerator, ToolGenerator, Conditional, ChatMessage } from '../application/context';
import { ui } from './elements';
import { answerQuestion } from '../application/answer-question';
import { nextField, type Preferences } from '../dialogue/preferences';
import type { ExtensionMessage, ModelState, RuntimeResponse, RuntimeResults } from '../runtime/state';
import { CalculationError } from '../domain/calculations.ts';
import { persistConversation, validPendingFundResearch } from '../dialogue/conversation.ts';
import { getHints, createHintCycle } from './suggestions.ts';
import { describeTool } from './answer-status.ts';
import { isFinmayak } from '../browser/site-context.ts';
import { doubtFallback } from '../domain/risk.ts';
import { nextStep } from '../dialogue/intent.ts';
import { splitFundCards } from './fund-cards.ts';
import { splitFundLinks } from './trusted-links.ts';
import { isLessonTopic } from '../tools/education-tool';

let runtimeState: ModelState = { phase: 'idle' };
const settings = ui.dialog;
ui.settingsOpen.addEventListener('click', () => settings.showModal());
ui.close.addEventListener('click', () => settings.close());

async function requestRuntime<A extends Exclude<keyof RuntimeResults, 'prepare'>>(
  action: A,
  data: Record<string, unknown> = {},
) {
  const response: RuntimeResponse<RuntimeResults[A]> | undefined = await chrome.runtime.sendMessage({
    target: 'coordinator',
    action,
    ...data,
  });
  if (response?.error !== undefined) throw new Error(response.error);
  if (!response) throw new Error('Модель не отвечает. Повторите попытку.');
  return response.result;
}
let activeProgress: string | null = null;
function generator(...args: Parameters<ReviewGenerator>): ReturnType<ReviewGenerator>;
function generator(...args: Parameters<ToolGenerator>): ReturnType<ToolGenerator>;
function generator(prompt: unknown, options: unknown) {
  const progressId = crypto.randomUUID();
  activeProgress = progressId;
  ui.stopAnswer.hidden = false;
  return requestRuntime('generate', {
    prompt,
    options: { ...(options as object), progressId },
    tabId: siteTabId,
  }).finally(() => {
    if (activeProgress === progressId) {
      activeProgress = null;
      ui.stopAnswer.hidden = true;
    }
  });
}
let dialogue = emptyDialogue();
let messages: ChatMessage[] = [];
let busy = false;
let clearingChat = false;
let preferences: Preferences = {};
let awaitingConfirmation = false;
let pendingConditional: Conditional | null = null;
let pendingFundResearch: string | null = null;
let onSite = false;
let siteEpoch = 0;
let siteTabId: number | undefined;
let siteUrl: string | undefined;
let refreshSequence = 0;
async function refreshSite() {
  const sequence = ++refreshSequence;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (sequence !== refreshSequence) return onSite;
  const next = isFinmayak(tab?.url);
  if (next !== onSite || siteTabId !== tab?.id || siteUrl !== tab?.url) siteEpoch++;
  onSite = next;
  siteTabId = tab?.id;
  siteUrl = tab?.url;
  const ready = runtimeState.phase === 'ready';
  const preparing = ['starting', 'loading', 'deleting'].includes(runtimeState.phase);
  ui.outside.hidden = onSite;
  ui.welcome.hidden = !onSite || ready;
  const enteringChat = ui.chat.hidden && onSite && ready;
  ui.chat.hidden = !onSite || !ready;
  if (enteringChat) ui.messages.scrollTop = ui.messages.scrollHeight;
  ui.question.disabled = !onSite || !ready;
  ui.send.disabled = !onSite || !ready || busy || clearingChat;
  ui.load.hidden = !['error', 'paused'].includes(runtimeState.phase);
  ui.load.disabled = !onSite || preparing;
  ui.clearModel.disabled = preparing || busy;
  const item = runtimeState.phase === 'loading' ? runtimeState.progress : undefined;
  const preparingModel =
    runtimeState.phase === 'loading' && ['prepare', 'restore', 'shaders'].includes(item?.stage ?? '');
  const fetchingModel = runtimeState.phase === 'loading' && item?.stage === 'fetch';
  const downloading = runtimeState.phase === 'loading' && item?.stage !== 'launch' && !preparingModel;
  const launching = runtimeState.phase === 'loading' && item?.stage === 'launch';
  const labels = {
    idle: 'Готовим помощника…',
    starting: 'Проверяем устройство и запускаем модель…',
    loading: fetchingModel
      ? 'Проверяю и загружаю файлы модели…'
      : preparingModel
        ? 'Подготавливаю модель на вашем устройстве…'
        : launching
          ? 'Запускаю модель на вашем устройстве…'
          : 'Загружаю файлы модели с Hugging Face…',
    ready: '',
    deleting: 'Удаляем файлы модели…',
    paused: 'Файлы удалены. Новая загрузка начнётся при следующем открытии панели на ФинМаяке или по кнопке ниже.',
    error:
      runtimeState.phase === 'error' && runtimeState.error === 'interrupted'
        ? 'Подготовка ответа остановлена. Чтобы продолжить, повторите запуск модели.'
        : runtimeState.phase === 'error' && runtimeState.error === 'webgpu'
          ? 'Для работы необходим WebGPU с поддержкой shader-f16. Откройте каталог напрямую или повторите попытку на совместимом устройстве. Облачная модель не используется.'
          : 'Модель не запустилась. Проверьте подключение и ресурсы устройства, затем повторите попытку или откройте каталог напрямую. Облачная модель не используется.',
  };
  ui.status.textContent = labels[runtimeState.phase] || '';
  ui.progress.hidden = !['starting', 'loading'].includes(runtimeState.phase);
  // Процент показывается только когда известен размер каждого файла; иначе неопределённое состояние.
  if ((fetchingModel || downloading || preparingModel) && item?.percent != null && Number.isFinite(item.percent)) {
    ui.progress.max = 100;
    ui.progress.value = item.percent;
  } else ui.progress.removeAttribute('value');
  const size = (bytes: number) =>
    bytes >= 1024 ** 3
      ? `${(bytes / 1024 ** 3).toFixed(2).replace('.', ',')} ГБ`
      : `${Math.round(bytes / 1024 / 1024)} МБ`;
  const stageLabels: Record<string, string> = {
    fetch: 'Загрузка файлов',
    restore: 'Загрузка модели из кэша',
    shaders: 'Подготовка графических ресурсов',
  };
  const stageLabel = stageLabels[item?.stage ?? ''];
  ui.detail.textContent = stageLabel
    ? item?.percent != null && Number.isFinite(item.percent)
      ? `${stageLabel}: ${item.percent}%.`
      : `${stageLabel}; точный прогресс пока неизвестен.`
    : preparingModel
      ? 'Подготовка выполняется; точный прогресс пока неизвестен.'
      : launching
        ? 'Файлы получены, модель запускается локально.'
        : !downloading
          ? ''
          : item?.percent != null && Number.isFinite(item.percent)
            ? `Загружено ${item.percent}% · ${size(item.overallLoaded ?? 0)} из ${size(item.overallTotal ?? 0)}`
            : item?.stage
              ? 'Скачиваю файлы; точный прогресс пока неизвестен.'
              : '';
  if (onSite && ready && !busy) hints.start();
  else hints.stop();
  return onSite;
}
const hints = createHintCycle(ui.question, () => matchMedia('(prefers-reduced-motion: reduce)').matches);
// Индикатор и статус стоят на месте будущего сообщения Маячка, а не под полем ввода.
function setWork(label: string) {
  ui.pending.hidden = false;
  ui.stopAnswer.hidden = !activeProgress;
  ui.chatStatus.textContent = label;
  if (ui.announcer.textContent !== label) ui.announcer.textContent = label;
  ui.messages.scrollTop = ui.messages.scrollHeight;
}
function endWork() {
  ui.pending.hidden = true;
  ui.announcer.textContent = '';
}
ui.stopAnswer.addEventListener('click', () => {
  void requestRuntime('cancel').catch(() => {});
});
async function requireSite(epoch: number) {
  await refreshSite();
  if (!onSite || (epoch !== undefined && epoch !== siteEpoch))
    throw new Error('Проверка прервана: вкладка сайта изменилась.');
}
chrome.tabs.onActivated.addListener(() => {
  void refreshSite();
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (id === siteTabId && (change.url || change.status === 'loading')) siteEpoch++;
  void refreshSite();
});
chrome.windows.onFocusChanged.addListener(() => {
  void refreshSite();
});
chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.target === 'answer-progress' && message.progressId === activeProgress && busy)
    setWork(describeTool(message.stage));
  if (message.target === 'runtime-state') {
    runtimeState = message.state;
    void refreshSite();
  }
});
void requestRuntime('state')
  .then((state) => {
    runtimeState = state;
    return refreshSite();
  })
  .catch(() => {
    runtimeState = { phase: 'error', error: 'resources' };
    void refreshSite();
  });
chrome.tabs.onRemoved.addListener(() => {
  void refreshSite();
});
void refreshSite();

function render() {
  const container = ui.messageList;
  ui.intro.hidden = messages.length > 0;
  const previousCount = container.childElementCount;
  container.replaceChildren();
  for (const message of messages) {
    const item = document.createElement('div');
    item.className = 'message';
    item.dataset.role = message.role;
    const author = document.createElement('strong');
    author.textContent = message.role === 'user' ? 'Вы' : 'Маячок';
    item.append(author);
    const appendText = (target: HTMLElement, text: string) => {
      const parts = message.role === 'assistant' ? splitFundLinks(text, message.links) : [{ text, href: null }];
      for (const part of parts) {
        if (part.href) {
          const labels: Record<string, string> = {
            '#chart': 'Доходность фонда',
            '#mrar': 'Рейтинг фонда',
            '#costs': 'Расходы фонда',
            '#holdings': 'Состав фонда',
            '#analytics': 'Аналитика фонда',
            '#flows': 'Приток и отток средств',
          };
          const link = document.createElement('a');
          link.href = part.href;
          link.textContent =
            labels[new URL(part.href).hash] ||
            (part.href.includes('/funds/')
              ? 'Страница фонда в ФинМаяке'
              : part.href.includes('/groups')
                ? 'Группа фондов в ФинМаяке'
                : part.href.includes('/market')
                  ? 'Рынок фондов в ФинМаяке'
                  : part.href.includes('/companies/')
                    ? 'Управляющая компания в ФинМаяке'
                    : 'Справка ФинМаяка');
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          target.append(link);
        } else target.append(document.createTextNode(part.text));
      }
    };
    for (const part of splitFundCards(message.content, message.funds, message.fundDescriptions)) {
      if (!part.card) {
        appendText(item, part.text);
        continue;
      }
      const card = document.createElement('section');
      card.className = 'fund-card';
      const title = document.createElement('h3');
      title.textContent = part.card[0];
      card.append(title);
      let rows: HTMLElement = card;
      if (part.highlights) {
        for (const text of part.highlights) {
          const row = document.createElement('p');
          row.className = 'fund-card-row';
          row.textContent = text;
          card.append(row);
        }
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Все показатели и ссылка на фонд';
        details.append(summary);
        card.append(details);
        rows = details;
      }
      for (const line of part.card
        .slice(1)
        .flatMap((line) => line.split(/(?<=\.) (?=[А-ЯЁ])/u))
        .filter(Boolean)) {
        const row = document.createElement('p');
        row.className = 'fund-card-row';
        appendText(row, line);
        rows.append(row);
      }
      item.append(card);
    }
    if (busy && container.childElementCount >= previousCount) item.classList.add('new');
    container.append(item);
  }
  ui.messages.scrollTop = ui.messages.scrollHeight;
}

// Записи каталога и результаты сравнения существуют только в текущем сеансе.
let historyReadable = true;
async function save() {
  if (!historyReadable) return;
  const saved = await persistConversation(chrome.storage.local, {
    messages,
    dialogue: { ...dialogue, preferences, awaitingConfirmation, pendingConditional, pendingFundResearch },
  });
  if (saved) {
    ui.historyWarning.hidden = true;
  } else {
    ui.historyWarning.textContent =
      'Не удалось сохранить диалог. Последние сообщения могут исчезнуть при закрытии панели.';
    ui.historyWarning.hidden = false;
  }
}
function isConditional(value: unknown): value is Conditional {
  if (
    !value ||
    typeof value !== 'object' ||
    !('question' in value) ||
    typeof value.question !== 'string' ||
    value.question.length > 2000 ||
    !('params' in value)
  )
    return false;
  const { params } = value;
  return (
    params !== null &&
    typeof params === 'object' &&
    !Array.isArray(params) &&
    'amount' in params &&
    'rate_percent' in params &&
    'months' in params &&
    Object.values(params).every(Number.isFinite)
  );
}
function isSavedMessage(m: unknown): m is ChatMessage {
  if (!isRecord(m) || typeof m.content !== 'string') return false;
  if (
    m.role !== 'user' &&
    !(m.role === 'assistant' && m.verified === true && !m.transient && (!Array.isArray(m.funds) || !m.funds.length))
  )
    return false;
  return (
    ['transient', 'confirmAmount', 'offerExamples', 'verified'].every(
      (key) => m[key] === undefined || typeof m[key] === 'boolean',
    ) &&
    (m.explainedTopic === undefined || isLessonTopic(m.explainedTopic)) &&
    ['asked', 'persistentContent'].every((key) => m[key] == null || typeof m[key] === 'string') &&
    ['links', 'fundDescriptions'].every(
      (key) =>
        m[key] === undefined || (Array.isArray(m[key]) && m[key].every((item: unknown) => typeof item === 'string')),
    ) &&
    (m.excludedIds === undefined || (Array.isArray(m.excludedIds) && m.excludedIds.every(Number.isSafeInteger))) &&
    (m.funds === undefined || (Array.isArray(m.funds) && m.funds.every(isFundReference)))
  );
}
const historyReady = chrome.storage.local
  .get(historyKeys)
  .then((stored) => {
    const restored = readDialogue(stored);
    dialogue = restored.dialogue;
    const saved = restored.saved;
    preferences = restored.preferences;
    pendingConditional = isConditional(saved.pendingConditional) ? saved.pendingConditional : null;
    pendingFundResearch = validPendingFundResearch(saved.pendingFundResearch);
    awaitingConfirmation =
      saved.awaitingConfirmation === true &&
      preferences.risk === 'accept' &&
      !preferences.hard_loss_limit &&
      nextStep(preferences) === null;
    if (Array.isArray(stored.messages)) {
      messages = stored.messages.filter(isSavedMessage);
    }
    render();
  })
  .catch(() => {
    historyReadable = false;
    ui.historyWarning.textContent =
      'Не удалось прочитать историю. Новые сообщения пока не сохраняются. Откройте панель заново для повторной попытки.';
    ui.historyWarning.hidden = false;
  });

ui.load.addEventListener('click', async () => {
  if (!(await refreshSite())) return;
  ui.load.disabled = true;
  try {
    runtimeState = await requestRuntime('retry');
  } catch {
    runtimeState = { phase: 'error', error: 'resources' };
  }
  await refreshSite();
});

ui.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  await historyReady;
  if (
    runtimeState.phase !== 'ready' ||
    busy ||
    clearingChat ||
    !(await refreshSite()) ||
    runtimeState.phase !== 'ready' ||
    busy ||
    clearingChat
  )
    return;
  const epoch = siteEpoch;
  const preferencesBefore = structuredClone(preferences);
  const input = ui.question.value.trim();
  const question = input;
  if (!question) return;
  const pendingBefore = pendingFundResearch;
  const conditional = pendingConditional;
  const confirmed = awaitingConfirmation;
  const researchFollowup = !!pendingBefore;
  busy = true;
  const submit = ui.send;
  submit.disabled = true;
  ui.clearChat.disabled = true;
  ui.clearModel.disabled = true;
  ui.question.value = '';
  messages.push({ role: 'user', content: input });
  render();
  hints.stop();
  setWork(describeTool('think'));
  try {
    await save();
    const result = await answerQuestion({
      question,
      dialogue,
      messages,
      preferences,
      suggestionFunds: dialogue.list,
      siteUrl: siteUrl ?? null,
      conditional,
      confirmed,
      pendingBefore,
      researchFollowup,
      pendingFundResearch,
      generator,
      setWork,
      requireSite: () => requireSite(epoch),
    });
    ({ dialogue, preferences, pendingConditional, pendingFundResearch, awaitingConfirmation } = result);
    messages.push(result.reply);
    await save();
    render();
    endWork();
    hints.set(getHints(dialogue.list, true));
  } catch (error) {
    preferences = preferencesBefore;
    awaitingConfirmation = false;
    pendingConditional = null;
    if (researchFollowup) pendingFundResearch = pendingBefore;
    const known = [
      'Подготовка ответа остановлена',
      'Не удалось подтвердить число',
      'Уточните',
      'Подробности фонда недоступны',
      'Формат подробностей фонда',
      'Данные рынка недоступны',
      'Формат данных рынка',
      'Данные групп фондов недоступны',
      'Формат групп фондов',
      'Данные управляющих компаний неоднозначны',
      'Данные управляющей компании недоступны',
      'Формат данных управляющей компании',
      'Запрос подробностей прерван',
      'Откройте «ФинМаяк»',
      'Проверка прервана',
      'Каталог недоступен',
      'Формат каталога',
      'Неполные данные',
      'Некорректные данные',
      'Каталог изменился',
      'Каталог загружен не полностью',
      'Чтобы сравнивать показатели',
      'Недостаточно данных о доходности',
    ];
    let message =
      error instanceof CalculationError
        ? error.message
        : ((error instanceof Error ? error.message : undefined)?.startsWith('Уточните')
            ? doubtFallback(question)
            : null) ||
          (error instanceof Error && known.some((prefix) => error.message.startsWith(prefix))
            ? error.message
            : 'Не удалось обработать запрос на устройстве. Перезагрузите панель и повторите попытку или откройте каталог напрямую.');
    let asked: string | null = null;
    if (
      /^Уточните запрос:|^Уточните условия: (?:не удалось подтвердить значения|ни одно значение не удалось подтвердить)/u.test(
        message,
      )
    ) {
      message = /сотк[ауи]/iu.test(question)
        ? 'Под «соткой» вы имеете в виду сто тысяч рублей или другую сумму?'
        : /вклад|депозит/iu.test(question)
          ? 'Что для вас важнее во вкладе — возможность забрать деньги к сроку или отсутствие риска потери?'
          : /сравн|дешев|хуже|лучше/iu.test(question)
            ? 'Какие фонды сравнить и что для вас важнее — расходы, состав или риск?'
            : (asked = nextStep(preferences)) || 'Что именно вы хотите узнать о фондах?';
      if (asked)
        dialogue = {
          ...dialogue,
          awaiting: nextField(preferences),
          pending: asked,
          intent: 'selection',
          unitValue: undefined,
        };
    }
    hints.set(getHints(dialogue.list), { keep: true });
    messages.push({
      role: 'assistant',
      content: message,
      verified: true,
      asked,
    });
    await save();
    render();
  } finally {
    endWork();
    busy = false;
    ui.clearChat.disabled = false;
    await refreshSite();
  }
});

// Enter отправляет, Shift+Enter переносит строку, композиция IME не отправляет.
ui.question.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (runtimeState.phase === 'ready' && !busy && onSite) ui.form.requestSubmit();
});

ui.clearChat.addEventListener('click', async () => {
  await historyReady;
  if (busy || clearingChat) return;
  clearingChat = true;
  ui.clearChat.disabled = true;
  ui.send.disabled = true;
  try {
    await chrome.storage.local.remove(historyKeys);
    historyReadable = true;
    ui.historyWarning.hidden = true;
    dialogue = emptyDialogue();
    messages = [];
    preferences = {};
    awaitingConfirmation = false;
    pendingConditional = null;
    pendingFundResearch = null;
    render();
    hints.set(getHints());
    ui.settingsStatus.textContent = 'История диалога удалена.';
  } catch {
    ui.settingsStatus.textContent = 'Не удалось удалить историю.';
  } finally {
    clearingChat = false;
    ui.clearChat.disabled = false;
    await refreshSite();
  }
});

ui.clearModel.addEventListener('click', async () => {
  if (busy || ['starting', 'loading', 'deleting'].includes(runtimeState.phase)) return;
  ui.clearModel.disabled = true;
  try {
    runtimeState = await requestRuntime('clear');
    ui.settingsStatus.textContent =
      'Файлы модели удалены. Новая загрузка начнётся при следующем открытии панели на ФинМаяке.';
  } catch {
    ui.settingsStatus.textContent = 'Не удалось удалить файлы модели. Дождитесь завершения работы и повторите попытку.';
  } finally {
    await refreshSite();
  }
});
