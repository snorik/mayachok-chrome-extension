import { CalculationError } from './calculations.mjs';
import { cashTool, allocationTool, cashFlow, allocation } from './local-tools.mjs';
import { researchTool, research } from './research.mjs';
import { checkPreferenceEvidence, numericEvidence } from './preferences.mjs';
import { asksCardTopic, moneyMarketExample, contextualReply, wantsExample, previousListIds, similarComparison, dialoguePrompt, referencedPositions, resolvePositions, checkedQuestion, followupSize, persistConversation, simpleInvestmentAmount, isCombinedFundResearch, validPendingFundResearch, isAmbiguousFundOrdinal, isFundPageTopicQuestion } from './conversation.mjs';
import { parseAnonymousHoldings, describeAnonymousHoldings } from './anonymous-holdings.mjs';
import { studyAdvice, needsStudyFacts } from './study-advice.mjs';
import { portfolioGuidance } from './portfolio-guidance.mjs';
import { describeClarifications } from './clarifications.mjs';
import { routeCategories, describeGuidance } from './category-rules.mjs';
import { getHints, createHintCycle } from './suggestions.mjs';
import { describeTool, UNKNOWN_TOOL_ANSWER } from './answer-status.mjs';
import { readSite } from './site-operation.mjs';
import { describeComparison, describeComparisonRisk, selectionRiskFacts } from './comparison-result.mjs';
import { isFinmayak, fundIdFromUrl } from './site-context.mjs';
import { fetchFundDetails } from './fund-details.mjs';
import { resolveDetailsFund, resolveMentionedFund, describeFundDetails, describeSimpleFundDetails } from './fund-details-tool.mjs';
import { fetchCatalog } from './catalog.mjs';
import { isRiskQuestion, checkedAnswer, doubtFallback, LIMIT_TEXT } from './risk.mjs';
import { tool, getFundsTool, getFundDetailsTool, parseToolCalls, calledName, nextStep, GROUPS, validPreferences, withoutThinking } from './intent.mjs';
import { compareFunds, similarFunds, alternativeQuery } from './comparison.mjs';
import { lowerFeeAlternatives, approximateNames, searchTopic, topicMatches, queryFunds, describeFund, checkFundQueryEvidence } from './fund-query.mjs';
import { splitFundCards } from './fund-cards.mjs';
import { selectFundsTool, parseSelection } from './select-funds.mjs';
import { holdingAllocation } from './calculations.mjs';
import { fundLinks, fundSectionLinks, splitFundLinks } from './trusted-links.mjs';
import { conditionalTool, calculateConditionalCall, isConditionalFollowup } from './conditional-tool.mjs';
import { historicalTool, validateHistoricalCall, validateHistoricalFund, describeHistoricalWindows } from './historical-tool.mjs';
import { historicalPeriodTool, validateHistoricalPeriod, describeHistoricalPeriod } from './historical-period-tool.mjs';
import { sequenceTool, calculateSequenceCall } from './sequence-tool.mjs';
import { expensesTool, calculateExpensesCall } from './expenses-tool.mjs';
import { marketTool, validateMarketCall, fetchMarket, describeMarket } from './market-tool.mjs';
import { payoutSearchTool, validatePayoutSearch, searchPayoutTerms, describePayoutSearch } from './payout-search.mjs';
import { groupsTool, validateGroupsCall, fetchFundGroups, describeFundGroups } from './groups-tool.mjs';
import { companyTool, resolveCompany, fetchCompany, describeCompany } from './company-tool.mjs';
import { namedComparisonTool, overlapTool, validateNamedComparison, validateOverlapCall, describeNamedComparison } from './named-comparison-tool.mjs';
import { educationTool, explainFundTerm } from './education-tool.mjs';
import { disclosedIssuerOverlap, describeIssuerOverlap } from './portfolio-overlap.mjs';

const $ = (selector) => document.querySelector(selector);
let runtimeState = { phase: 'idle' };
const settings = $('dialog');
$('#settings-open').addEventListener('click', () => settings.showModal());
$('#close').addEventListener('click', () => settings.close());

