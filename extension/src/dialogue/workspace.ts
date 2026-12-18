import { isField, type Field } from './preferences';
import { readSavings, type Savings } from '../domain/savings';
import { isRecord } from '../validation';

// Долговременные настройки отделены от текущей задачи. Финансовый профиль
// хранится в preferences, расчёты сценариев его никогда не меняют.
export type Settings = { detail?: 'brief' | 'full'; experience?: 'beginner' | 'experienced' };
export type Work = {
  savings?: Savings;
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
    if (isField(raw.work.deferredField)) work.deferredField = raw.work.deferredField;
    if (paused === true) work.paused = true;
    if (deferred === 'unknown' || deferred === 'declined') work.deferred = deferred;
  }
  return { ...(Object.keys(settings).length ? { settings } : {}), ...(Object.keys(work).length ? { work } : {}) };
}
