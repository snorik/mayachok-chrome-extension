import { unitQuestion } from '../dialogue/choice';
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
  // Валюта убытка уточняет денежный предел. Явно названный процент
  // заменяет весь предел, в том числе при исправлении предыдущего ответа.
  const corrected = lossPercentage(key, awaiting);
  if (corrected) {
    set({ risk_loss_percent: [...numericEvidence(corrected, 'percent')][0] }, 'допустимое снижение', corrected);
    return selection();
  }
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
      answer: unitQuestion(awaiting, input),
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

export function lossPercentage(key: string, awaiting: Field | null) {
  const corrected = key
    .replace(/^(?:(?:ой|нет|простите|извините)[, ]+)+/u, '')
    .replace(
      /^(?:я )?(?:имела? в виду|точнее|вернее|поправка|ошиб(?:ся|лась)|не (?:деньги|сумма|рубли|\d+(?:[.,]\d+)?\s*%?),? а)[, :]+/u,
      '',
    );
  if (
    (awaiting === 'risk' || awaiting === 'risk_loss_currency') &&
    /^\d+(?:[.,]\d+)?\s*(?:%|процент(?:а|ов)?)$/u.test(corrected)
  ) {
    return corrected;
  }
  return undefined;
}
