import { chooseToolNames, normalizeToolSchema } from './tool-router.mjs';
import { requestStructuredCall } from './tool-adapter.mjs';
import { chooseActions, planVerifiedCalls } from './orchestration.mjs';
import { validPreferences, numericEvidence, checkPreferenceEvidence } from '../../extension/preferences.mjs';
import { withoutThinking } from '../../extension/intent.mjs';
const clarify = message => Object.assign(new Error(message), { code: 'CLARIFY' });
// Если инструмент не выбран, бытовой разговор можно продолжить без финансовых утверждений.
export function isCasualQuestion(question) {
  return typeof question === 'string' && question.length <= 500 && !/[\d%₽$€]|https?:|www\.|(?<![A-Za-z])[A-Z]{2,6}(?![A-Za-z])|фонд|инвест|акци|облигац|бирж|рынок|доход|прибыл|процент|рубл|деньг|капитал|накоплен|сбереж|портфел|курс|валют|риск|убыт|потер|вклад|депозит|сч[её]т|банк|брокер|па[йяе]|комисси|расход|ставк|цен[аыуе]|стоимост|налог|дивиденд|гарант|сравн|влож|куп|прода|выгод|распредел|стратег|совет|лучше|сколько|кредит|ипотек|долг|бюджет|пенси|доллар|евро|юан|пиф|крипт|недвиж|золот|инфляц|рост|раст|потенциал|актив|эмитент|компан|диверсиф|ликвид|снижен|просад|над[её]ж|безопас|прогноз|срок|лекар|болезн|симптом|здоров|доктор|врач|диагноз|закон|юрист|договор|штраф/iu.test(question);
}
async function checkedStep(action) {
  try { return await action(); }
  catch (error) {
    if (error?.code === 'CLARIFY') throw error;
    if (/^Уточните/u.test(String(error?.message || ''))) throw clarify(error.message);
    if (/^(?:Не удалось подтвердить|Не удалось определить|Некорректн|Ответ не является JSON|Ответ инструмента не завершён|Неизвестный или некорректный вызов|Отсутствует обязательное поле|Неизвестный аргумент|Ожидал|Значение вне допустимого списка)/u.test(String(error?.message || ''))) throw clarify(`Уточните запрос: ${error.message}`);
    throw error;
  }
}

// Экспериментальный мост к текущему формату панели. Он не исполняет
// инструмент и не заменяет проверку аргументов в самой панели.
export function serializeCall(name, params) {
  if (typeof name !== 'string' || !/^[a-z_]+$/.test(name) || !params || typeof params !== 'object' || Array.isArray(params)) throw clarify('Уточните запрос: вызов инструмента не прошёл проверку.');
  const fields = Object.entries(params).map(([key, value]) => {
    if (!/^[a-z_]+$/.test(key)) throw clarify('Уточните запрос: вызов инструмента не прошёл проверку.');
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (typeof text !== 'string' || /[<>\x00-\x1f\x7f]/.test(text)) throw clarify('Уточните запрос: вызов инструмента не прошёл проверку.');
    return `<parameter=${key}>${text}</parameter>`;
  }).join('');
  return `<tool_call><function=${name}>${fields}</function></tool_call>`;
}

