import { restoreFrame, type AnswerFrame } from './subject';
import { restoreWorkspace, type Settings, type Work } from './workspace';
import {
  isField,
  legacyField,
  type Field,
  type Preferences,
  validPreferenceField,
  validPreferences,
} from './preferences';
import { isRecord } from '../validation';
import type { FundReference } from '../domain/fund';

const actions = [
  'search',
  'details',
  'compare',
  'overlap',
  'exclude',
  'calculate',
  'clarify',
  'anonymous',
  'chat',
] as const;
export type Action = (typeof actions)[number];
export interface Proposal {
  risk_loss_percent?: number;
  risk_loss_amount?: number;
  amount?: number;
  horizon_months?: number;
  currency?: string;
}
function isProposal(value: unknown): value is Proposal {
  return (
    isRecord(value) &&
    Object.keys(value).length > 0 &&
    !(value.risk_loss_percent != null && value.risk_loss_amount != null) &&
    Object.entries(value).every(
      ([key, v]) =>
        ['amount', 'horizon_months', 'currency', 'risk_loss_percent', 'risk_loss_amount'].includes(key) &&
        validPreferenceField(key, v),
    )
  );
}
export type Sources = Partial<Record<keyof Preferences, string>>;
function restoreSources(value: unknown, fields: unknown): Sources | undefined {
  if (!isRecord(value) || !isRecord(fields)) return;
  const entries = Object.entries(value).filter(
    ([key, text]) =>
      Object.hasOwn(fields, key) &&
      validPreferenceField(key, fields[key]) &&
      typeof text === 'string' &&
      text.length <= 360,
  );
  return entries.length ? Object.fromEntries(entries) : undefined;
}
export interface Dialogue {
  frame?: AnswerFrame;
  previousFocus?: FundReference;
  previousList?: FundReference[];
  compared?: FundReference[];
  settings?: Settings;
  work?: Work;
  sources?: Sources;
  pendingSources?: Sources;
  proposal?: Proposal;
  suspended?: boolean;
  retryConfirmation?: boolean;
  repeatedField?: boolean;
  version: 1;
  list: FundReference[];
  focus: FundReference | null;
  excluded: number[];
  last: { type: Action; ids: number[] } | null;
  pending: string | null;
  awaiting?: Field | null;
  requestedCount?: number;
  detailsQuestion?: string;
  unitValue?: number;
  compareCount?: 2 | 3;
  intent?: 'selection' | 'intro';
}
export function emptyDialogue(): Dialogue {
  return { version: 1, list: [], focus: null, excluded: [], last: null, pending: null };
}
const validId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
const ids = (v: unknown): v is number[] => Array.isArray(v) && v.every(validId) && new Set(v).size === v.length;
const reference = ({ id, name, url, ticker, isin }: FundReference): FundReference => ({ id, name, url, ticker, isin });
export function isFundReference(value: unknown): value is FundReference {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    Number.isSafeInteger(value.id) &&
    value.id > 0 &&
    typeof value.name === 'string' &&
    value.url === `https://finmayak.com/funds/${value.id}` &&
    ['isin', 'ticker'].every((key) => value[key] == null || typeof value[key] === 'string') &&
    ['actualFeePercent', 'return1y'].every((key) => value[key] == null || Number.isFinite(value[key]))
  );
}
export function restoreDialogue(value: unknown): Dialogue {
  if (!isRecord(value) || value.version !== 1) return emptyDialogue();
  const { list, focus, excluded, last, pending } = value;
  if (
    !Array.isArray(list) ||
    !list.every(isFundReference) ||
    !ids(list.map((f) => f.id)) ||
    !ids(excluded) ||
    (focus !== null && !isFundReference(focus)) ||
    (last !== null && (!isRecord(last) || !actions.some((a) => a === last.type) || !ids(last.ids))) ||
    (pending !== null && typeof pending !== 'string')
  )
    return emptyDialogue();
  const keepProposal = (pending || value.suspended === true) && isProposal(value.proposal);
  const sources = restoreSources(value.sources, value.preferences);
  const pendingSources = restoreSources(value.pendingSources, value.proposal);
  const frame = restoreFrame(value.frame);
  const refs = (v: unknown) =>
    Array.isArray(v) && v.every(isFundReference) && ids(v.map((f) => f.id)) ? v.map(reference) : undefined;
  const previousList = refs(value.previousList);
  const compared = refs(value.compared);
  return {
    ...(frame ? { frame } : {}),
    ...(previousList?.length ? { previousList } : {}),
    ...(compared && [2, 3].includes(compared.length) ? { compared } : {}),
    ...(isFundReference(value.previousFocus) ? { previousFocus: reference(value.previousFocus) } : {}),
    ...restoreWorkspace(value),
    ...(sources ? { sources } : {}),
    ...(isField(value.awaiting) && value.repeatedField === true ? { repeatedField: true } : {}),
    ...(keepProposal && value.retryConfirmation === true ? { retryConfirmation: true } : {}),
    ...(keepProposal && pendingSources ? { pendingSources } : {}),
    version: 1,
    list: list.map(reference),
    ...(pending &&
    list.length > 1 &&
    isRecord(last) &&
    last.type === 'clarify' &&
    typeof value.detailsQuestion === 'string' &&
    value.detailsQuestion.trim()
      ? { detailsQuestion: value.detailsQuestion }
      : {}),
    focus: focus && reference(focus),
    excluded,
    last: last as Dialogue['last'],
    pending,
    ...(keepProposal
      ? { proposal: value.proposal as Proposal, ...(value.suspended === true ? { suspended: true } : {}) }
      : {}),
    ...(value.compareCount === 2 || value.compareCount === 3 ? { compareCount: value.compareCount } : {}),
    ...(typeof value.unitValue === 'number' && Number.isFinite(value.unitValue) && value.unitValue >= 0
      ? { unitValue: value.unitValue }
      : {}),
    ...('awaiting' in value
      ? { awaiting: isField(value.awaiting) ? value.awaiting : null }
      : legacyField(pending)
        ? { awaiting: legacyField(pending) }
        : {}),
    ...(value.intent === 'selection' || value.intent === 'intro' ? { intent: value.intent } : {}),
    ...(typeof value.requestedCount === 'number' && [1, 2, 3].includes(value.requestedCount)
      ? { requestedCount: value.requestedCount }
      : {}),
  };
}

