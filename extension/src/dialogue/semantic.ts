import { unitQuestion } from './choice';
import { missingSavingsField } from '../domain/savings';
import { closedAnswer } from './closed-answer';
import { goalOptions, profileEvents } from './profile-events';
import { reduceProfile, type ProfileEvent } from './profile-reducer';
import { selectionPolicy, type Decision } from './policy';
import type { Proposal } from './state';
import { routeCategories } from '../domain/category-rules';

import { GROUPS } from '../domain/groups';
import {
  legacyField,
  missingFields,
  numericEvidence,
  validPreferenceField,
  type Preferences,
  type PreferencePatch,
} from './preferences';
import type { QuestionContext } from '../application/context';
import type { Meaning } from './contract';
export { turnSchema } from './contract';

export const task = `Определи основную задачу последнего сообщения. Предыдущий контекст нужен только для понимания ссылок. Не выполняй отрицаемые операции.
compare — сравнить фонды, выяснить у кого показатель больше или меньше, даже если список пуст.
details — информация об одном фонде. holdings — что входит в фонд. refine — смена критерия прошлого сравнения.
personal_examples — запрос подходящих лично фондов без указания категории.
list_funds — показать примеры конкретной или ранее объяснённой категории.
invest — начать подбор или сообщить условия вложения денег, сумму, срок, риск. profile — управлять подбором, ответить на уточнение, согласиться.
savings — финансовое планирование накоплений на цель, покупки, резервы, возврат к расчёту. При наличии цели накоплений это важнее суммы вложений. summary — только пересказ условий.
explain — объяснить термин. simplify — упростить объяснение.
research — сложное исследование, замены, аналоги. invoke — специализированный расчёт или данные сайта. other — настройки, беседа или другая задача. clarify — неясно или запрет.`;
export function memory(c: QuestionContext) {
  const previous = c.messages.at(-2);
  const d = c.dialogue;
  const awaiting = d?.awaiting === undefined ? legacyField(previous?.asked ?? d?.pending) : d.awaiting;
  return {
    awaiting,
    active: previous?.explainedTopic ? 'lesson' : d?.work?.active,
    sources: d?.sources,
    proposedSources: d?.pendingSources,
    missing: missingFields(c.preferences),
    proposal: d?.suspended ? undefined : d?.proposal,
    preferences: { ...c.preferences, holdings: undefined },
    unitValue: d?.unitValue,
    comparing: d?.compareCount,
    work: d?.work,
    savingsField: d?.work?.active === 'savings' ? missingSavingsField(d.work.savings ?? {}) : undefined,
    settings: d?.settings,
    topic: d?.intent,
    confirm: c.confirmed || undefined,
    calculation: !!c.conditional || undefined,
    period: !!c.pendingBefore || undefined,
    lastAnswer: previous?.explainedTopic ? { operation: 'explain', topic: previous?.explainedTopic } : d?.frame,
    lastAction: d?.last?.type,
    requestedCount: d?.requestedCount,
    comparison: d?.compared?.map(({ id, name, ticker }) => ({ id, name, ticker })),
    lastQuestion: d?.pending?.slice(0, 200),
    previousList: d?.previousList?.map((f) => f.ticker ?? f.name),
    activeFund: d?.focus?.name,
    list: d?.list.length
      ? d.list.slice(0, 3).map(({ id, name, ticker }, i) => ({ position: i + 1, id, name, ticker }))
      : undefined,
    message: c.question,
  };
}

export function recentTurns(c: QuestionContext) {
  const turns = c.messages.slice(-5, -1).map(({ role, content }) => ({ role, content: content.slice(0, 120) }));
  if (turns[0]?.role === 'assistant') turns.shift();
  return turns.at(-1)?.role === 'assistant' ? turns : [];
}

export function profileSummary(p: Preferences) {
  const goal = p.goal;
  const label =
    goal === 'income' ? 'получать доход' : goal === 'growth' || goal === 'preserve' ? goalOptions[goal] : null;
  const unit = p.currency === 'RUB' ? ' ₽' : p.currency && p.currency !== 'OTHER' ? ' ' + p.currency : '';
  return [
    label && 'Цель — ' + label + '.',
    p.amount && 'Сумма — ' + p.amount.toLocaleString('ru-RU') + unit + '.',
    p.horizon_months &&
      'Срок — ' + (p.horizon_min_months ? p.horizon_min_months + '–' : '') + p.horizon_months + ' мес.',
    p.risk_preference &&
      'Отношение к риску — ' +
        { low: 'осторожное', moderate: 'умеренное', high: 'высокая готовность к риску' }[p.risk_preference] +
        '.',
    p.risk === 'no' && 'Потери неприемлемы.',
    p.risk_loss_percent && 'Допустимое снижение — ' + p.risk_loss_percent + '%.',
    p.risk_loss_amount && 'Допустимое снижение — ' + p.risk_loss_amount + ' ' + (p.risk_loss_currency ?? '') + '.',
  ]
    .filter(Boolean)
    .join(' ');
}

