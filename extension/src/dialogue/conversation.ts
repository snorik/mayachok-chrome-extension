import type { Preferences } from './preferences';
import type { Fund, FundReference } from '../domain/fund';
import type { ChatMessage } from '../application/context';
import { numericEvidence, type Field, questions } from './preferences.ts';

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

export function followupSize(action: string, objective: string | undefined, count: number, requested?: number) {
  if (action === 'first_two' && objective === 'compare' && count >= 2 && (!requested || requested === 2)) return 2;
  if (action !== objective || (requested && requested !== count)) return 0;
  if (action === 'details' && count === 1) return 1;
  return (action === 'compare' || action === 'overlap') && [2, 3].includes(count) ? count : 0;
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

export function riskHelp(preferences: Preferences, repeat: boolean) {
  const pending = questions.risk;
  if (repeat) {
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
