import { compactHistory } from './history';
import { readDialogue, isFundReference, type Dialogue } from '../dialogue/state';
import { validPendingFundResearch } from '../dialogue/conversation';
import { nextStep, type Preferences } from '../dialogue/preferences';
import { isRecord } from '../validation';
import { isLessonTopic } from '../tools/education-tool';
import { CalculationError } from '../domain/calculations';
import { answerQuestion } from './answer-question';
import type { Conditional, ChatMessage, QuestionContext } from './context';

// Один снимок на границе панели. В хранилище по-прежнему плоская запись версии 1.
export interface Session {
  dialogue: Dialogue;
  preferences: Preferences;
  pendingConditional: Conditional | null;
  pendingFundResearch: string | null;
  awaitingConfirmation: boolean;
  messages: ChatMessage[];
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

export function restoreSession(stored: Record<string, unknown> = {}): Session {
  const { saved, dialogue, preferences } = readDialogue(stored);
  return {
    dialogue,
    preferences,
    pendingConditional: isConditional(saved.pendingConditional) ? saved.pendingConditional : null,
    pendingFundResearch: validPendingFundResearch(saved.pendingFundResearch),
    awaitingConfirmation:
      saved.awaitingConfirmation === true &&
      preferences.risk === 'accept' &&
      !preferences.hard_loss_limit &&
      nextStep(preferences) === null,
    messages: Array.isArray(stored.messages) ? stored.messages.filter(isSavedMessage) : [],
  };
}

export function sessionRecord({ messages, dialogue, ...pending }: Session) {
  const compact = compactHistory(messages, dialogue);
  return { messages: compact.messages, dialogue: { ...compact.dialogue, ...pending } };
}

export async function answerSession(
  session: Session,
  input: Pick<QuestionContext, 'question' | 'generator' | 'setWork' | 'requireSite' | 'siteUrl' | 'observe'> & {
    onFragment?: (chunk: string) => void;
  },
) {
  const { dialogue, preferences, messages, pendingConditional, awaitingConfirmation, pendingFundResearch } = session;
  let published = '';
  const {
    suggestionFunds: _,
    lessonExcerpt: _excerpt,
    reply,
    ...next
  } = await answerQuestion({
    ...input,
    onVerified: input.onFragment
      ? (text) => {
          published += text;
          input.onFragment?.(text);
        }
      : undefined,
    dialogue,
    preferences,
    messages,
    suggestionFunds: dialogue.list,
    conditional: pendingConditional,
    confirmed: awaitingConfirmation,
    pendingBefore: pendingFundResearch,
    pendingFundResearch,
    researchFollowup: !!pendingFundResearch,
  });
  if (input.onFragment) {
    if (!reply.content.startsWith(published)) throw Error('Проверка прервана: изменилось содержание ответа.');
    for (const chunk of reply.content
      .slice(published.length)
      .split(/(?<=\n\n)/u)
      .filter(Boolean)) {
      await input.requireSite();
      input.onFragment(chunk);
    }
    await input.requireSite();
  }
  if (reply.explainedTopic) {
    next.pendingConditional ??= pendingConditional;
    next.pendingFundResearch ??= pendingFundResearch;
    next.awaitingConfirmation ||= awaitingConfirmation;
  }
  const work = { ...next.dialogue.work };
  work.lastAnswer = {
    content: reply.transient
      ? (reply.persistentContent ?? next.dialogue.last?.type ?? '').slice(0, 240)
      : reply.content.slice(0, 240),
    topic: reply.explainedTopic,
  };
  next.dialogue = { ...next.dialogue, work };
  return { session: { ...next, ...compactHistory([...messages, reply], next.dialogue) }, reply };
}

export function failedSession(session: Session, error: unknown): Session {
  const { dialogue } = session;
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
      : error instanceof Error && known.some((prefix) => error.message.startsWith(prefix))
        ? error.message
        : 'Не удалось обработать запрос на устройстве. Перезагрузите панель и повторите попытку или откройте каталог напрямую.';
  let asked: string | null = null;
  if (
    /^Уточните запрос:|^Уточните условия: (?:не удалось подтвердить значения|ни одно значение не удалось подтвердить)/u.test(
      message,
    )
  ) {
    asked = dialogue.pending;
    message = asked || 'Что именно вы хотите узнать о фондах?';
  }

  return {
    ...session,
    pendingConditional: null,
    awaitingConfirmation: false,
    messages: [...session.messages, { role: 'assistant', content: message, verified: true, asked }],
  };
}
