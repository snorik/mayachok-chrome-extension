import type { Preferences } from './preferences';
import type { Fund, FundReference } from '../domain/fund';
import type { ChatMessage } from '../application/context';
import { numericEvidence, type Field, legacyField, nextField, questions, accessAnswers } from './preferences.ts';

// Простой вопрос с одной суммой можно обработать без угадывания остальных условий.
export function simpleInvestmentAmount(question: string) {
  if (
    typeof question !== 'string' ||
    !/^\s*(?:у\s+меня\s+(?:есть\s+)?)?\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?\s*(?:к|тыс(?:яч[а-яё]*)?\.?|млн\.?)?\s*(?:руб(?:лей|ля|ль)?\.?|₽)\s*[,;:.—-]?\s*(?:куда\s+(?:мне\s+)?(?:вложить|инвестировать)|что\s+(?:с\s+ними\s+)?делать)\s*[?!.,]*\s*$/iu.test(
      question,
    )
  )
    return null;
  const amounts = [...numericEvidence(question, 'money')];
  return amounts.length === 1 && amounts[0] > 0 && amounts[0] <= 1e15 ? amounts[0] : null;
}

// Распознаём независимые части запроса в любом порядке. Вне этого набора
// намерений оставляем планирование модели, чтобы не потерять другие действия.
export function similarComparison(question: string) {
  return (
    typeof question === 'string' &&
    /похож|аналог|сходн/iu.test(question) &&
    /сравн|сопостав|отлич|разниц/iu.test(question) &&
    /перв[а-яё]*\s+(?:два|двух|2)|(?:два|двух|2)\s+перв/iu.test(question) &&
    !/[a-z]|[013-9]|не\s+срав|выплат|истори|посчита|рассчита|пересеч/iu.test(question)
  );
}

export function isCombinedFundResearch(question: string) {
  if (
    typeof question !== 'string' ||
    /[a-z]|выплат|состав|пересеч|не\s+(?:ищ|срав|счита)|доллар|евро|юан|[$€¥£]/iu.test(question)
  )
    return false;
  const actions = [
    /похож|аналог|сходн/iu,
    /сравн|сопостав|отлич|разниц/iu,
    /расход|комисси/iu,
    /посчита|рассчита|сколько\s+(?:бы|получ)|результат/iu,
    /(?:прошл|предыдущ|минувш)[а-яё]*\s+год/iu,
  ];
  const amounts = [...numericEvidence(question, 'money')];
  return actions.every((action) => action.test(question)) && amounts.length === 1 && amounts[0] > 0;
}

export function validPendingFundResearch(value: unknown) {
  return typeof value === 'string' && value.length <= 2000 && isCombinedFundResearch(value) ? value : null;
}

export function isAmbiguousFundOrdinal(question: string) {
  return (
    typeof question === 'string' &&
    /(?<![а-яё])(?:перв(?:ый|ого|ому|ом)|втор(?:ой|ого|ому|ом)|трет(?:ий|ьего|ьему|ьем))\s+фонд[а-яё]*/iu.test(
      question,
    ) &&
    !/(?<![A-Za-z0-9])[A-Z]{2,6}(?![A-Za-z0-9])/u.test(question)
  );
}

// Контекст открытой карточки применяется только к коротким общим вопросам,
// в которых нет названия другого фонда или нескольких действий.
const cardTopics = new Set([
  'состав',
  'расходы',
  'комиссии',
  'риск',
  'риски',
  'рейтинг',
  'выплаты',
  'доходность',
  'звезды',
]);
export function asksCardTopic(question: string) {
  const subject = question
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.!?]+$/u, '')
    .replace(/^(?:покажи(?:те)?|объясни(?:те)?|поясни(?:те)?|почему нет)\s+/u, '')
    .replace(/\s+(?:этого )?фонда$/u, '');
  return cardTopics.has(subject) || subject === 'звезд';
}