export function advance(
  previous: Dialogue,
  type: Action,
  shown: FundReference[],
  removed: number[],
  pending: string | null,
  objects = shown.map((f) => f.id),
): Dialogue {
  const excluded = [...new Set([...previous.excluded, ...removed])];
  const update =
    type === 'exclude' || (shown.length > 0 && !(['details', 'calculate'].includes(type) && previous.list.length));
  const list = update ? shown.map(reference) : previous.list;
  const focus = shown.length === 1 && type !== 'exclude' ? reference(shown[0]) : update ? null : previous.focus;
  const previousFocus = previous.focus && previous.focus.id !== focus?.id ? previous.focus : previous.previousFocus;
  const previousList =
    update && previous.list.length && previous.list.map((f) => f.id).join() !== list.map((f) => f.id).join()
      ? previous.list
      : previous.previousList;
  const compared =
    type === 'compare' || type === 'overlap' ? shown.map(reference) : update ? undefined : previous.compared;
  return {
    ...(previousFocus && !excluded.includes(previousFocus.id) ? { previousFocus } : {}),
    ...(previousList ? { previousList } : {}),
    ...(compared?.length ? { compared } : {}),
    version: 1,
    list,
    focus,
    excluded,
    last: { type, ids: type === 'exclude' ? removed : objects },
    pending,
  };
}

export const historyKeys = [
  'dialogue',
  'messages',
  'preferences',
  'awaitingConfirmation',
  'pendingConditional',
  'pendingFundResearch',
];

