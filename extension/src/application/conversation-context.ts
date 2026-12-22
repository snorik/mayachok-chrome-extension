import { fundIdFromUrl } from '../browser/site-context';
import { memory } from '../dialogue/semantic';
import type { QuestionContext } from './context';

export interface Observation {
  action: string;
  status: 'ok' | 'rejected' | 'incomplete';
  result: string;
  remaining?: string;
  ids?: number[];
  cards?: ReturnType<import('./evidence').Evidence['observed']>;
  operation?: string;
  topics?: string[];
  direction?: string;
}

export function conversationContext(c: QuestionContext, observations: Observation[] = []) {
  const m = memory(c);
  const recent = c.messages.slice(-7, -1).map(({ role, content, transient, persistentContent, funds }) => ({
    role,
    content: transient
      ? (persistentContent ?? 'Показаны данные фондов. Для показателей нужен новый запрос.')
      : content.slice(0, 360),
    ids: funds?.slice(0, 3).map((f) => f.id),
  }));
  const { holdings, ...preferences } = c.preferences;
  return {
    recent,
    summary: m.work?.summary,
    previousReply: m.work?.lastAnswer,
    lastAnswer: m.lastAnswer,
    active: observations.length ? m.work?.active : m.active,
    awaiting: m.awaiting,
    lastQuestion: m.lastQuestion,
    unitValue: m.unitValue,
    deferred: m.work?.deferredField,
    paused: m.work?.paused,
    settings: m.settings,
    preferences,
    holdings: holdings?.slice(0, 5).map((h) => h.query),
    missing: m.work?.active === 'selection' && !m.work.paused ? m.missing : undefined,
    proposal: m.proposal,
    confirm: m.confirm,
    calculation: m.calculation,
    period: m.period,
    savings: m.work?.savings,
    savingsField: m.savingsField,
    reserve: m.work?.reserve,
    list: m.list,
    comparison: m.comparison,
    previousList: m.previousList,
    focus: m.activeFund,
    previousFocus: c.dialogue?.previousFocus?.name,
    page: fundIdFromUrl(c.siteUrl),
    requestedCount: m.requestedCount,
    observations: observations.map((o, i) =>
      i === observations.length - 1 ? o : { ...o, cards: undefined, result: o.result.slice(0, 160) },
    ),
    message: c.question,
  };
}
