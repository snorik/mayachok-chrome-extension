import { isField, legacyField, type Field, validPreferences } from './preferences';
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
export interface Dialogue {
  version: 1;
  list: FundReference[];
  focus: FundReference | null;
  excluded: number[];
  last: { type: Action; ids: number[] } | null;
  pending: string | null;
  awaiting?: Field | null;
  requestedCount?: number;
  unitValue?: number;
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
  return {
    version: 1,
    list: list.map(reference),
    focus: focus && reference(focus),
    excluded,
    last: last as Dialogue['last'],
    pending,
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
  return { version: 1, list, focus, excluded, last: { type, ids: type === 'exclude' ? removed : objects }, pending };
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