export function readDialogue(stored: Record<string, unknown>) {
  const saved = isRecord(stored.dialogue) && stored.dialogue.version === 1 ? stored.dialogue : stored;
  return { saved, preferences: validPreferences(saved.preferences), dialogue: restoreDialogue(stored.dialogue) };
}

export function finishDialogue(
  previous: Dialogue,
  next: Dialogue,
  step: {
    turn: import('./turn').Turn;
    question?: string;
    detailsQuestion?: string;
    work?: Work;
    settings?: Settings;
    profile?: import('./profile-reducer').ProfileState;
    field: Field | null;
    awaiting: Field | null;
    selection: boolean;
    displayed: boolean;
    requestedCount?: number;
  },
): Dialogue {
  const { turn, field, awaiting, selection, displayed, requestedCount, profile } = step;
  const result = { ...next, awaiting: field };
  if (turn.kind === 'chat' && turn.clarifyComparison) result.frame = previous.frame;
  if (step.detailsQuestion) {
    result.detailsQuestion = step.detailsQuestion;
    result.frame =
      turn.kind === 'fundChoice' && turn.frame
        ? turn.frame
        : { operation: 'details', topics: turn.kind === 'route' ? (turn.topics ?? []) : [] };
  }
  const action = next.last?.type;
  if (displayed && (action === 'details' || action === 'compare' || action === 'overlap')) {
    result.frame =
      turn.kind === 'inspect' || (turn.kind === 'fundChoice' && turn.frame)
        ? turn.frame
        : {
            operation: action,
            topics: turn.kind === 'route' || turn.kind === 'examples' ? (turn.topics ?? []) : [],
            ...((turn.kind === 'route' || turn.kind === 'examples') && turn.direction
              ? { direction: turn.direction }
              : {}),
          };
  }
  const work = step.work ?? previous.work;
  const settings = step.settings ?? previous.settings;
  if (work && Object.keys(work).length) result.work = work;
  if (settings && Object.keys(settings).length) result.settings = settings;
  const sideTask =
    turn.kind === 'examples' ||
    turn.kind === 'inspect' ||
    turn.kind === 'fundChoice' ||
    (turn.kind === 'route' && work?.active === 'research' && !profile);
  const continuing =
    !selection &&
    previous.intent === 'selection' &&
    (sideTask || (next.last?.type === 'chat' && !next.pending && !displayed));
  if (
    turn.kind === 'selection' &&
    field &&
    field === awaiting &&
    turn.ask &&
    !turn.count &&
    !profile?.changed &&
    previous.unitValue == null
  )
    result.repeatedField = true;
  if (continuing) {
    result.awaiting = awaiting;
    if (previous.unitValue != null) result.unitValue = previous.unitValue;
  }
  if (continuing && sideTask && previous.requestedCount) result.requestedCount = previous.requestedCount;
  if (work?.deferredField === awaiting && work.paused) delete result.unitValue;
  if (field && field === awaiting && profile?.rejected.length && previous.unitValue != null)
    result.unitValue = previous.unitValue;
  if (turn.kind === 'chat' && turn.compareCount) result.compareCount = turn.compareCount;
  if (turn.kind === 'units') result.unitValue = turn.value;
  if (turn.kind === 'conversation' && turn.subject !== 'conversation' && turn.subject !== 'clarification')
    result.intent = 'intro';
  else if (selection || field || continuing) result.intent = 'selection';
  if (result.intent === 'selection' && requestedCount && !displayed) result.requestedCount = requestedCount;
  const sources = profile?.sources ?? previous.sources;
  if (sources && Object.keys(sources).length) result.sources = sources;
  if (profile && Object.keys(profile.proposal).length) {
    if (turn.kind === 'selection' && turn.ask?.retry) result.retryConfirmation = true;
    if (field) result.suspended = true;
    result.proposal = profile.proposal;
    result.pendingSources = profile.pendingSources;
  }
  if (!profile && previous.proposal && (!displayed || sideTask) && !selection) {
    result.proposal = previous.proposal;
    result.pendingSources = previous.pendingSources;
    result.suspended = true;
    result.requestedCount = previous.requestedCount;
  }
  return result;
}