export function isFundPageTopicQuestion(question: string) {
  if (typeof question !== 'string') return false;
  return /^\s*(?:какие\s+расходы\s+(?:я\s+)?понесу|(?:а\s+)?если\s+(?:я\s+)?выйду\s+через\s+(?:\d+|один|одного|два|двух|две|три|тр[её]х|четыре|четыр[её]х|пять|шесть|десять|двенадцать)\s+(?:месяц(?:а|ев)?|мес\.?|год(?:а)?|лет)|(?:я\s+)?хочу\s+получать\s+выплаты\s+от\s+(?:этого\s+)?фонда)\s*[?!.,]*\s*$/iu.test(
    question,
  );
}

type ConversationState = { messages: ChatMessage[]; [key: string]: unknown };
export async function persistConversation(
  storage: { set(state: ConversationState): Promise<void> },
  { messages, ...context }: ConversationState,
) {
  const history = messages.flatMap<ChatMessage>((message) => {
    if (!message.transient) return [message];
    return message.persistentContent ? [{ role: 'assistant', content: message.persistentContent, verified: true }] : [];
  });
  try {
    await storage.set({ ...context, messages: history });
    return true;
  } catch {
    return false;
  }
}

// История задаёт тему. Подтверждение чисел и условий всегда идёт по новой реплике.
type PromptFund = Pick<FundReference, 'name' | 'ticker' | 'isin'>;
export function dialoguePrompt(
  messages: ChatMessage[],
  question: string,
  context: {
    conditions: Preferences;
    interpreted?: boolean;
    focus?: string;
    pageId?: number | null;
    lastAction?: string;
    explainedTopic?: string;
    awaitingExplanation?: boolean;
    previousFunds?: PromptFund[];
    pageFund?: PromptFund | null;
    previousFundsCount?: number;
    awaiting?: Field | null;
    requestedCount?: number;
    lastQuestion?: string | null;
  },
) {
  const turns = messages
    .slice(-8)
    .filter((m) => !m.transient && !m.funds?.length)
    .map((m) => [m.role, m.content.slice(0, 180)]);
  const data = { ...context, conditions: { ...context.conditions }, turns };
  const encode = () => 'Контекст: ' + JSON.stringify(data) + '\nПоследнее сообщение: ' + question;
  while (turns.length && encode().length > 4000) turns.shift();
  if (encode().length > 4000) delete data.conditions.holdings;
  if (encode().length > 4000) data.previousFunds = [];
  return encode().length <= 4000 ? encode() : question;
}

export function referencedPositions(question: string, funds: FundReference[]) {
  if (/[a-z]{2,}|\d/iu.test(question) || /месяц|год|квартал|мест[оае]|очеред|(?<![а-яё])раз(?![а-яё])/iu.test(question))
    return [];
  if (/четв[её]рт|пят(?:ый|ого)|последн/iu.test(question) && /перв|втор|трет/iu.test(question))
    throw new Error('Уточните названия фондов, чтобы сравнить все указанные варианты.');
  const matches =
    question.match(
      /(?<![а-яё])(?:перв(?:ый|ого|ому|ом)|втор(?:ой|ого|ому|ом)|трет(?:ий|ьего|ьему|ьем))(?![а-яё])/giu,
    ) || [];
  const indexes = [...new Set<number>(matches.map((word) => (/перв/iu.test(word) ? 0 : /втор/iu.test(word) ? 1 : 2)))];
  if (!indexes.length && funds.length > 1 && /(?<![а-яё])(?:его|него|нему|нём|нем)(?![а-яё])/iu.test(question)) {
    throw new Error('Уточните, о каком из показанных фондов речь. Можно назвать тикер или номер в списке.');
  }
  if (
    !indexes.length &&
    funds.length === 1 &&
    /^(?:а\s+)?(?:что (?:у него )?внутри|какие (?:у него )?(?:риски|расходы|комиссии)|что (?:с|по) выплатам)[?.! ]*$/iu.test(
      question,
    )
  )
    indexes.push(0);
  if (
    !indexes.length &&
    /сравн|отлич|разниц|пересеч/iu.test(question) &&
    /(?<![а-яё])(?:их|эти|ними|оба|между собой)(?![а-яё])/iu.test(question) &&
    funds.length >= 2 &&
    funds.length <= 3
  ) {
    indexes.push(...funds.map((_, i) => i));
  }
  return indexes.map((i) => {
    const f = funds[i];
    if (!Number.isSafeInteger(f?.id) || f.id <= 0 || f.url !== 'https://finmayak.com/funds/' + f.id)
      throw new Error('Уточните, о каком фонде речь. Можно написать название или тикер.');
    return f.id;
  });
}