export function resolveMeaning(raw: Meaning, c: QuestionContext): Decision {
  const { awaiting: asked, unitValue } = memory(c);
  const input = c.question.trim().toLowerCase();
  const old = c.preferences;
  const pending = c.dialogue?.proposal;
  const replyingToRisk =
    !c.dialogue?.suspended && (pending?.risk_loss_percent != null || pending?.risk_loss_amount != null);
  const awaiting = asked ?? (replyingToRisk ? 'risk' : null);
  const events: ProfileEvent[] = [];
  const selection = (count?: number) =>
    selectionPolicy(reduceProfile(old, c.dialogue, events, c.question, awaiting), c.dialogue, count, raw.focus);
  const set = (patch: PreferencePatch, label = 'условия', evidence?: string) =>
    events.push({ type: 'set', patch, label, evidence });

  // Согласие и отказ классифицирует модель. Область действия ограничена активным предложением.
  const decision = raw.reply === 'accept' || raw.reply === 'decline';
  if (pending && c.dialogue?.suspended && (decision || raw.intent === 'confirm') && !c.confirmed) return selection();
  if (pending && !c.dialogue?.suspended && (raw.intent === 'selection' || raw.intent === 'confirm')) {
    const field = raw.confirm_field as keyof Proposal | undefined;
    if (decision || field) {
      if ((field && pending[field] == null) || input.includes('?')) return selection();
      events.push({ type: raw.reply === 'decline' ? 'decline' : 'confirm', field });
      if (!field || raw.intent !== 'selection') return selection();
    }
  }
  if (raw.intent !== 'selection') {
    const intro = raw.intent === 'intro';
    if (intro || raw.intent === 'chat')
      return {
        intent: raw.intent,
        preferences: old,
        turn: {
          kind: 'chat',
          intro,
          answer: intro
            ? 'Я Маячок, помощник ФинМаяка. Помогу разобраться в фондах, найти их и сравнить.'
            : 'Я на связи. Чем могу помочь?',
        },
      };
    return { intent: raw.intent, preferences: old, turn: { kind: 'route' } };
  }
  if (
    unitValue != null &&
    (awaiting === 'risk' || awaiting === 'horizon') &&
    raw.reply === 'message' &&
    Object.keys(raw).every((key) => key === 'intent' || key === 'reply' || raw[key] === undefined)
  )
    return {
      intent: 'retry',
      preferences: old,
      turn: { kind: 'units', field: awaiting, value: unitValue, answer: unitQuestion(awaiting, unitValue) },
    };
  if (awaiting === 'liquidity' && raw.horizon_months != null && raw.liquidity == null) {
    const months = [...numericEvidence(input, 'months')][0];
    if (validPreferenceField('horizon_months', months)) {
      set({ horizon_months: months });
      return selection();
    }
  }
  if (awaiting === 'group') {
    const groups = routeCategories(old).groups;
    const name = /^[1-9]$/u.test(input) ? groups[Number(input) - 1] : groups.find((g) => g.toLowerCase() === input);
    const match = Object.entries(GROUPS).find(([, label]) => label === name);
    if (match) {
      set({ group: match[0] });
      return selection();
    }
  }
  if (awaiting === 'liquidity' && old.horizon_months && raw.liquidity === 'by_date') {
    const months = [...numericEvidence(input, 'months')][0];
    if (months && months !== old.horizon_months)
      return {
        turn: {
          kind: 'chat',
          answer: `Вы указали срок ${old.horizon_months} мес., а доступ к деньгам нужен через ${months} мес. Какой срок учитывать? Напишите, например, «срок до ${months} мес.».`,
        },
        preferences: old,
        intent: 'date_conflict',
      };
  }
  if (awaiting === 'group' && raw.intent === 'selection' && raw.reply === 'examples')
    return selection(typeof raw.count === 'number' ? raw.count : undefined);
  if (awaiting === 'horizon' && raw.reply === 'open_horizon')
    return {
      intent: 'open_horizon',
      preferences: old,
      turn: {
        kind: 'chat',
        answer:
          'Дату трат можно оставить открытой. На какой срок вы готовы вложить деньги хотя бы примерно? Можно также перейти к сравнению фондов.',
      },
    };
  const closed = closedAnswer(input, awaiting, unitValue, pending, raw);
  if (closed?.kind === 'units') return { turn: closed, preferences: old, intent: 'selection' };
  if (closed) {
    events.push(...closed.events);
    return selection();
  }
  const extracted = profileEvents({
    input,
    evidence: input,
    old,
    awaiting,
    data: raw,
    pending,
    prior: events,
  });
  events.push(...extracted.events);
  return selection(extracted.count);
}
