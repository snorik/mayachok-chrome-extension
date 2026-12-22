import { isField, type Field } from './preferences';
import { readSavings, type Savings } from '../domain/savings';
import { isRecord } from '../validation';

// Долговременные настройки отделены от текущей задачи. Финансовый профиль
// хранится в preferences, расчёты сценариев его никогда не меняют.
export type Settings = { detail?: 'brief' | 'full'; experience?: 'beginner' | 'experienced' };
export type Work = {
  savings?: Savings;
  savingsSources?: Partial<Record<keyof Savings, string>>;
  reserve?: { source: string; amount?: number };
  summary?: string;
  lastAnswer?: { content: string; topic?: string };

  active?: 'savings' | 'selection' | 'research';
  paused?: boolean;
  deferredField?: Field;
  deferred?: 'unknown' | 'declined';
};
export function restoreWorkspace(raw: Record<string, unknown>) {
  const settings: Settings = {},
    work: Work = {};
  if (isRecord(raw.settings)) {
    const { detail, experience } = raw.settings;
    if (detail === 'brief' || detail === 'full') settings.detail = detail;
    if (experience === 'beginner' || experience === 'experienced') settings.experience = experience;
  }
  if (isRecord(raw.work)) {
    const { active, savings, paused, deferred } = raw.work;
    if (active === 'selection' || active === 'research' || active === 'savings') work.active = active;
    if (isRecord(savings)) work.savings = readSavings(savings);
    const { reserve, savingsSources, summary, lastAnswer } = raw.work;
    if (typeof summary === 'string' && summary.length <= 600) work.summary = summary;
    if (isRecord(lastAnswer) && typeof lastAnswer.content === 'string' && lastAnswer.content.length <= 240)
      work.lastAnswer = {
        content: lastAnswer.content,
        ...(typeof lastAnswer.topic === 'string' && lastAnswer.topic.length < 50 ? { topic: lastAnswer.topic } : {}),
      };
    if (
      isRecord(reserve) &&
      typeof reserve.source === 'string' &&
      reserve.source.length <= 360 &&
      reserve.source.trim() &&
      (reserve.amount === undefined ||
        (typeof reserve.amount === 'number' && Number.isSafeInteger(reserve.amount) && reserve.amount > 0))
    )
      work.reserve = {
        source: reserve.source,
        ...(typeof reserve.amount === 'number' ? { amount: reserve.amount } : {}),
      };
    if (work.savings && isRecord(savingsSources))
      work.savingsSources = Object.fromEntries(
        Object.entries(savingsSources).filter(
          ([k, v]) => Object.hasOwn(work.savings!, k) && typeof v === 'string' && v.length <= 360,
        ),
      );
    if (isField(raw.work.deferredField)) work.deferredField = raw.work.deferredField;
    if (paused === true) work.paused = true;
    if (deferred === 'unknown' || deferred === 'declined') work.deferred = deferred;
  }
  return { ...(Object.keys(settings).length ? { settings } : {}), ...(Object.keys(work).length ? { work } : {}) };
}