export async function generatePanelCall(engine, messages, options, { choose = chooseToolNames, request = requestStructuredCall, plan = planVerifiedCalls, profileChooser = chooseActions } = {}) {
  const tools = options?.tools;
  const question = messages?.at(-1)?.content;
  if (Array.isArray(tools) && tools.length === 0 && typeof question === 'string') {
    const result = await engine.chat.completions.create({ messages, temperature: 0.6, max_tokens: 160, extra_body:{ enable_thinking:false } });
    const choice = result?.choices?.[0];
    const content = withoutThinking(choice?.message?.content)?.trim();
    // Разговорный путь не является источником финансовых фактов, ссылок или расчётов.
    if (choice?.finish_reason !== 'stop' || !content || content.length > 1000 || /[<>\d%₽$€]|https?:|www\.|доход|процент|рубл|инвест|стоимост|прибыл|потер|убыт|гарант|комисси|ставк|портфел|акци[йия]|облигац|риск|выгод|безопас|над[её]ж|богат|сохран|рынок|актив|банк|вклад|дивиденд|па[йяе]|деньг|капитал|инфляц|валют|тикер|возврат|покуп|продаж|заработ|распредел|лучш|идеальн|оптимальн|(?:тво|ваш)[а-яё]*\s+фонд/iu.test(content)) {
      const fallback = /как\s+(?:твои\s+)?дела|как\s+ты/iu.test(question) ? 'Спасибо, что спросили! Я на связи и готов помочь. Как у вас дела?' : /что\s+ты\s+умеешь/iu.test(question) ? 'Могу объяснить термины, найти фонды на ФинМаяке, сравнить их и выполнить расчёт по вашим условиям. С чего начнём?' : /кто\s+ты|расскажи\s+о\s+себе/iu.test(question) ? 'Я Маячок, помощник ФинМаяка. Помогаю разобраться в фондах и обсудить варианты. Что вам интересно?' : /спасибо|благодарю/iu.test(question) ? 'Пожалуйста! Обращайтесь, если захочется что-то ещё обсудить.' : /доброй\s+ночи|пока/iu.test(question) ? 'До встречи! Буду здесь, когда захотите продолжить.' : 'Я рядом и помогу разобраться в фондах. Что вам интересно узнать?';
      return [{ generated_text: [{ content: fallback }] }];
    }
    return [{ generated_text: [{ content }] }];
  }
  if (!Array.isArray(tools) || !tools.length || typeof question !== 'string') throw clarify('Уточните запрос.');
  const marker = '\nПоследнее сообщение: ';
  const markerAt = question.indexOf(marker);
  const userMessage = markerAt < 0 ? question : question.slice(markerAt + marker.length);
  let previous = {};
  if (markerAt >= 0 && question.startsWith('Контекст: ')) {
    try { previous = validPreferences(JSON.parse(question.slice('Контекст: '.length, markerAt)).conditions); } catch { previous = {}; }
  }
  const directComparison = /^\s*сравни(?:те)?\s+([A-Z]{2,6})\s+и\s+([A-Z]{2,6})\s*[.!?]*\s*$/iu.exec(userMessage);
  if (tools.length > 1 && directComparison && directComparison[1].toUpperCase() !== directComparison[2].toUpperCase() && tools.some(item => item.function.name === 'compare_named_funds')) {
    return [{ generated_text:[{ content:serializeCall('compare_named_funds', { first_query:directComparison[1].toUpperCase(), second_query:directComparison[2].toUpperCase() }) }] }];
  }
  const directDetails = /^\s*(?:объясни(?:те)?|разбери(?:те)?|расскажи(?:те)?\s+о)\s+(?:фонд(?:е)?\s+)?([A-Z]{2,6})\s*[.!?]*\s*$/iu.exec(userMessage);
  if (tools.length > 1 && directDetails && tools.some(item => item.function.name === 'get_fund_details')) {
    return [{ generated_text:[{ content:serializeCall('get_fund_details', { query:directDetails[1].toUpperCase() }) }] }];
  }
  const directMoney = /^\s*покажи(?:те)?\s+(?:все\s+)?фонды\s+денежного\s+рынка\s+в\s+(рублях|юанях)\s*[.!?]*\s*$/iu.exec(userMessage);
  if (tools.length > 1 && directMoney && tools.some(item => item.function.name === 'get_funds')) {
    return [{ generated_text:[{ content:serializeCall('get_funds', { group:/^руб/iu.test(directMoney[1]) ? 'money_rub' : 'money_cny' }) }] }];
  }
  const correction = /^\s*(.+?)\s*(?:—|–|-|это)\s*([A-Z]{2,6})\s*[.!?]*\s*$/u.exec(userMessage);
  const priorHolding = correction && previous.holdings?.find(holding => holding.query.toLocaleLowerCase('ru') === correction[1].trim().toLocaleLowerCase('ru'));
  if (tools.length > 1 && priorHolding && tools.some(item => item.function.name === 'update_preferences')) {
    const patch = { holdings:[{ query:correction[2], replace_query:priorHolding.query }] };
    try { checkPreferenceEvidence(patch, userMessage, previous); return [{ generated_text:[{ content:serializeCall('update_preferences', patch) }] }]; }
    catch { /* Неоднозначное исправление остаётся обычному маршруту. */ }
  }
  const shortGoal = /^\s*(?:(?:хочу|цель)\s+)?(сохранить\s+деньги|получать\s+выплаты|растить\s+капитал)\s*[.!?]*\s*$/iu.exec(userMessage);
  if (tools.length > 1 && shortGoal && tools.some(item => item.function.name === 'update_preferences')) {
    const goal = /^сохранить/iu.test(shortGoal[1]) ? 'preserve' : /^получать/iu.test(shortGoal[1]) ? 'income' : 'growth';
    const patch = { goal };
    try { checkPreferenceEvidence(patch, userMessage, previous); return [{ generated_text:[{ content:serializeCall('update_preferences', patch) }] }]; }
    catch { /* Другие формулировки обрабатывает модель. */ }
  }
  if (tools.length > 1 && /^\s*(?:я\s+)?(?:могу|готов(?:а)?)\s+отложить\s+выход\s*[.!?]*\s*$/iu.test(userMessage) && tools.some(item => item.function.name === 'update_preferences')) {
    const patch = { liquidity:'flexible' };
    try { checkPreferenceEvidence(patch, userMessage, previous); return [{ generated_text:[{ content:serializeCall('update_preferences', patch) }] }]; }
    catch { /* Не сохраняем неподтверждённое условие. */ }
  }
  if (tools.length > 1 && /^\s*(?:теперь\s+)?(?:я\s+)?не\s+готов(?:а)?\s+к\s+(?:убытку|потерям|снижению)\s*[.!?]*\s*$/iu.test(userMessage) && tools.some(item => item.function.name === 'update_preferences')) {
    const patch = { risk:'no' };
    try { checkPreferenceEvidence(patch, userMessage, previous); return [{ generated_text:[{ content:serializeCall('update_preferences', patch) }] }]; }
    catch { /* Не делаем вывод при неоднозначном отрицании. */ }
  }
  if (tools.length > 1 && /^\s*(?:нет\s*[,—-]?\s*)?срок\s+до\s+(?:\d+|одного|двух|тр[её]х|четыр[её]х|пяти|шести|десяти|двенадцати)\s+(?:месяц(?:а|ев)?|мес\.?|лет|год(?:а)?)\s*[.!?]*\s*$/iu.test(userMessage) && tools.some(item => item.function.name === 'update_preferences')) {
    const periods = [...numericEvidence(userMessage, 'months')];
    if (periods.length === 1) {
      const patch = { horizon_months:periods[0] };
      try { checkPreferenceEvidence(patch, userMessage, previous); return [{ generated_text:[{ content:serializeCall('update_preferences', patch) }] }]; }
      catch { /* При спорном сроке требуется обычная проверка моделью. */ }
    }
  }
  let choice;
  try { choice = tools.length === 1 ? [tools[0].function.name] : await checkedStep(() => choose(engine, tools, question)); }
  catch (error) {
    if (error?.code !== 'CLARIFY' || !isCasualQuestion(userMessage)) throw error;
    choice = ['clarify'];
  }
  if (choice?.length === 1 && choice[0] === 'clarify' && isCasualQuestion(userMessage)) {
    return generatePanelCall(engine, [{role:'system',content:'Ты Маячок, дружелюбный помощник по фондам. Ответь коротко и естественно по-русски, обращайся на «вы». Не предполагай, что пользователь владеет фондами. Не приводи финансовые факты, числа, ссылки и советы.'},{role:'user',content:userMessage}], {tools:[]});
  }
  if (!Array.isArray(choice) || !choice.length || choice.length > 5 || choice.includes('clarify') || new Set(choice).size !== choice.length) throw clarify('Уточните запрос: действия не удалось проверить.');
  const selected = [...choice];
  const calls = [], argumentsSeen = [], clarifications = [];
  if (selected.length === 1 && selected[0] === 'search_payout_terms' && !/выплат|периодическ[а-яё]*\s+доход/iu.test(userMessage) && /найди|найти|покажи|показать|перечисли|список/iu.test(userMessage) && tools.some(tool => tool.function.name === 'get_funds')) selected[0] = 'get_funds';
  // Исторический расчёт гипотетической суммы не сообщает ни портфель,
  // ни условия подбора. Не даём случайному выбору профиля отменить расчёт.
  const historicalOnly = /истори|в\s+прошлом|прошл[а-яё]*\s+(?:год|месяц|период)|как\s+менял/iu.test(userMessage)
    && !/у\s+меня|у\s+нас|в\s+портфел|(?:мой|мои|мо[её])\s+(?:фонд|вложени|портфел)|уже\s+(?:есть|держ|куп|влож)|держу|владею|вложил|купил|подбер|подбор|инвестир|готов[аы]?\s+к\s+(?:риск|убыт|снижени)/iu.test(userMessage);
  if (historicalOnly && selected.includes('calculate_historical_period') && !/\b\d{4}-(?:0[1-9]|1[0-2])\b/u.test(userMessage) && tools.some(tool => tool.function.name === 'historical_windows')) {
    const index = selected.indexOf('calculate_historical_period');
    if (selected.includes('historical_windows')) selected.splice(index, 1);
    else selected[index] = 'historical_windows';
  }
  if (historicalOnly && selected.includes('historical_windows') && selected.length > 1) {
    const index = selected.indexOf('update_preferences');
    if (index >= 0) selected.splice(index, 1);
  }
  // Отдельный выбор моделью защищает связанные условия и имеющиеся вложения
  // от пропуска, когда основная схема выбрала только анализ фонда.
  if (!historicalOnly && tools.length > 1 && tools.some(tool => tool.function.name === 'update_preferences') && !selected.includes('update_preferences')) {
    const profile = await checkedStep(() => profileChooser(engine, userMessage, previous));
    if (!Array.isArray(profile?.params?.actions)) throw clarify('Уточните запрос: действия не удалось проверить.');
    if (profile.params.actions.some(action => ['conditions', 'risk', 'holdings'].includes(action))) selected.push('update_preferences');
    if (selected.length > 5) throw clarify('Уточните запрос: слишком много действий.');
  }
  for (const name of selected) {
    if (name === 'update_preferences') {
      let verified;
      try { verified = await checkedStep(() => plan({ engine, question: userMessage, previous })); }
      catch (error) {
        // Запасной разбор ограничен простым запросом о сохранении средств.
        // Смешанные намерения, риск и портфель здесь не выводятся.
        if (error?.code !== 'CLARIFY' || selected.length !== 1 || !/хочу\s+сохран/iu.test(userMessage) || /убыт|потер|снижен|просад|паден|риск|держу|владею|портфел|сравн|выплат/iu.test(userMessage)) throw error;
        const amounts = [...numericEvidence(userMessage, 'money')];
        const periods = [...numericEvidence(userMessage, 'months')];
        if (amounts.length !== 1 || periods.length !== 1) throw error;
        const patch = { amount:amounts[0], horizon_months:periods[0], goal:'preserve', ...(/руб|₽|\bRUB\b/iu.test(userMessage) && !/юан|доллар|евро|\b(?:CNY|USD|EUR)\b/iu.test(userMessage) ? { currency:'RUB' } : {}) };
        try { checkPreferenceEvidence(patch, userMessage, previous); }
        catch { throw error; }
        verified = { calls:[{ action:'conditions', params:patch }] };
      }
      const patch = Object.assign({}, ...verified.calls.filter(call => ['conditions', 'risk', 'holdings'].includes(call.action)).map(call => call.params));
      if (Array.isArray(verified.clarifications)) clarifications.push(...verified.clarifications.filter(item => typeof item === 'string'));
      if (!Object.keys(patch).length) throw clarify('Уточните условия: не удалось подтвердить значения.');
      calls.push(serializeCall('update_preferences', patch)); argumentsSeen.push(patch);
      for (const call of verified.calls.filter(call => ['details', 'funds'].includes(call.action) && !selected.includes(call.name))) {
        calls.push(serializeCall(call.name, call.params)); argumentsSeen.push(call.params);
      }
      continue;
    }
    const original = tools.find(tool => tool.function.name === name);
    if (!original) throw clarify('Уточните запрос: вызов инструмента не прошёл проверку.');
    const tool = { ...original, function: { ...original.function, parameters: normalizeToolSchema(original.function.parameters) } };
    const result = await checkedStep(() => request(engine, tool, question));
    if (result.kind !== 'call' || result.name !== tool.function.name) throw clarify('Уточните сведения для запрошенного действия.');
    calls.push(serializeCall(result.name, result.params));
    argumentsSeen.push(result.params);
  }
  if (calls.length > 5) throw clarify('Уточните запрос: слишком много действий.');
  const tickers = [...new Set((userMessage.match(/(?<![A-Za-z0-9])[A-Z]{2,6}(?![A-Za-z0-9])/g) || []).filter(ticker => !['RUB', 'USD', 'EUR', 'CNY', 'ISIN'].includes(ticker)))];
  if (tickers.length > 1) {
    const accepted = argumentsSeen.flatMap(params => [params.query, params.first_query, params.second_query, params.third_query, ...(Array.isArray(params.holdings) ? params.holdings.map(h => h?.query) : [])]).filter(value => typeof value === 'string').map(value => value.toUpperCase());
    if (tickers.some(ticker => !accepted.includes(ticker))) throw clarify('Уточните запрос: не удалось проверить все названные фонды.');
  }
  return [{ generated_text: [{ content: calls.join('\n') }], clarifications:[...new Set(clarifications)] }];
}
