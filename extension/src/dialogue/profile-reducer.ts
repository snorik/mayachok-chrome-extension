import {
  checkPreferenceEvidence,
  mergePreferences,
  validPreferenceField,
  type Field,
  type PreferencePatch,
  type Preferences,
} from './preferences';
import type { Dialogue, Proposal, Sources } from './state';

export type ProfileEvent =
  | { type: 'set'; patch: PreferencePatch; label: string; evidence?: string }
  | { type: 'propose'; values: Proposal }
  | { type: 'confirm' | 'decline'; field?: keyof Proposal }
  | { type: 'reject'; label: string };

export interface ProfileState {
  preferences: Preferences;
  proposal: Proposal;
  sources: Sources;
  pendingSources: Sources;
  rejected: string[];
  changed?: boolean;
}

export function checkedUpdate(
  previous: Preferences,
  patch: PreferencePatch,
  evidence?: string,
  awaiting?: Field | null,
) {
  if (Object.entries(patch).some(([k, v]) => !validPreferenceField(k, v)))
    throw new Error('Уточните запрос: значение вне допустимого диапазона.');
  return evidence === undefined
    ? mergePreferences(previous, patch)
    : checkPreferenceEvidence(patch, evidence, previous, awaiting);
}

// Подтверждённое значение остаётся действующим до принятия замены.
// Для каждого предположения сохраняем исходную реплику, а не последующее «да».
export function reduceProfile(
  previous: Preferences,
  dialogue: Dialogue | undefined,
  events: ProfileEvent[],
  source: string,
  awaiting?: Field | null,
): ProfileState {
  const state: ProfileState = {
    preferences: previous,
    proposal: { ...dialogue?.proposal },
    sources: { ...dialogue?.sources },
    pendingSources: { ...dialogue?.pendingSources },
    rejected: [],
  };
  const quote = source.trim().slice(0, 360);
  function clear(key: keyof Proposal) {
    delete state.proposal[key];
    delete state.pendingSources[key];
  }
  function accept(patch: PreferencePatch, origin: string, evidence?: string) {
    const before = state.preferences;
    const next = checkedUpdate(before, patch, evidence, awaiting);
    for (const key of Object.keys(patch) as (keyof Preferences)[]) {
      if (key === 'risk' || key === 'risk_loss_percent' || key === 'risk_loss_amount') {
        clear('risk_loss_percent');
        clear('risk_loss_amount');
      }
      if (key === 'amount' || key === 'currency' || key === 'horizon_months') clear(key);
    }
    for (const key of Object.keys({ ...before, ...next }) as (keyof Preferences)[]) {
      if (next[key] !== before[key]) state.changed = true;
      if (next[key] === undefined) delete state.sources[key];
      else if (next[key] !== before[key] && origin) state.sources[key] = origin;
    }
    state.preferences = next;
  }
  for (const event of events) {
    switch (event.type) {
      case 'reject':
        state.rejected.push(event.label);
        break;
      case 'set':
        try {
          accept(event.patch, quote, event.evidence);
        } catch {
          state.rejected.push(event.label);
        }
        break;
      case 'propose':
        for (const key of Object.keys(event.values) as (keyof Proposal)[]) {
          const value = event.values[key];
          if (!validPreferenceField(key, value) || value === state.preferences[key] || value === state.proposal[key])
            continue;
          if (key === 'risk_loss_percent') clear('risk_loss_amount');
          if (key === 'risk_loss_amount') clear('risk_loss_percent');
          Object.assign(state.proposal, { [key]: value });
          state.pendingSources[key] = quote;
        }
        break;
      case 'confirm':
      case 'decline':
        for (const key of Object.keys(state.proposal) as (keyof Proposal)[]) {
          if (event.field && key !== event.field) continue;
          if (event.type === 'confirm') accept({ [key]: state.proposal[key] }, state.pendingSources[key] ?? '');
          else clear(key);
        }
    }
  }
  return state;
}
