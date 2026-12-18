import { InvalidInterpretation, type Meaning } from './contract';
import { contextualQuantity } from './context-reply';
import {
  numericEvidence,
  accessAnswers,
  currencyEvidence,
  hasLossEvidence,
  type Field,
  type PreferencePatch,
} from './preferences';
import type { Proposal } from './state';
import type { ProfileEvent } from './profile-reducer';
import type { Turn } from './turn';

// Единственная граница для коротких ответов. Они могут менять только ожидаемое поле.
export function closedAnswer(
  input: string,
  awaiting: Field | null,
  unitValue: number | undefined,
  pending: Proposal | undefined,
  raw: Meaning,
): Extract<Turn, { kind: 'units' }> | { kind: 'events'; events: ProfileEvent[] } | undefined {
  const events: ProfileEvent[] = [];
  const set = (patch: PreferencePatch, label = 'условия', evidence?: string) =>
    events.push({ type: 'set', patch, label, evidence });
  const selection = () => ({ kind: 'events' as const, events });
  const money = [...numericEvidence(input, 'money')];
  const budgetReply =
    (awaiting === 'amount' || pending?.amount != null) &&
    money.length === 1 &&
    /^\d[\d\s.,]*[а-яё₽.]+[.!]?$/u.test(input);
  const durationReply =
    (pending || awaiting === 'horizon') &&
    /^(?:срок\s+)?(?:на\s+)?\d+\s*(?:года?|лет|месяц(?:а|ев)?|мес)[.!]?$/u.test(input)
      ? [...numericEvidence(input, 'months')][0]
      : undefined;
  // Ответ на один закрытый вопрос не меняет остальные параметры,
  // даже если модель повторила историю или перепутала тип действия.
  const key = input.replace(/[.!]+$/u, '').trim();
  const percentages = numericEvidence(key, 'percent');
  if (
    awaiting === 'risk' &&
    percentages.size === 1 &&
    hasLossEvidence(key) &&
    /снижени|просад|убыт|потер[яию]|падени/u.test(key) &&
    !money.length &&
    !numericEvidence(key, 'months').size &&
    !/[?]|доходност|расход|ставк|комисси|гарант|не более|предел/u.test(key)
  ) {
    set({ risk_loss_percent: [...percentages][0] }, 'допустимое снижение', key);
    return selection();
  }
  if (awaiting === 'risk' && /^\d+(?:[.,]\d+)?\s*(?:%|процент(?:а|ов)?)$/u.test(key)) {
    set({ risk_loss_percent: [...numericEvidence(key, 'percent')][0] }, 'допустимое снижение', key);
    return selection();
  }
  if (
    (awaiting === 'currency' || awaiting === 'risk_loss_currency' || pending) &&
    /^(?:в )?(?:руб(?:л[ияь]|лях|лей)?|₽|юан[а-я]*|доллар[а-я]*|евро|rub|cny|usd|eur)$/u.test(key)
  ) {
    const [currency] = currencyEvidence(key);
    if (currency) {
      set(awaiting === 'risk_loss_currency' ? { risk_loss_currency: currency } : { currency }, 'валюту', key);
      return selection();
    }
  }
  if (awaiting === 'liquidity') {
    const access = accessAnswers.find((option) => option.full === key || option.replies.includes(key));
    if (access) {
      set({ liquidity: access.value });
      return selection();
    }
  }
  if ((awaiting === 'amount' || pending?.amount != null) && /^\d+(?:[ \u00a0]\d{3})*(?:[.,]\d+)?$/u.test(key)) {
    set({ amount: Number(key.replace(/\s/g, '').replace(',', '.')) }, 'сумму', key);
    return selection();
  }
  if (budgetReply) {
    const [currency] = currencyEvidence(input);
    set({ amount: money[0], ...(currency ? { currency } : {}) }, 'сумму', input);
    return selection();
  }
  if (durationReply) {
    set({ horizon_months: durationReply }, 'срок', input);
    return selection();
  }
  if ((awaiting === 'risk' || awaiting === 'horizon') && /^\d+(?:[.,]\d+)?$/u.test(input)) {
    const value = Number(input.replace(',', '.'));
    if (!Number.isFinite(value)) throw new InvalidInterpretation();
    return {
      kind: 'units',
      field: awaiting,
      value,
      answer: awaiting === 'risk' ? input + ' — это проценты или сумма в деньгах?' : input + ' — это месяцев или лет?',
    };
  }
  const quantity = contextualQuantity(input, awaiting, unitValue, raw);
  if (quantity) {
    events.push(quantity);
    if (quantity.type === 'propose' && quantity.values.currency) {
      set({ currency: quantity.values.currency });
      delete quantity.values.currency;
    }
    return selection();
  }
  return undefined;
}
