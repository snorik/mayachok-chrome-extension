import { selectedUnit } from './choice';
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
  reply: choice(
    'message',
    'simplify',
    'holdings',
    'risk_question',
    'accept',
    'decline',
    'quantity',
    'unit',
    'open_horizon',
    'compare_examples',
    'resume',
    'defer',
    'savings',
  ),
  value: { type: 'number' } as Schema,
  unit: choice('years', 'months', 'percent', 'money'),
  scale: { type: 'integer' } as Schema,
};
export function replyInstructions(field: Field | null, proposal: boolean, partial: boolean) {
  const rules = [
    'Если человек не хочет отвечать или пока не определился, reply=defer. Для плана накоплений reply=savings. amount — старт, target — стоимость покупки, monthly — ежемесячный взнос. Не заполняй неизвестные поля.',
    'reply описывает действие пользователя. Для обычных сообщений reply=message. Сравнить несколько примеров без названий → reply=compare_examples, count=2 или 3. С названиями → tools. Вернуться к подбору → reply=resume.',
  ];
  if (proposal)
    rules.push(
      'Согласие со всем предложением, включая разговорное «ага», → reply=accept. Отказ → reply=decline. Исправление не является согласием.',
    );
  if (partial) rules.push('Ответ только единицей → reply=unit и unit. Не повторяй число, его хранит приложение.');
  if (field === 'horizon')
    rules.push(
      'Нет планов тратить или даты → reply=open_horizon. Примерный срок «лет через семь» → reply=quantity, value=7, unit=years. Единицы срока years или months.',
    );
  if (field === 'amount' || field === 'risk')
    rules.push(
      'Ответ на текущий вопрос одним числом → reply=quantity, value до умножения, unit=money или percent. Для денег scale — множитель, currency только при явной валюте. Пара сотен тысяч рублей → value=2, scale=100000, unit=money, currency=RUB. 15 тр → value=15, scale=1000, unit=money, currency=RUB.',
      field === 'risk'
        ? 'Сейчас речь о допустимой потере, бюджет не меняется. «Немного, процентов семь» → reply=quantity, value=7, unit=percent.'
        : 'Сейчас речь о бюджете.',
    );
  if (field === 'amount')
    rules.push('«Две сотни тысяч» → {"intent":"selection","reply":"quantity","value":2,"unit":"money","scale":100000}');
  if (field === 'risk')
    rules.push('«Примерно процентов семь» → {"intent":"selection","reply":"quantity","value":7,"unit":"percent"}');
  if (field === 'horizon') rules.push('«Не собираюсь расходовать» → {"intent":"selection","reply":"open_horizon"}');
  return rules.join('\n');
}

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
  const short =
    !/[?]|гарант|доход|комисси|расход|ставк|не готов|не хочу|не более|предел|влож|бюджет|сумма|капитал/u.test(input) &&
    input.split(/\s+/u).length <= 6;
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
  let explicitChoice = false;
  if (partial != null) {
    const key = input.replace(/[.!]+$/u, '').trim();
    const chosen = field === 'horizon' || field === 'risk' ? selectedUnit(field, key) : undefined;
    explicitChoice = chosen != null;
    const unit = /^(%|процент(?:а|ов|ы)?)$/u.test(key)
      ? 'percent'
      : /^(лет|года?)$/u.test(key)
        ? 'years'
        : /^месяц(?:а|ев)?$/u.test(key)
          ? 'months'
          : currencyEvidence(key).length === 1 && !numericEvidence(key).size
            ? 'money'
            : null;
    if (chosen) data = { reply: 'unit', unit: chosen };
    else if (unit) data = { reply: 'unit', unit };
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
  if (
    completing
      ? !explicitChoice && (!short || numbers.size > 0 || field === 'amount')
      : numbers.size && !numbers.has(value) && !numericEvidence(input, 'money').has(value)
  )
    return reject;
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
