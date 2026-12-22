import { matchesUnitPosition } from './choice';
import {
  currencyEvidence,
  numericEvidence,
  validPreferenceField,
  type Field,
  type PreferencePatch,
} from './preferences';
import type { ProfileEvent } from './profile-reducer';
import type { Schema } from '../llm/types';

const choice = (...values: string[]): Schema => ({ type: 'string', enum: values });
export const replyFields = {
  value: { type: 'number' } as Schema,
  unit: choice('years', 'months', 'percent', 'money'),
  scale: { type: 'integer' } as Schema,
};
// Модель определяет смысл ответа, движок выбирает поле и выполняет арифметику.
// Число без единиц не разрешает модели выбрать единицу за пользователя.
export function contextualQuantity(
  input: string,
  field: Field | null,
  partial: number | undefined,
  data: Record<string, unknown>,
): ProfileEvent | undefined {
  // Некоторые версии модели заполняют только плоские поля ответа.
  // Приводим одно явно указанное значение к тому же контракту.
  const short = !input.includes('?') && input.split(/\s+/u).length <= 6;
  if (field === 'risk' && short && partial == null) {
    const money = [...numericEvidence(input, 'money')];
    if (money.length === 1 && /^\d[\d\s.,]*[а-яё₽.]+[.!]?$/u.test(input))
      data = { reply: 'quantity', value: money[0], unit: 'money' };
    else if (
      typeof data.risk_loss_percent === 'number' &&
      /процент|%/u.test(input) &&
      !money.length &&
      numericEvidence(input).has(data.risk_loss_percent)
    )
      data = { reply: 'quantity', value: data.risk_loss_percent, unit: 'percent' };
  }
  const completing = data.reply === 'unit';
  if (!completing && data.reply !== 'quantity') return;
  if (field !== 'risk' && field !== 'horizon' && field !== 'amount') return;
  const reject: ProfileEvent = {
    type: 'reject',
    label: field === 'risk' ? 'допустимое снижение' : field === 'amount' ? 'сумму' : 'срок',
  };
  const value = completing ? partial : data.value;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || input.includes('?')) return reject;
  const numbers = numericEvidence(input);
  // Незнакомый оборот не отменяет интерпретацию. Если локально не удаётся
  // сверить число и единицу, предлагаем значение только для подтверждения.
  if (!completing && field !== 'amount') {
    if (!short || numericEvidence(input, 'money').size > 1 || /[-−]\s*\d/u.test(input)) return reject;
    if (field === 'horizon') {
      if ((data.unit !== 'years' && data.unit !== 'months') || numericEvidence(input, 'money').size || /%/u.test(input))
        return reject;
      if ((/лет|год/u.test(input) && data.unit !== 'years') || (/мес/u.test(input) && data.unit !== 'months'))
        return reject;
      const months = value * (data.unit === 'years' ? 12 : 1);
      if (!validPreferenceField('horizon_months', months)) return reject;
      if (!numbers.size || !/лет|год|мес/u.test(input)) return { type: 'propose', values: { horizon_months: months } };
    }
    if (field === 'risk' && data.unit === 'percent') {
      if (numbers.size > 1 || numericEvidence(input, 'money').size || !validPreferenceField('risk_loss_percent', value))
        return reject;
      if (!numbers.size || !/процент|%/u.test(input)) return { type: 'propose', values: { risk_loss_percent: value } };
    }
  }
  if (completing) {
    if (!short || field === 'amount') return reject;
    if (numbers.size && (numbers.size !== 1 || !matchesUnitPosition(field, [...numbers][0], data.unit))) return reject;
  } else if (numbers.size && !numbers.has(value) && !numericEvidence(input, 'money').has(value)) return reject;
  const set = (patch: PreferencePatch): ProfileEvent => ({ type: 'set', patch, label: reject.label });
  if (field === 'horizon') {
    if (data.unit !== 'years' && data.unit !== 'months') return reject;
    const months = value * (data.unit === 'years' ? 12 : 1);
    const explicit = numericEvidence(input, 'months');
    if (explicit.size && !explicit.has(months)) return reject;
    return set({ horizon_months: months });
  }
  if (data.unit === 'percent' && field === 'risk') {
    if (numericEvidence(input, 'money').size) return reject;
    return set({ risk_loss_percent: value });
  }
  if (data.unit !== 'money' || input.includes('%')) return reject;
  const scale = completing ? 1 : (data.scale ?? 1);
  if (typeof scale !== 'number' || ![1, 1000, 100000, 1000000].includes(scale)) return reject;
  const money = [...numericEvidence(input, 'money')];
  if (money.length > 1) return reject;
  const amount = money[0] ?? value * scale;
  const [currency] = currencyEvidence(input);
  if (field === 'risk' && !completing && !money.length) {
    if (
      !validPreferenceField('risk_loss_amount', amount) ||
      numericEvidence(input, 'months').size ||
      /процент/u.test(input)
    )
      return reject;
    return { type: 'propose', values: { risk_loss_amount: amount } };
  }
  if (field === 'risk') return set({ risk_loss_amount: amount, ...(currency ? { risk_loss_currency: currency } : {}) });
  if (!validPreferenceField('amount', amount)) return reject;
  if (!money.length) return { type: 'propose', values: { amount, ...(currency ? { currency } : {}) } };
  return set({ amount, ...(currency ? { currency } : {}) });
}