export function resolvePositions(ids: number[], catalog: Fund[]) {
  return ids.map((id) => {
    const fund = catalog.find((f) => f.id === id);
    if (!fund) throw new Error('Уточните название фонда. Его больше нет в каталоге.');
    return fund;
  });
}

export function clarificationReply(question: unknown, turns: string[][]) {
  const recent = turns.filter(([role]) => role === 'assistant').map(([, text]) => text.trim().toLowerCase());
  if (isClarifyingQuestion(question) && !recent.includes(question.toLowerCase())) return question;
  const help = capabilities(null).answer;
  if (recent.some((text) => text.startsWith(help.slice(0, 60).toLowerCase())))
    return 'Для поиска можно указать название фонда или тикер. Для подбора достаточно начать с суммы или цели.';
  return help;
}

function isClarifyingQuestion(candidate: unknown): candidate is string {
  return (
    typeof candidate === 'string' &&
    /^[А-ЯЁа-яё ,:()—«»-]{8,145}\?$/u.test(candidate) &&
    /^(?:как|что|когда|како|каку|каки|чере|на сколько|на какой|в как|сколько|нуж|готов|вам|важ|есть ли|можете|хотите|допустим|вы (?:имели|имеете) в виду|вы хотите|речь о|о чём|о каком)/iu.test(
      candidate,
    ) &&
    !/гарант|доходност|совет|купи|безопас|выгод|точно|лучш|вложите|прода|рекоменд|обеща/iu.test(candidate)
  );
}

export function checkedQuestion(candidate: unknown, pending: string) {
  if (!pending?.includes('?') || !isClarifyingQuestion(candidate)) return pending;
  const topics = [
    /цель|важнее|сохран|растить/iu,
    /снижен|потер|убыт|просад/iu,
    /валют|рубл|юан/iu,
    /доступ|отложить|момент/iu,
    /месяц|срок|когда|понадоб|лет/iu,
    /сумм|сколько денег/iu,
    /выплат|рост стоимости/iu,
    /назван|тикер|какой фонд/iu,
  ];
  const topic = topics.find((re) => re.test(pending));
  if (!topic?.test(candidate)) return pending;
  return candidate + pending.slice(pending.indexOf('?') + 1);
}

export function followupSize(action: string, question: string, count: number) {
  if (action === 'details' && count === 1 && /состав|внутри|расход|услови|разбер|подроб|риск/iu.test(question))
    return 1;
  if (action === 'overlap' && [2, 3].includes(count) && /пересеч|общих эмитент|совпад/iu.test(question)) return count;
  if (!/сравн|отлич|сопостав|разниц/iu.test(question) || /не\s+сравн/iu.test(question)) return 0;
  if (action === 'first_two' && count >= 2 && /перв[а-яё]*\s+(?:два|двух|2)/iu.test(question)) return 2;
  if (action === 'compare' && [2, 3].includes(count) && !/перв[а-яё]*\s+(?:два|двух|2)/iu.test(question)) return count;
  return 0;
}

// Разворачиваем только ответ на последний ещё актуальный вопрос.
// В истории остаётся исходная реплика, в проверку попадает полный вариант ответа.
const goalAnswers = new Map([
  ['сохранить', 'сохранить деньги'],
  ['сбережение', 'сохранить деньги'],
  ['выплаты', 'получать выплаты'],
  ['рост', 'растить капитал'],
  ['растить', 'растить капитал'],
]);

export function contextualReply(
  input: string,
  last: ChatMessage | null | undefined,
  preferences: Preferences,
  field = last?.role === 'assistant' ? legacyField(last.asked) : null,
  selecting = false,
) {
  const key = input
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/u, '')
    .trim();
  if (selecting && goalAnswers.has(key)) return goalAnswers.get(key)!;
  if (!field || field !== nextField(preferences)) return input;
  if (field === 'liquidity') return accessAnswers.find((option) => option.replies.includes(key))?.full ?? input;
  return field === 'goal' ? (goalAnswers.get(key) ?? input) : input;
}