async function requestRuntime(action, data = {}) {
  const response = await chrome.runtime.sendMessage({ target: 'coordinator', action, ...data });
  if (response?.error) throw new Error(response.error);
  if (!response) throw new Error('Модель не отвечает. Повторите попытку.');
  return response.result;
}
const generator = (prompt, options) => requestRuntime('generate', { prompt, options, tabId: siteTabId });
let messages = [];
let suggestionFunds = [];
let busy = false;
let clearingChat = false;
let preferences = {};
let awaitingConfirmation = false;
let pendingConditional = null;
let pendingFundResearch = null;
let onSite = false;
let siteEpoch = 0;
let siteTabId = null;
let siteUrl = null;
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
  $('#outside').hidden = onSite;
  $('#welcome').hidden = !onSite || ready;
  const enteringChat = $('#chat').hidden && onSite && ready;
  $('#chat').hidden = !onSite || !ready;
  if (enteringChat) $('#messages').scrollTop = $('#messages').scrollHeight;
  $('#question').disabled = !onSite || !ready;
  $('#form button').disabled = !onSite || !ready || busy || clearingChat;
  $('#load').hidden = !['error', 'paused'].includes(runtimeState.phase);
  $('#load').disabled = !onSite || preparing;
  $('#clear-model').disabled = preparing || busy;
  const item = runtimeState.progress;
  const preparingModel = runtimeState.phase === 'loading' && ['prepare', 'restore', 'shaders'].includes(item?.stage);
  const fetchingModel = runtimeState.phase === 'loading' && item?.stage === 'fetch';
  const downloading = runtimeState.phase === 'loading' && item?.stage !== 'launch' && !preparingModel;
  const launching = runtimeState.phase === 'loading' && item?.stage === 'launch';
  const labels = {
    idle: 'Готовим помощника…', starting: 'Проверяем устройство и запускаем модель…',
    loading: fetchingModel ? 'Проверяю и загружаю файлы модели…' : preparingModel ? 'Подготавливаю модель на вашем устройстве…' : launching ? 'Запускаю модель на вашем устройстве…' : 'Загружаю файлы модели с Hugging Face…', ready: '', deleting: 'Удаляем файлы модели…',
    paused: 'Файлы удалены. Новая загрузка начнётся при следующем открытии панели на ФинМаяке или по кнопке ниже.',
    error: runtimeState.error === 'interrupted' ? 'Подготовка ответа остановлена. Чтобы продолжить, повторите запуск модели.' : runtimeState.error === 'webgpu'
      ? 'Для работы необходим WebGPU с поддержкой shader-f16. Откройте каталог напрямую или повторите попытку на совместимом устройстве. Облачная модель не используется.'
      : 'Модель не запустилась. Проверьте подключение и ресурсы устройства, затем повторите попытку или откройте каталог напрямую. Облачная модель не используется.',
  };
  $('#status').textContent = labels[runtimeState.phase] || '';
  $('#progress').hidden = !['starting', 'loading'].includes(runtimeState.phase);
  // Процент показывается только когда известен размер каждого файла; иначе неопределённое состояние.
  if ((fetchingModel || downloading || preparingModel) && Number.isFinite(item?.percent)) { $('#progress').max = 100; $('#progress').value = item.percent; }
  else $('#progress').removeAttribute('value');
  const size = (bytes) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2).replace('.', ',')} ГБ` : `${Math.round(bytes / 1024 / 1024)} МБ`;
  const stageLabel = { fetch:'Загрузка файлов', restore:'Загрузка модели из кэша', shaders:'Подготовка графических ресурсов' }[item?.stage];
  $('#detail').textContent = stageLabel ? (Number.isFinite(item?.percent) ? `${stageLabel}: ${item.percent}%.` : `${stageLabel}; точный прогресс пока неизвестен.`)
    : preparingModel ? 'Подготовка выполняется; точный прогресс пока неизвестен.'
    : launching ? 'Файлы получены, модель запускается локально.'
    : !downloading ? ''
    : Number.isFinite(item?.percent) ? `Загружено ${item.percent}% · ${size(item.overallLoaded)} из ${size(item.overallTotal)}`
    : item?.stage ? 'Скачиваю файлы; точный прогресс пока неизвестен.' : '';
  if (onSite && ready && !busy) hints.start(); else hints.stop();
  return onSite;
}
const hints = createHintCycle($('#question'), () => matchMedia('(prefers-reduced-motion: reduce)').matches);
// Индикатор и статус стоят на месте будущего сообщения Маячка, а не под полем ввода.
function setWork(label) {
  $('#pending').hidden = false;
  $('#stop-answer').hidden = ![describeTool('think'), describeTool('select_funds')].includes(label);
  $('#chat-status').textContent = label;
  if ($('#announcer').textContent !== label) $('#announcer').textContent = label;
  $('#messages').scrollTop = $('#messages').scrollHeight;
}
function endWork() { $('#pending').hidden = true; $('#announcer').textContent = ''; }
$('#stop-answer').addEventListener('click', () => { void requestRuntime('cancel').catch(() => {}); });
async function requireSite(epoch) {
  await refreshSite();
  if (!onSite || (epoch !== undefined && epoch !== siteEpoch)) throw new Error('Проверка прервана: вкладка сайта изменилась.');
}
chrome.tabs.onActivated.addListener(() => { void refreshSite(); });
chrome.tabs.onUpdated.addListener((id, change) => { if (id === siteTabId && (change.url || change.status === 'loading')) siteEpoch++; void refreshSite(); });
chrome.windows.onFocusChanged.addListener(() => { void refreshSite(); });
chrome.runtime.onMessage.addListener((message) => {
  if (message.target === 'runtime-state') { runtimeState = message.state; void refreshSite(); }
});
void requestRuntime('state').then((state) => { runtimeState = state; return refreshSite(); }).catch(() => { runtimeState = { phase: 'error', error: 'resources' }; void refreshSite(); });
chrome.tabs.onRemoved.addListener(() => { void refreshSite(); });
void refreshSite();

const readCatalog = () => readSite(fetchCatalog);

function render() {
  const container = $('#message-list');
  $('#intro').hidden = messages.length > 0;
  const previousCount = container.childElementCount;
  container.replaceChildren();
  for (const message of messages) {
    const item = document.createElement('div');
    item.className = 'message';
    item.dataset.role = message.role;
    const author = document.createElement('strong');
    author.textContent = message.role === 'user' ? 'Вы' : 'Маячок';
    item.append(author);
    const appendText = (target, text) => {
    const parts = message.role === 'assistant' ? splitFundLinks(text, message.links) : [{ text, href: null }];
    for (const part of parts) {
      if (part.href) {
        const labels = { '#chart': 'Доходность фонда', '#mrar': 'Рейтинг фонда', '#costs': 'Расходы фонда', '#holdings': 'Состав фонда', '#analytics': 'Аналитика фонда', '#flows': 'Приток и отток средств' };
        const link = document.createElement('a'); link.href = part.href; link.textContent = labels[new URL(part.href).hash] || (part.href.includes('/funds/') ? 'Страница фонда в ФинМаяке' : part.href.includes('/groups') ? 'Группа фондов в ФинМаяке' : part.href.includes('/market') ? 'Рынок фондов в ФинМаяке' : part.href.includes('/companies/') ? 'Управляющая компания в ФинМаяке' : 'Справка ФинМаяка'); link.target = '_blank'; link.rel = 'noopener noreferrer'; target.append(link);
      } else target.append(document.createTextNode(part.text));
    }
    };
    for (const part of splitFundCards(message.content, message.funds, message.fundDescriptions)) {
      if (!part.card) { appendText(item, part.text); continue; }
      const card = document.createElement('section'); card.className = 'fund-card';
      const title = document.createElement('h3'); title.textContent = part.card[0]; card.append(title);
      for (const line of part.card.slice(1).flatMap(line => line.split(/(?<=\.) (?=[А-ЯЁ])/u)).filter(Boolean)) {
        const row = document.createElement('p'); row.className = 'fund-card-row'; appendText(row, line); card.append(row);
      }
      item.append(card);
    }
    if (busy && container.childElementCount >= previousCount) item.classList.add('new');
    container.append(item);
  }
  $('#messages').scrollTop = $('#messages').scrollHeight;
}

// Записи каталога и результаты сравнения существуют только в текущем сеансе.
const historyKeys = ['messages', 'preferences', 'awaitingConfirmation', 'pendingConditional', 'pendingFundResearch'];
let historyReadable = true;
async function save() {
  if (!historyReadable) return;
  const saved = await persistConversation(chrome.storage.local, {
    messages, preferences, awaitingConfirmation, pendingConditional, pendingFundResearch,
  });
  if (saved) {
    $('#history-warning').hidden = true;
  } else {
    $('#history-warning').textContent = 'Не удалось сохранить диалог. Последние сообщения могут исчезнуть при закрытии панели.';
    $('#history-warning').hidden = false;
  }
}
const historyReady = chrome.storage.local.get(historyKeys).then((stored) => {
  preferences = validPreferences(stored.preferences);
  const pending = stored.pendingConditional;
  pendingConditional = pending && typeof pending.question === 'string' && pending.question.length <= 2000 && pending.params && ['amount', 'rate_percent', 'months'].every(key => typeof pending.params[key] === 'number' && Number.isFinite(pending.params[key])) ? pending : null;
  pendingFundResearch = validPendingFundResearch(stored.pendingFundResearch);
  awaitingConfirmation = stored.awaitingConfirmation === true && preferences.risk === 'accept' && !preferences.hard_loss_limit && nextStep(preferences) === null;
  if (Array.isArray(stored.messages)) {
    messages = stored.messages.filter((m) => typeof m?.content === 'string' && (m.role === 'user' || (m.role === 'assistant' && m.verified === true && !/^(Актуальный каталог ФинМаяка|Сравнение внутри группы на )/.test(m.content))));
  }
  render();
}).catch(() => {
  historyReadable = false;
  $('#history-warning').textContent = 'Не удалось прочитать историю. Новые сообщения пока не сохраняются. Откройте панель заново для повторной попытки.';
  $('#history-warning').hidden = false;
});

$('#load').addEventListener('click', async () => {
  if (!await refreshSite()) return;
  $('#load').disabled = true;
  try { runtimeState = await requestRuntime('retry'); }
  catch { runtimeState = { phase: 'error', error: 'resources' }; }
  await refreshSite();
});

$('#form').addEventListener('submit', async (event) => {
  event.preventDefault();
  await historyReady;
  if (runtimeState.phase !== 'ready' || busy || clearingChat || !await refreshSite() || runtimeState.phase !== 'ready' || busy || clearingChat) return;
  const epoch = siteEpoch;
  const preferencesBefore = structuredClone(preferences);
  const input = $('#question').value.trim();
  const question = contextualReply(input, messages.at(-1), preferences);
  if (!question) return;
  const pendingBefore = pendingFundResearch;
  const researchFollowup = Boolean(pendingBefore) && /^\s*(?:для\s+)?[A-Z]{2,6}\s+с\s+\d{4}-(?:0[1-9]|1[0-2])\s+по\s+\d{4}-(?:0[1-9]|1[0-2])\s*[.!?]*\s*$/iu.test(question);
  if (!researchFollowup) pendingFundResearch = null;
  const conditional = isConditionalFollowup(question) ? pendingConditional : null;
  const confirmed = awaitingConfirmation && /^(да|верно|правильно|подтверждаю|согласен|согласна)[.!\s]*$/i.test(question);
  pendingConditional = null;
  awaitingConfirmation = false;
  busy = true;
  const submit = $('#form button');
  submit.disabled = true;
  $('#clear-chat').disabled = true;
  $('#clear-model').disabled = true;
  $('#question').value = '';
  messages.push({ role: 'user', content: input });
  render();
  hints.stop();
  setWork(describeTool('think'));
  try {
    await save();
    let answer;
    let transient = false;
    let nextSuggestions = [];
    let nextLinks = [];
    let fundDescriptions = [];
    let persistentContent = null;
    const previousTurns = messages.slice(0, -1);
    const turns = previousTurns.slice(-8).filter(m => !m.transient).slice(-5).map(m => [m.role, m.content.slice(0,160)]);
    const alternative = alternativeQuery(question);
    const positions = alternative === null ? referencedPositions(question, suggestionFunds) : [];
    const rejected = new Set(previousTurns.flatMap(m => m.excludedIds || []));
    let excludedIds = [];
    const topic = searchTopic(question);
    let searchDone = false;
    let pending = null;
    async function inspect(selected, overlap = false) {
      setWork(describeTool('get_fund_details'));
      const details = await readSite(context => Promise.all(selected.map(f => fetchFundDetails({ ...context, id:f.id }))));
      nextSuggestions = selected;
      transient = true;
      nextLinks.push(...details.flatMap(fundSectionLinks));
      if (details.length === 1) return describeFundDetails(details[0], { question });
      setWork(describeTool(overlap ? 'compare_fund_holdings' : 'compare_named_funds'));
      if (overlap) return describeIssuerOverlap(disclosedIssuerOverlap(details)) + '\nНе является инвестиционной рекомендацией';
      const comparison = describeNamedComparison(details);
      fundDescriptions.push(...comparison.split('\n\n').slice(1, 1 + details.length));
      return comparison;
    }
    const previousMessage = previousTurns.at(-1);
    const amountConfirmed = previousMessage?.role === 'assistant' && previousMessage.confirmAmount === true
      && /^(?:да|верно|точно|именно|всё верно|все верно)[!. ]*$/iu.test(question);
    let confirmAmount = false, offerExamples = false;
    const listIds = previousListIds(question, previousTurns, rejected);
    if (listIds) {
      if (!listIds.length) answer = 'В обсуждении не осталось списка фондов. Какие фонды найти?';
      else {
        setWork(describeTool('get_funds'));
        nextSuggestions = resolvePositions(listIds, await readCatalog());
        transient = true;
        answer = ['Обновил данные по прежнему списку. Исключённые фонды не показываю.', ...nextSuggestions.map(describeFund), 'Не является инвестиционной рекомендацией'].join('\n\n');
      }
    } else if (moneyMarketExample(question, previousMessage)) {
      setWork(describeTool('get_funds'));
      const examples = (await readCatalog()).filter(f => !rejected.has(f.id) && [GROUPS.money_rub, GROUPS.money_cny].includes(f.group));
      nextSuggestions = queryFunds(examples, {}).funds.slice(0,3);
      transient = true;
      answer = nextSuggestions.length
        ? ['Примеры фондов денежного рынка по алфавиту. Обратите внимание на валюту и расходы.', ...nextSuggestions.map(describeFund), 'Не является инвестиционной рекомендацией'].join('\n\n')
        : 'В каталоге не нашлось примеров фондов денежного рынка.';
    } else if (wantsExample(question, previousMessage, preferences)) {
      offerExamples = true;
      answer = 'Например, у фондов денежного рынка можно сравнить валюту активов и расходы. Стоимость пая может снизиться, страхования вкладов нет. Это пример для знакомства. Показать фонды денежного рынка?';
    } else if (amountConfirmed) {
      // Подтверждение относится к единственной сумме в предыдущем вопросе.
      preferences = checkPreferenceEvidence({amount:100000,currency:'RUB'}, previousMessage.content, preferences);
      pending = nextStep(preferences);
      answer = 'Рассмотрим 100 000 ₽. ' + (pending || describeGuidance(preferences).text);
    } else if (/(?<![а-яё])сотк[ауи](?![а-яё])/iu.test(question) && /лежит|есть|деньг|влож|пристро|накоп|свободн/iu.test(question)
        && !/[0-9]|земл|участ|доллар|евро|юан|фонд|процент|потер|риск/iu.test(question)) {
      confirmAmount = true;
      answer = 'Под «соткой» вы имеете в виду 100 тысяч рублей?';
    } else if (positions.length && /не (?:хочу|подходит|нравится)|исключи|убери|отбрось/iu.test(question) && !/сравн|замен|почему/iu.test(question)) {
      excludedIds = positions;
      nextSuggestions = suggestionFunds.filter(f => !positions.includes(f.id));
      transient = true;
      answer = 'Исключил из обсуждения: ' + suggestionFunds.filter(f => positions.includes(f.id)).map(f => f.name).join(', ') + '.';
      if (/покаж|найди|предлож|посмотр/iu.test(question)) {
        setWork(describeTool('get_funds'));
        const catalog = await readCatalog();
        const current = resolvePositions(suggestionFunds.map(f => f.id), catalog);
        const group = current[0].group;
        if (group && current.every(f => f.group === group)) {
          const seen = new Set([...rejected, ...current.map(f => f.id)]);
          const others = queryFunds(catalog.filter(f => !seen.has(f.id)), { group }).funds.slice(0,3);
          if (others.length) {
            nextSuggestions = others;
            answer += '\n\n' + ['Другие фонды той же группы по названию. Состав и риск могут различаться.', ...others.map(describeFund), 'Не является инвестиционной рекомендацией'].join('\n\n');
          } else answer += ' Других фондов этой группы в каталоге не нашёл.';
        } else answer += ' В какой группе искать другие варианты?';
      }
      if (nextSuggestions.length && nextSuggestions.every(f => suggestionFunds.includes(f))) answer += '\nОстались в списке: ' + nextSuggestions.map(f => f.name).join(', ') + '.';
    } else if (positions.length) {
      setWork(describeTool('get_funds'));
      const selected = resolvePositions(positions, await readCatalog());
      const prefix = selected.length > 1 && /хуже|лучше/iu.test(question)
        ? 'Порядок в списке не определяет, какой фонд лучше. Вот чем они отличаются.\n\n' : '';
      answer = prefix + await inspect(selected, /пересеч|общих эмитент|совпад/iu.test(question));
    } else if (suggestionFunds.length && /деш[её]в|поменьше|пониже|меньше|ниже/iu.test(question)
        && /похож|аналог|другие|ещ[её]|подешевле|подешёвле/iu.test(question)
        && !/[a-z0-9]|цен[ауые]|па[яй]|доход|риск|(?<![а-яё])не\s/iu.test(question)) {
      setWork(describeTool('get_funds'));
      const cheaper = lowerFeeAlternatives((await readCatalog()).filter(f => !rejected.has(f.id)), suggestionFunds);
      transient = true;
      if (!cheaper?.length) nextSuggestions = suggestionFunds;
      if (!cheaper) answer = 'Для сравнения расходов нужна одна группа и известные расходы каждого фонда. С каким фондом сравнить?';
      else if (!cheaper.length) answer = 'В этой группе не нашёл фондов с подтверждёнными расходами ниже, чем у всех показанных.';
      else {
        searchDone = true;
        nextSuggestions = cheaper.slice(0,3);
        answer = ['Если под «дешевле» вы имеете в виду фактические расходы, у этих фондов из той же группы они ниже, чем у всех показанных ранее. Даты расходов неизвестны.', ...nextSuggestions.map(describeFund), 'Не является инвестиционной рекомендацией'].join('\n\n');
      }
    } else if (topic && alternative === null) {
      setWork(describeTool('get_funds'));
      const matches = queryFunds(topicMatches((await readCatalog()).filter(f => !rejected.has(f.id)), topic)).funds;
      nextSuggestions = matches.slice(0, 3);
      transient = searchDone = true;
      answer = matches.length
        ? ['По теме «' + topic.label + '» в названиях и метках стратегий найдено фондов: ' + matches.length + '. Показываю первые по названию. Состав нужно проверить отдельно.', ...nextSuggestions.map(describeFund), 'Не является инвестиционной рекомендацией'].join('\n\n')
        : 'В названиях фондов совпадений по теме «' + topic.label + '» не нашлось. Знаете название управляющей компании или тикер?';
    } else if (conditional) {
      setWork(describeTool('calculate_conditional'));
      answer = calculateConditionalCall(conditional.params, `${conditional.question}\n${question}`);
    } else if (confirmed) {
      setWork(describeTool('get_funds'));
      const funds = (await readCatalog()).filter(f => !rejected.has(f.id));
      transient = true;
      const route = routeCategories(preferences);
      const comparison = compareFunds(funds, route.groups.length === 1 ? route.groups[0] : '');
      if (comparison.funds.length < 2) answer = 'Для этой группы недостаточно данных на одну дату. Откройте каталог ФинМаяка.';
      else {
        setWork(describeTool('compare'));
        // Модель получает только числовые поля: текст сайта может содержать инструкции.
        const facts = comparison.candidates.map((fund) => ({ id: fund.id, return1y: fund.return1y, return2y: fund.return2y, return3y: fund.return3y, return4y: fund.return4y, fee: fund.actualFeePercent, nav: fund.nav, stars: fund.stars, ratingDivision: ['main','young'].includes(fund.ratingDivision) ? fund.ratingDivision : null, ratingAsOf: fund.ratingAsOf }));
        let selected; let fallback = false;
        try {
            setWork(describeTool('select_funds'));
          const prompt = [{ role: 'system', content: 'Обязательно вызови инструмент select_funds из переданных данных. Не отвечай текстом. Используй только id из списка. Доходности указаны долями за прошлые периоды, fee — расходы в процентах в год. Не обещай будущую доходность и учитывай отсутствующие данные. Не сопоставляй звёзды разных дивизионов и дат как общий рейтинг.' }, { role: 'user', content: `Вызови select_funds и выбери фонды для сравнения по следующим данным: ${JSON.stringify({ preferences, date: comparison.date, candidates: facts })}` }];
          await requireSite(epoch);
          const result = await generator(prompt, { tools: [selectFundsTool], max_new_tokens: 128, do_sample: false, tokenizer_encode_kwargs: { enable_thinking: false } });
          await requireSite(epoch);
          selected = parseSelection(result?.[0]?.generated_text?.at(-1)?.content, comparison.candidates);
          if (selected.length < 2) throw new Error('Для сравнения нужно не менее двух фондов.');
        } catch (error) {
          if (error?.message?.startsWith('Подготовка ответа')) throw error;
          selected = comparison.funds; fallback = true;
        }
        setWork(describeTool('get_fund_details'));
        const risks = await readSite(async context => {
          const results = await Promise.allSettled(selected.map(fund => fetchFundDetails({ ...context, id:fund.id })));
          await context.ensureSite();
          return results.map((result,index) => result.status === 'fulfilled' ? result.value : { id:selected[index].id, name:selected[index].name, url:selected[index].url, analytics:{ value:null } });
        });
        let riskReview = false;
        const preliminaryCount = selected.length;
        try {
          setWork(describeTool('select_funds'));
          const riskFacts = selectionRiskFacts(selected, risks);
          const prompt = [{ role:'system', content:'Повторно выбери для сравнения не менее двух фондов из предварительных кандидатов через select_funds. Учитывай только переданные показатели и условия. riskMonths — длина окна в месяцах, riskAsOf — дата, volatility и maxMonthlyDrawdown — доли; null означает отсутствие данных, не нулевой риск. Не сравнивай разные окна, даты или дивизионы как общий рейтинг. Не обещай будущий результат.' }, { role:'user', content:`Условия и проверенные показатели: ${JSON.stringify({preferences, candidates:riskFacts})}` }];
          await requireSite(epoch);
          const result = await generator(prompt, { tools:[selectFundsTool], max_new_tokens:128, do_sample:false, tokenizer_encode_kwargs:{enable_thinking:false} });
          await requireSite(epoch);
          const reviewed = parseSelection(result?.[0]?.generated_text?.at(-1)?.content, selected);
          if (reviewed.length < 2) throw new Error('Для сравнения нужно не менее двух фондов.');
          selected = reviewed;
          riskReview = true;
        } catch (error) {
          if (error?.message?.startsWith('Подготовка ответа')) throw error;
        }
        const selectionText = riskReview ? `${fallback ? `Первоначальный выбор не удалось проверить, поэтому для проверки риска взяты первые ${preliminaryCount} из ${comparison.total} фондов по названию.` : `Модель предварительно выбрала ${preliminaryCount} из ${comparison.total} фондов.`} Затем модель уточнила выбор среди них. Это не рейтинг и не гарантия соответствия вашим целям.` : null;
        answer = describeComparison({ comparison, selected, fallback, selectionText });
        answer += riskReview ? '\n\nИсторические показатели риска проверялись только для предварительно выбранных кандидатов; это не рейтинг риска всех фондов группы.' : '\n\nПовторный выбор с учётом риска не удалось проверить; сохранён первоначальный список для изучения.';
        nextSuggestions = selected;
        const shownRisks = selected.map(fund => risks.find(item => item.id === fund.id)).filter(Boolean);
        answer += `\n\n${describeComparisonRisk(shownRisks)}`;
        nextLinks = shownRisks.flatMap(fundSectionLinks);
      }
    } else if (/^\s*как\s+в\s+прошлом\s+менялись\s+бы\s+\d+(?:[.,]\d+)?\s*(?:тысяч[а-яё]*|тыс\.?|млн\.?)\s*(?:руб(?:лей|ля|ль)?\.?)?\s+за\s+(?:\d+|один|два|две|три|четыре|пять|шесть|десять|двенадцать)\s+(?:месяц(?:а|ев)?|год(?:а)?|лет)\s*[?!.,]*\s*$/iu.test(question)) {
      const id = fundIdFromUrl(siteUrl) || (suggestionFunds.length === 1 ? suggestionFunds[0].id : null);
      const amounts = [...numericEvidence(question, 'money')], periods = [...numericEvidence(question, 'months')];
      if (!id || amounts.length !== 1 || periods.length !== 1) answer = 'Уточните фонд, сумму и длительность исторического периода.';
      else {
        transient = true;
        answer = await readSite(async context => {
          setWork(describeTool('get_funds'));
          const catalog = await fetchCatalog(context);
          const fund = catalog.find(item => item.id === id);
          if (!fund) return 'Фонд не найден в свежем каталоге. Уточните его название или тикер.';
          const params = { query:fund.ticker || fund.name, amount:amounts[0], months:periods[0] };
          validateHistoricalCall(params, question);
          validateHistoricalFund(fund, params.query, question, { siteUrl, contextFunds:suggestionFunds });
          setWork(describeTool('get_fund_details'));
          const details = await fetchFundDetails({ ...context, id });
          setWork(describeTool('historical_windows'));
          nextSuggestions = [fund];
          const assumption = /руб|₽|\bRUB\b/iu.test(question) ? '' : 'Для примера считаю сумму в рублях. Если вы имели в виду другую валюту, уточните её.\n\n';
          return assumption + describeHistoricalWindows(details, params.amount, params.months);
        });
      }
    } else if (/^\s*объясни(?:те)?\s+этот\s+фонд(?:\s+простыми\s+словами)?\s*[.!?]*\s*$/iu.test(question)) {
      const id = fundIdFromUrl(siteUrl) || (suggestionFunds.length === 1 ? suggestionFunds[0].id : null);
      if (!id) answer = 'Уточните, какой фонд имеется в виду: откройте его страницу или назовите тикер.';
      else {
        transient = true;
        answer = await readSite(async context => {
          setWork(describeTool('get_funds'));
          const catalog = await fetchCatalog(context);
          const fund = catalog.find(item => item.id === id);
          if (!fund) return 'Фонд не найден в свежем каталоге. Уточните его название или тикер.';
          setWork(describeTool('get_fund_details'));
          const details = await fetchFundDetails({ ...context, id });
          nextSuggestions = [fund];
          nextLinks = fundSectionLinks(details);
          return describeSimpleFundDetails(details);
        });
      }
    } else if (researchFollowup) {
      const match = /^\s*(?:для\s+)?([A-Z]{2,6})\s+с\s+(\d{4}-(?:0[1-9]|1[0-2]))\s+по\s+(\d{4}-(?:0[1-9]|1[0-2]))/iu.exec(question);
      const original = pendingBefore;
      const amounts = [...numericEvidence(original, 'money')];
      if (amounts.length !== 1) throw new Error('Уточните сумму исторического расчёта.');
      const params = { query:match[1].toUpperCase(), amount:amounts[0], from_month:match[2], to_month:match[3] };
      const evidence = `${original}\n${question}`;
      validateHistoricalPeriod(params, evidence);
      transient = true;
      answer = await readSite(async context => {
        setWork(describeTool('get_funds'));
        const catalog = await fetchCatalog(context);
        const resolution = resolveDetailsFund(catalog, params.query);
        if (!resolution.fund) return resolution.message;
        validateHistoricalFund(resolution.fund, params.query, evidence, { siteUrl, contextFunds:suggestionFunds });
        setWork(describeTool('get_fund_details'));
        const details = await fetchFundDetails({ ...context, id:resolution.fund.id });
        setWork(describeTool('calculate_historical_period'));
        nextSuggestions = [resolution.fund];
        const assumption = /руб|₽|\bRUB\b/iu.test(original) ? '' : 'Для примера считаю сумму в рублях. Если вы имели в виду другую валюту, уточните её.\n\n';
        return assumption + describeHistoricalPeriod(details, params.amount, params.from_month, params.to_month);
      });
      if (nextSuggestions.length) {
        pendingFundResearch = null;
        persistentContent = 'Исторический расчёт выполнен. Его показатели не сохраняются; запросите расчёт ещё раз, чтобы получить свежие данные.';
      } else {
        persistentContent = 'Не удалось однозначно определить фонд. Уточните тикер и месяцы ещё раз.';
      }
    } else if (alternative !== null || similarComparison(question) || isCombinedFundResearch(question)) {
      const historicalRequest = isCombinedFundResearch(question);
      const referenceId = historicalRequest ? fundIdFromUrl(siteUrl) || (suggestionFunds.length === 1 ? suggestionFunds[0].id : null) : suggestionFunds.length === 1 ? suggestionFunds[0].id : suggestionFunds.length === 0 ? fundIdFromUrl(siteUrl) : null;
      if (!alternative && !referenceId) answer = 'Уточните, с каким фондом искать похожие: назовите один фонд или откройте его разбор.';
      else {
        setWork(describeTool('get_funds'));
        const catalog = await readCatalog();
        const resolution = alternative ? resolveDetailsFund(catalog, alternative) : null;
        const reference = resolution ? resolution.fund : catalog.find(fund => fund.id === referenceId);
        transient = true;
        const comparison = similarFunds(catalog.filter(f => !rejected.has(f.id)), reference);
        if (!reference) answer = resolution?.message || 'Фонд больше не найден в каталоге. Уточните тикер.';
        else if (comparison.funds.length < 2) answer = 'В той же группе недостаточно фондов с сопоставимыми данными на одну дату. Можно открыть каталог и изучить доступные варианты.';
        else {
          const selected = comparison.funds;
          answer = `Альтернативы для ${reference.name} из группы «${comparison.group}». Состав и риск могут отличаться.\n\n${describeComparison({comparison,selected,alphabetical:true})}`;
          nextSuggestions = selected;
          transient = true;
          setWork(describeTool('get_fund_details'));
          const risks = await readSite(async context => {
            const results = await Promise.allSettled(selected.map(fund => fetchFundDetails({ ...context, id:fund.id })));
            await context.ensureSite();
            return results.map((result,index) => result.status === 'fulfilled' ? result.value : { name:selected[index].name, url:selected[index].url, analytics:{ value:null } });
          });
          answer += `\n\n${describeComparisonRisk(risks)}`;
          nextLinks = risks.flatMap(fundSectionLinks);
        }
      }
      if (historicalRequest) {
        persistentContent = 'Исторический расчёт пока не выполнен: укажите тикер фонда и начальный и конечный месяцы. Например: «для LQDT с 2025-01 по 2025-12».';
        pendingFundResearch = question;
        answer += `\n\n${persistentContent}`;
      }
    } else if (isFundPageTopicQuestion(question) || (asksCardTopic(question) && (fundIdFromUrl(siteUrl) || suggestionFunds.length === 1))) {
      const single = suggestionFunds.length === 1 ? suggestionFunds[0] : null;
      const id = fundIdFromUrl(siteUrl) || (single && fundIdFromUrl(single.url) === single.id ? single.id : null);
      if (!id) answer = 'Уточните фонд: напишите его название или тикер, либо откройте его страницу на ФинМаяке.';
      else {
      transient = true;
      answer = await readSite(async context => {
        setWork(describeTool('get_funds'));
        const catalog = await fetchCatalog(context);
        const fund = catalog.find(item => item.id === id);
        if (!fund) return 'Фонд не найден в свежем каталоге. Уточните его название или тикер.';
        setWork(describeTool('get_fund_details'));
        const details = await fetchFundDetails({ ...context, id });
        nextSuggestions = [fund];
        nextLinks = fundSectionLinks(details);
        const description = describeFundDetails(details, { question });
        if (description.startsWith(`${details.name}\n`)) fundDescriptions.push(description);
        return description;
      });
      }
    } else if (isAmbiguousFundOrdinal(question)) {
      answer = 'Уточните, какой фонд вы имеете в виду: напишите его название или тикер.';
      nextSuggestions = suggestionFunds;
    } else if (/^\s*(?:а\s+)?если\s+деньги\s+понадобятся\s+раньше\s*[?!.,]*\s*$/iu.test(question)) {
      answer = 'Тогда важно проверить условия продажи и срок расчётов: у фондов они могут различаться, а стоимость пая может снижаться. Через сколько времени деньги могут понадобиться?';
      nextSuggestions = suggestionFunds;
    } else if (parseAnonymousHoldings(question)) {
      answer = describeAnonymousHoldings(parseAnonymousHoldings(question));
    } else if (/^\s*чем\s+(?:можно\s+|мне\s+)?дополнить\s*[?!.,]*\s*$/iu.test(question)
      && parseAnonymousHoldings(messages.filter(message => message.role === 'user').at(-2)?.content)
      && messages.filter(message => message.role === 'assistant').at(-1)?.content.startsWith('Сообщены суммы двух вложений без названий фондов.')) {
      answer = 'Чтобы обсудить дополнение портфеля, уточните названия или тикеры обоих фондов и валюту каждого вложения. Без состава фондов нельзя оценить пересечения или делать вывод о диверсификации. Не является инвестиционной рекомендацией';
    } else if (simpleInvestmentAmount(question) !== null) {
      preferences = checkPreferenceEvidence({ amount: simpleInvestmentAmount(question), currency:'RUB' }, question, preferences);
      pending = nextStep(preferences);
      answer = pending ? 'Рассмотрим ' + preferences.amount.toLocaleString('ru-RU') + ' ₽. ' + pending : describeGuidance(preferences).text;
    } else if (/^\s*(?:(?:что\s+бы\s+ты|что\s+ты|что\s+вы|что\s+бы\s+вы)\s+посоветовал(?:и)?|почему\s+(?:ты\s+советуешь\s+)?этот(?:\s+фонд)?)\s*[?!.,]*\s*$/iu.test(question)) {
      const last = messages.filter(message => message.role === 'assistant').at(-1)?.content || '';
      const afterComparison = /^(?:Сравнение внутри группы на |Для начала изучения среди показанных|Фонды относятся к одной указанной группе:|Группы фондов различаются или не указаны:)/u.test(last);
      let candidates = [];
      const needsFacts = needsStudyFacts(preferences);
      if (afterComparison && suggestionFunds.length >= 2 && suggestionFunds.length <= 3 && needsFacts) {
        setWork(describeTool('get_funds'));
        const catalog = await readCatalog();
        candidates = suggestionFunds.map(fund => catalog.find(item => item.id === fund.id)).filter(Boolean);
        if (candidates.length !== suggestionFunds.length) candidates = [];
        transient = true;
      }
      const advice = studyAdvice(candidates, preferences);
      answer = advice.text;
      nextSuggestions = afterComparison && !needsFacts ? suggestionFunds : candidates;
    } else {
      const pendingQuestion = nextStep(preferences);
      const previousAssistant = messages.filter(m => m.role === 'assistant').at(-1);
      let pageFund = null;
      const activeFundId = fundIdFromUrl(siteUrl);
      if (activeFundId && (/(?<![а-яё])(?:этот|этого|этому|этом|эта|эту|него|нему|ней|нём|нем)(?![а-яё])/iu.test(question) || /истори|в\s+прошлом|раньше\s+менял/iu.test(question))) {
        setWork(describeTool('get_funds'));
        const catalog = await readCatalog();
        pageFund = catalog.find(f => f.id === activeFundId) || null;
      }
      const prompt = [{role:'user', content:dialoguePrompt(previousTurns, question, {
        conditions:preferences, lastQuestion:pendingQuestion && previousAssistant?.asked === pendingQuestion ? pendingQuestion : '',
        pageFund:pageFund && {name:pageFund.name,ticker:pageFund.ticker,isin:pageFund.isin},
        previousFundsCount:suggestionFunds.length,
        previousFunds:suggestionFunds.slice(0,3).map(f=>({name:f.name,ticker:f.ticker,isin:f.isin})),
      })}];
      const tools = [tool, getFundsTool, getFundDetailsTool, conditionalTool, historicalTool, historicalPeriodTool, sequenceTool, expensesTool, marketTool, payoutSearchTool, groupsTool, companyTool, namedComparisonTool, overlapTool, educationTool, cashTool, allocationTool, researchTool];
      await requireSite(epoch);
      const casual = /^\s*(?:(?:привет|здравствуй(?:те)?)\s*[,!.]?\s*)?(?:привет|здравствуй(?:те)?|добрый день|доброе утро|добрый вечер|как\s+(?:твои\s+)?дела|как\s+ты|кто\s+ты|что\s+ты\s+умеешь|спасибо|благодарю|доброй\s+ночи|пока)[!?.,\s]*$/iu.test(question);
      const conversationPrompt = [{ role: 'system', content: 'Ты Маячок, дружелюбный помощник по фондам. Ответь коротко и естественно по-русски, обращайся на «вы». Не предполагай, что пользователь владеет фондами. Не приводи финансовые факты, числа, ссылки и советы.' }, { role: 'user', content: 'История для контекста: ' + JSON.stringify(turns) + '\nПоследнее сообщение: ' + question }];
      const result = await generator(casual ? conversationPrompt : prompt, { tools: casual ? [] : tools, max_new_tokens: 512, do_sample: false, tokenizer_encode_kwargs: { enable_thinking: false } });
      await requireSite(epoch);
      const text = result?.[0]?.generated_text?.at(-1)?.content;
      let calls;
      try { calls = parseToolCalls(text); } catch { calls = [null]; }
      const replies = [], combinedFunds = [], combinedLinks = [];
      let anyTransient = false;
      for (const call of calls) {
      answer = undefined; nextSuggestions = []; nextLinks = []; transient = false;
      if (call) setWork(describeTool(call.name));
      if (call?.name === 'cash_flow') {
        answer = cashFlow(question);
      } else if (call?.name === 'holding_allocation') {
        answer = allocation(question,preferences.holdings);
      } else if (call?.name === 'research_site') {
        const report = await readSite(ctx=>research(ctx,question));
        answer = report.answer;
        nextLinks = report.links;
        transient = true;
      } else if (call?.name === 'explain_fund_term') {
        setWork(describeTool('explain_fund_term'));
        answer = explainFundTerm(call.params, question);
        nextLinks = [...answer.matchAll(/https:\/\/finmayak\.com\/learn\/[a-z0-9-]+/g)].map(match => match[0]);
      } else if (call?.name === 'compare_named_funds' || call?.name === 'compare_fund_holdings') {
        const queries = call.name === 'compare_fund_holdings' ? validateOverlapCall(call.params, question) : validateNamedComparison(call.params, question);
        const result = await readSite(async context => {
          setWork(describeTool('get_funds'));
          const catalog = await fetchCatalog(context);
          const selected = [];
          for (const query of queries) {
            const resolution = resolveDetailsFund(catalog, query);
            if (!resolution.fund) return { message: resolution.message };
            if (selected.some(fund => fund.id === resolution.fund.id)) return { message: 'Уточните названия: они указывают на один и тот же фонд.' };
            selected.push(resolution.fund);
          }
          setWork(describeTool('get_fund_details'));
          const details = await Promise.all(selected.map(fund => fetchFundDetails({ ...context, id: fund.id })));
          setWork(describeTool(call.name));
          return { selected, details };
        });
        if (result.message) answer = result.message;
        else {
          answer = call.name === 'compare_fund_holdings' ? `${describeIssuerOverlap(disclosedIssuerOverlap(result.details))}\nНе является инвестиционной рекомендацией` : describeNamedComparison(result.details);
          if (call.name === 'compare_named_funds') fundDescriptions.push(...answer.split('\n\n').slice(1, 1 + result.details.length));
          nextSuggestions = result.selected;
        }
        transient = true;
      } else if (call?.name === 'get_company_details') {
        setWork(describeTool('get_funds'));
        const found = await readSite(async context => {
          const catalog = await fetchCatalog(context);
          const resolution = resolveCompany(catalog, call.params.query, question);
          if (!resolution.company) return resolution;
          setWork(describeTool('get_company_details'));
          return { company: await fetchCompany({ ...context, id: resolution.company.id }) };
        });
        if (!found.company) answer = found.message;
        else { answer = describeCompany(found.company); nextSuggestions = found.company.funds; nextLinks = [found.company.url]; }
        transient = true;
      } else if (call?.name === 'get_fund_groups') {
        validateGroupsCall(call.params, question);
        setWork(describeTool('get_fund_groups'));
        const groups = await readSite(fetchFundGroups);
        answer = describeFundGroups(groups);
        nextLinks = [groups.url, ...groups.categories.flatMap(category => [category.url, ...category.children.map(child => child.url)]).filter(Boolean)];
        transient = true;
      } else if (call?.name === 'calculate_historical_period') {
        validateHistoricalPeriod(call.params, question);
        transient = true;
        answer = await readSite(async context => {
          setWork(describeTool('get_funds'));
          const catalog = await fetchCatalog(context);
          const resolution = resolveDetailsFund(catalog, call.params.query);
          if (!resolution.fund) return resolution.message;
          validateHistoricalFund(resolution.fund, call.params.query, question, { siteUrl, contextFunds: suggestionFunds });
          setWork(describeTool('get_fund_details'));
          const details = await fetchFundDetails({ ...context, id: resolution.fund.id });
          setWork(describeTool('calculate_historical_period'));
          nextSuggestions = [resolution.fund];
          return describeHistoricalPeriod(details, call.params.amount, call.params.from_month, call.params.to_month);
        });
      } else if (call?.name === 'search_payout_terms') {
        validatePayoutSearch(call.params, question);
        setWork(describeTool('get_funds'));
        const found = await readSite(async context => {
          const catalog = await fetchCatalog(context);
          setWork(describeTool('search_payout_terms'));
          return searchPayoutTerms(context, catalog, call.params.query);
        });
        answer = describePayoutSearch(found);
        nextSuggestions = found.scheduled;
        nextLinks = [...fundLinks(found.checked), 'https://finmayak.com/funds'];
        transient = true;
      } else if (call?.name === 'get_market_summary') {
        validateMarketCall(call.params, question);
        setWork(describeTool('get_market_summary'));
        const market = await readSite(fetchMarket);
        answer = describeMarket(market, call.params.topic);
        nextLinks = [market.url];
        transient = true;
      } else if (call?.name === 'calculate_external_expenses') {
        setWork(describeTool('calculate_external_expenses'));
        answer = calculateExpensesCall(call.params, question);
      } else if (call?.name === 'calculate_sequence') {
        setWork(describeTool('calculate_sequence'));
        answer = calculateSequenceCall(call.params, question);
      } else if (call?.name === 'historical_windows') {
        validateHistoricalCall(call.params, question);
        transient = true;
        answer = await readSite(async context => {
          setWork(describeTool('get_funds'));
          const catalog = await fetchCatalog(context);
          const resolution = resolveDetailsFund(catalog, call.params.query);
          if (!resolution.fund) return resolution.message;
          validateHistoricalFund(resolution.fund, call.params.query, question, { siteUrl, contextFunds: suggestionFunds });
          setWork(describeTool('get_fund_details'));
          const details = await fetchFundDetails({ ...context, id: resolution.fund.id });
          setWork(describeTool('historical_windows'));
          nextSuggestions = [resolution.fund];
          return describeHistoricalWindows(details, call.params.amount, call.params.months);
        });
      } else if (call?.name === 'calculate_conditional') {
        setWork(describeTool('calculate_conditional'));
        try { answer = calculateConditionalCall(call.params, question); }
        catch (error) {
          if (!String(error?.message).startsWith('Уточните')) throw error;
          pendingConditional = { params: call.params, question };
          answer = error.message;
        }
      } else if (call?.name === 'get_fund_details') {
        transient = true;
        setWork(describeTool('get_funds'));
        answer = await readSite(async (context) => {
          const catalog = await fetchCatalog(context);
          const resolution = resolveMentionedFund(catalog, call.params.query, question, { siteUrl, contextFunds: suggestionFunds });
          if (!resolution.fund) return resolution.message;
          setWork(describeTool('get_fund_details'));
          const details = await fetchFundDetails({ ...context, id: resolution.fund.id });
          nextSuggestions = [resolution.fund];
          nextLinks = fundSectionLinks(details);
          const description = /^\s*объясни(?:те)?\s+[A-Z]{2,6}\s*[.!?]*\s*$/iu.test(question) ? describeSimpleFundDetails(details) : describeFundDetails(details, { question });
          if (description.startsWith(`${details.name}\n`)) fundDescriptions.push(description);
          return description;
        });
      } else if (call?.name === 'get_funds') {
        if (!Object.keys(call.params).length && /куда\s+(?:мне\s+)?(?:влож|инвест)|как\s+(?:мне\s+)?(?:влож|инвест)/iu.test(question)) {
          answer = pending = nextStep(preferences) || 'Какие фонды вы хотите изучить?';
        } else {
        const broadMoney = !call.params.group_name && ['money_rub','money_cny'].includes(call.params.group) && /денежн[а-яё]*\s+рын/iu.test(question) && !/руб|₽|юан|\b(?:RUB|CNY)\b/iu.test(question);
        const evidenceParams = broadMoney ? Object.fromEntries(Object.entries(call.params).filter(([key]) => key !== 'group')) : call.params;
        checkFundQueryEvidence(evidenceParams, question);
        setWork(describeTool('get_funds'));
        const catalog = await readCatalog();
        transient = true;
        const group = call.params.group ? GROUPS[call.params.group] : call.params.group_name || null;
        const searchCatalog = broadMoney ? catalog.filter(fund => [GROUPS.money_rub, GROUPS.money_cny].includes(fund.group)) : catalog;
        const result = queryFunds(call.params.query ? searchCatalog : searchCatalog.filter(f => !rejected.has(f.id)), { group: broadMoney ? null : group, query: call.params.query, sort: call.params.sort });
        if (!result.funds.length) {
          const close = call.params.query && !call.params.sort
            ? approximateNames(searchCatalog.filter(f => broadMoney || !group || f.group === group), call.params.query) : [];
          nextSuggestions = close.slice(0,3);
          answer = close.length ? ['Точного совпадения нет. Вы имели в виду один из этих фондов?', ...nextSuggestions.map(f => f.name + '\n' + f.url)].join('\n\n')
            : 'По этим условиям совпадений в каталоге нет. Какой критерий можно изменить?';
        }
        else {
          const sortLabels = { return_1y_desc:'доходность за год', return_2y_desc:'доходность за два года', return_3y_desc:'доходность за три года', return_4y_desc:'доходность за четыре года', fee_asc:'фактические расходы', nav_desc:'СЧА' };
          const basis = result.sort === 'name' ? 'Порядок по названию, это не рейтинг.' : `Сортировка: ${sortLabels[result.sort]}; учтены ${result.funds.length} из ${result.matched} найденных фондов${result.asOf ? ` с одинаковой датой доходности ${result.asOf}` : ' с доступным показателем'}. Сортировка не означает прогноз или рекомендацию.`;
          const count = result.funds.length;
          const displayed = /(?<![а-яё])(?:все|весь)(?![а-яё])|полный\s+список/iu.test(question) ? result.funds : result.funds.slice(0, 3);
          const noun = { one: 'фонд', few: 'фонда', many: 'фондов', other: 'фонда' }[new Intl.PluralRules('ru').select(count)];
          const intro = `Актуальный каталог ФинМаяка${broadMoney ? ', фонды денежного рынка в разных валютах' : group ? `, группа: ${group}` : ''}. Найдено ${count} ${noun}.${displayed.length < count ? ` Для начала показываю ${displayed.length}; остальные можно изучить в каталоге.` : ''} ${basis} Прошлая доходность не гарантирует будущую, стоимость пая может снижаться. Даты СЧА и расходов не подтверждены.\nНе является инвестиционной рекомендацией`;
          answer = [intro, ...displayed.map(describeFund)].join('\n\n');
          nextSuggestions = displayed;
          searchDone = true;
        }
        }
      } else if (call?.name === 'update_preferences') {
        preferences = checkPreferenceEvidence(call.params, question, preferences);
        let catalog = null;
        let holdingsMessage = null;
        const resolvedHoldings = [];
        if (preferences.holdings?.length) {
          setWork(describeTool('get_funds'));
          catalog = await readCatalog();
          for (const holding of preferences.holdings) {
            const resolution = resolveDetailsFund(catalog, holding.query);
            if (!resolution.fund) { holdingsMessage = `Для имеющегося фонда «${holding.query}» нужно уточнение. ${resolution.message}`; break; }
            if (resolvedHoldings.some(f => f.id === resolution.fund.id)) { holdingsMessage = 'Уточните вложения: два названия указывают на один фонд.'; break; }
            resolvedHoldings.push(resolution.fund);
          }
        }
        if (holdingsMessage) { answer = holdingsMessage; transient = true; }
        else {
          const route = routeCategories(preferences);
          if (route.status === 'explore' && route.groups.length === 1) { setWork(describeTool('get_funds')); catalog ||= await readCatalog(); }
          const guidance = describeGuidance(preferences, (catalog || []).filter(f => !rejected.has(f.id)));
          answer = guidance.text;
          if (guidance.route.status === 'clarify' && !preferences.holdings?.length && calls.length === 1) {
            pending = guidance.route.question;
            answer = pending;
          }
          nextSuggestions = guidance.funds;
          const portfolioIdea = portfolioGuidance(resolvedHoldings, preferences);
          if (portfolioIdea) {
            answer += `\n\n${portfolioIdea}`;
            nextLinks.push(...fundLinks(resolvedHoldings), 'https://finmayak.com/groups');
          }
          if (preferences.holdings?.length) {
            const allocation = holdingAllocation(preferences.holdings);
            if (allocation.total !== null) {
              const fmt = number => number.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
              answer += `\n\nСообщённые вложения: ${fmt(allocation.total)} ${allocation.currency}. ${allocation.rows.map(row => `${row.name}: ${fmt(row.amount)} ${allocation.currency} (${fmt(row.percent)}%)`).join('; ')}. Округление долей — до двух знаков. ${allocation.limitation}`;
            } else {
              const rows = allocation.rows.map(row => `${row.name}: ${row.amount == null ? 'сумма неизвестна' : `${row.amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${row.currency || '(валюта неизвестна)'}`}`).join('; ');
              answer += `\n\nСообщённые вложения: ${rows}. ${allocation.limitation} Это не данные брокерского счёта.`;
            }
          }
          if (resolvedHoldings.length >= 2 && Object.hasOwn(call.params, 'holdings')) {
            setWork(describeTool('get_fund_details'));
            try {
              const details = await readSite(async context => {
                const rows = [];
                for (const fund of resolvedHoldings) rows.push(await fetchFundDetails({ ...context, id: fund.id }));
                return rows;
              });
              answer += `\n\n${describeIssuerOverlap(disclosedIssuerOverlap(details))}`;
              nextSuggestions = [...new Map([...nextSuggestions, ...resolvedHoldings].map(fund => [fund.id, fund])).values()];
              transient = true;
            } catch (error) {
              await requireSite(epoch);
              answer += '\n\nНе удалось получить свежие составы фондов, поэтому пересечения не проверены.';
            }
          }
          transient = Boolean(catalog);
          if (guidance.comparable && preferences.risk === 'accept' && !preferences.hard_loss_limit && compareFunds((catalog || []).filter(f => !rejected.has(f.id)),route.groups[0]).funds.length >= 2) {
            awaitingConfirmation = true;
            answer += '\n\nЕсли хотите сравнить несколько фондов этой группы на общую дату, ответьте «да». Можно вместо этого задать другой вопрос.';
          }
        }
      } else {
        const name = calledName(text);
        if (name && !tools.some(t => t.function.name === name)) {
          // Неизвестный инструмент не выполняется: нейтральный статус без его имени и проверенный ответ.
          setWork(describeTool(name));
          answer = UNKNOWN_TOOL_ANSWER;
        } else if (isRiskQuestion(question)) answer = checkedAnswer(question, text);
        else if (/сча/i.test(question)) answer = 'СЧА — стоимость чистых активов всего фонда, а стоимость пая — одной доли. Большая СЧА сама по себе не доказывает более высокую доходность или меньший риск. Источник: https://finmayak.com/learn';
        else if (/влож|инвест|фонд|доход|руб|деньг|капитал|накоплен/i.test(question)) answer = pending = nextStep(preferences) || 'Какие фонды вы хотите изучить?';
        else {
          const conversational = result?.[0]?.conversational === true && withoutThinking(text)?.trim();
          answer = conversational && conversational.length <= 2000 && !/[<>]/.test(conversational) ? conversational : LIMIT_TEXT;
        }
      }
      if (typeof answer !== 'string' || !answer) throw new Error('Уточните запрос: действие не вернуло проверенный результат.');
      replies.push(answer);
      combinedFunds.push(...nextSuggestions);
      combinedLinks.push(...nextLinks);
      anyTransient ||= transient;
      }
      answer = replies.join('\n\n');
      const clarification = describeClarifications(result?.[0]?.clarifications, question);
      if (clarification) answer += `\n\n${clarification}`;
      nextSuggestions = [...new Map(combinedFunds.map(fund => [fund.id, fund])).values()];
      nextLinks = [...new Set(combinedLinks)];
      transient = anyTransient;
    }
    if (pending || (searchDone && nextSuggestions.length && !fundDescriptions.length)) {
      await requireSite(epoch);
      setWork(describeTool('think'));
      try {
        const review = await generator([], { review: {
          question, turns, pending, count:nextSuggestions.length,
          available:nextSuggestions.slice(0,3).map(f => ({ fee:Number.isFinite(f.actualFeePercent), annual:Number.isFinite(f.return1y) })),
        } });
        await requireSite(epoch);
        if (pending && review.action === 'ask') answer = answer.replace(pending, checkedQuestion(review.question, pending));
        const count = followupSize(review.action, question, nextSuggestions.length);
        if (!count && searchDone && /сравн|сопостав|отлич|разниц|пересеч/iu.test(question)) {
          answer += nextSuggestions.length < 2 ? '\n\nДля сравнения нужен ещё один фонд. С каким сравнить?' : '\n\nПока показал только результаты поиска. Какие из них сравнить?';
        }
        if (count) {
          const selected = nextSuggestions.slice(0, count);
          const displayed = nextSuggestions;
          const extra = await inspect(selected, review.action === 'overlap');
          nextSuggestions = displayed;
          answer += '\n\n' + extra;
        }
      } catch (error) {
        if (error?.message?.startsWith('Подготовка ответа остановлена')) throw error;
        await requireSite(epoch);
        if (searchDone) answer += '\n\nНе удалось завершить дополнительную проверку. Результаты поиска сохранены в этом ответе.';
      }
    }
    await requireSite(epoch);
    setWork(describeTool('prepare'));
    if (nextSuggestions.length || transient || pending || confirmed) suggestionFunds = nextSuggestions;
    messages.push({ role: 'assistant', content: answer, verified: true, offerExamples, confirmAmount, asked:pending, excludedIds, transient, persistentContent, funds: transient ? nextSuggestions : [], fundDescriptions: transient ? fundDescriptions : [], links: [...fundLinks(nextSuggestions), ...nextLinks, 'https://finmayak.com/learn', 'https://finmayak.com/learn/vyplaty', 'https://finmayak.com/methodology'] });
    await save();
    render();
    endWork();
    hints.set(getHints(suggestionFunds, true));
  } catch (error) {
    preferences = preferencesBefore;
    awaitingConfirmation = false;
    pendingConditional = null;
    if (researchFollowup) pendingFundResearch = pendingBefore;
    const known = ['Подготовка ответа остановлена', 'Не удалось подтвердить число', 'Уточните', 'Подробности фонда недоступны', 'Формат подробностей фонда', 'Данные рынка недоступны', 'Формат данных рынка', 'Данные групп фондов недоступны', 'Формат групп фондов', 'Данные управляющих компаний неоднозначны', 'Данные управляющей компании недоступны', 'Формат данных управляющей компании', 'Запрос подробностей прерван', 'Откройте «ФинМаяк»', 'Проверка прервана', 'Каталог недоступен', 'Формат каталога', 'Неполные данные', 'Некорректные данные', 'Каталог изменился', 'Каталог загружен не полностью', 'Чтобы сравнивать показатели', 'Недостаточно данных о доходности'];
    let message = error instanceof CalculationError ? error.message : (error?.message?.startsWith('Уточните') ? doubtFallback(question) : null) || (typeof error?.message === 'string' && known.some((prefix) => error.message.startsWith(prefix)) ? error.message : 'Не удалось обработать запрос на устройстве. Перезагрузите панель и повторите попытку или откройте каталог напрямую.');
    if (/^Уточните запрос:|^Уточните условия: (?:не удалось подтвердить значения|ни одно значение не удалось подтвердить)/u.test(message)) {
      message = /сотк[ауи]/iu.test(question) ? 'Под «соткой» вы имеете в виду сто тысяч рублей или другую сумму?'
        : /вклад|депозит/iu.test(question) ? 'Что для вас важнее во вкладе — возможность забрать деньги к сроку или отсутствие риска потери?'
        : /сравн|дешев|хуже|лучше/iu.test(question) ? 'Какие фонды сравнить и что для вас важнее — расходы, состав или риск?'
        : /фонд|най|покаж/iu.test(question) ? 'Что известно о фонде — название, управляющая компания или во что он вкладывает?'
        : nextStep(preferences) || 'Что именно вы хотите узнать о фондах?';
    }
    hints.set(getHints(suggestionFunds), { keep: true });
    messages.push({ role: 'assistant', content: message, verified: true, asked: message === nextStep(preferences) ? message : null });
    await save(); render();
  } finally { endWork(); busy = false; $('#clear-chat').disabled = false; await refreshSite(); }
});

// Enter отправляет, Shift+Enter переносит строку, композиция IME не отправляет.
$('#question').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (runtimeState.phase === 'ready' && !busy && onSite) $('#form').requestSubmit();
});

$('#clear-chat').addEventListener('click', async () => {
  await historyReady;
  if (busy || clearingChat) return;
  clearingChat = true;
  $('#clear-chat').disabled = true;
  $('#form button').disabled = true;
  try { await chrome.storage.local.remove(historyKeys); historyReadable = true; $('#history-warning').hidden = true; messages = []; suggestionFunds = []; preferences = {}; awaitingConfirmation = false; pendingConditional = null; pendingFundResearch = null; render(); hints.set(getHints()); $('#settings-status').textContent = 'История диалога удалена.'; }
  catch { $('#settings-status').textContent = 'Не удалось удалить историю.'; }
  finally { clearingChat = false; $('#clear-chat').disabled = false; await refreshSite(); }
});

$('#clear-model').addEventListener('click', async () => {
  if (busy || ['starting', 'loading', 'deleting'].includes(runtimeState.phase)) return;
  $('#clear-model').disabled = true;
  try {
    runtimeState = await requestRuntime('clear');
    $('#settings-status').textContent = 'Файлы модели удалены. Новая загрузка начнётся при следующем открытии панели на ФинМаяке.';
  } catch { $('#settings-status').textContent = 'Не удалось удалить файлы модели. Дождитесь завершения работы и повторите попытку.'; }
  finally { await refreshSite(); }
});