export function wantsExample(
  input: string,
  last: ChatMessage | null | undefined,
  preferences: Preferences,
  field = legacyField(last?.asked),
) {
  return (
    last?.role === 'assistant' &&
    !!field &&
    field === nextField(preferences) &&
    /^(?:(?:пока )?не знаю[, ]+)?(?:покажи(?:те)?|давай(?:те)?|приведи(?:те)?) пример[.!?]*$/iu.test(input)
  );
}

export function previousListIds(input: string, messages: ChatMessage[], rejected: Set<number>) {
  if (
    !/^(?:вернись к списку|верн[её]мся к списку|(?:покажи|верни) (?:прежний |предыдущий )?список)[.!?]*$/iu.test(input)
  )
    return null;
  const list = messages.findLast((m) => m.role === 'assistant' && (m.funds?.length ?? 0) > 1);
  return (list?.funds ?? []).map((f) => f.id).filter((id) => !rejected.has(id));
}

export function moneyMarketExample(input: string, last: ChatMessage | null | undefined) {
  const reply = input
    .toLowerCase()
    .replace(/[.!?]+$/u, '')
    .trim();
  return (
    reply === 'покажи фонды денежного рынка' ||
    (last?.role === 'assistant' && last.offerExamples === true && ['да', 'покажи', 'давай'].includes(reply))
  );
}

export function conversationPrompt(turns: unknown, question: string) {
  const history: { role: 'user' | 'assistant'; content: string }[] = [];
  if (Array.isArray(turns)) {
    for (const turn of turns.slice(-8)) {
      if (!Array.isArray(turn)) continue;
      const [role, content] = turn;
      if ((role === 'user' || role === 'assistant') && typeof content === 'string')
        history.push({ role, content: content.slice(0, 180) });
    }
  }
  return [
    {
      role: 'system' as const,
      content:
        'Продолжай разговор, учитывай предыдущие реплики. Отвечай коротко и естественно по-русски, обращайся на «вы». Не предполагай, что пользователь владеет фондами. Не приводи финансовые факты, числа, ссылки и советы.',
    },
    ...history,
    { role: 'user' as const, content: question },
  ];
}

const uncertain =
  /^(?:я )?(?:пока )?(?:не знаю|не уверен[а]?|затрудняюсь ответить|не понимаю|как понять|не могу определиться)$/u;
export function dialogueHelp(input: string, field: Field | null, preferences: Preferences, previousInput = '') {
  const key = input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const pending = field ? questions[field] : null;
  if (
    /^(?:что (?:ты|вы) уме(?:ешь|ете)|как (?:мне )?(?:работать с|пользоваться) (?:этим инструментом|маячком|тобой|вами)|как (?:этим|здесь) пользоваться)$/u.test(
      key,
    )
  ) {
    return capabilities(pending);
  }
  if (field !== 'risk' || !uncertain.test(key)) return null;
  if (uncertain.test(previousInput.trim().replace(/[.!?]+$/u, ''))) {
    return {
      pending,
      answer:
        'Оставим вопрос о риске открытым. К нему можно вернуться позже. Пока можно спросить «Что такое выплаты фонда?» или «Что такое просадка?».',
    };
  }
  const amount = preferences.amount;
  const example =
    amount && preferences.currency === 'RUB' && Number.isInteger(amount / 20)
      ? 'Например, при снижении на 5% ваши ' +
        amount.toLocaleString('ru-RU') +
        ' ₽ превратятся в ' +
        (amount - amount / 20).toLocaleString('ru-RU') +
        ' ₽.'
      : 'Например, при снижении на 5% из каждых 100 останется 95.';
  return {
    pending,
    answer:
      'Необязательно сразу называть процент. ' +
      example +
      ' Это условный пример. Потери могут быть больше, и стоимость может не восстановиться к нужному сроку.\n\nКакое снижение вы готовы рассмотреть? Можно ответить суммой, процентом или «не готов к снижению».',
  };
}

export function capabilities(pending: string | null) {
  const intro =
    'Я могу объяснить термины, найти фонды и сравнить их. Попробуйте написать «Что такое пай?» или «Покажи фонды денежного рынка». Затем можно спросить «Сравни первые два».';
  return { answer: pending ? intro + '\n\n' + pending : intro, pending };
}
