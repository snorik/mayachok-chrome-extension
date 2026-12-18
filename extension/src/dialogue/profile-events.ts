import {
  checkPreferenceEvidence,
  currencyEvidence,
  hasGoalEvidence,
  hasLossEvidence,
  numericEvidence,
  validPreferenceField,
  type Field,
  type PreferencePatch,
  type Preferences,
} from './preferences';
import type { ProfileEvent } from './profile-reducer';
import type { Proposal } from './state';
export const goalOptions = {
  preserve: 'сохранить накопления',
  income: 'получать регулярные выплаты',
  growth: 'увеличить капитал',
};
// Отдельная утвердительная часть сообщения остаётся основанием даже
// перед вопросом. Несколько конкурирующих целей требуют уточнения.
export function explicitGoal(input: string) {
  const goals = new Set<string>();
  for (const clause of input.split(/[.!;]|,(?!\d)/u)) {
    if (
      /[?]|(?:^|\s)(?:не|если|или|можно|ли)\s/u.test(clause) ||
      !/(?:хочу|моя цель|для меня важно|нужно|планирую)/u.test(clause)
    )
      continue;
    for (const goal of Object.keys(goalOptions)) if (hasGoalEvidence(goal, clause)) goals.add(goal);
  }
  return goals.size === 1 ? [...goals][0] : undefined;
}
function supportsHalf(input: string) {
  return /половин|вдвое меньше|50\s*%/iu.test(input) && !/не\s+половин/iu.test(input);
}

// Преобразуем скалярный ответ локальной модели в независимые события.
// В этом модуле профиль только читается.
export function profileEvents({
  input,
  evidence,
  old,
  awaiting,
  data: extracted,
  pending,
  prior,
}: {
  input: string;
  evidence: string;
  old: Preferences;
  awaiting: Field | null;
  data: Record<string, unknown>;
  pending?: Proposal;
  prior: ProfileEvent[];
}) {
  const data = { ...extracted };
  // Поля из истории или примеров в промпте не создают даже
  // сообщения об ошибке, если пользователь не обсуждал потерю.
  if (
    awaiting !== 'risk' &&
    awaiting !== 'risk_loss_currency' &&
    !hasLossEvidence(input) &&
    !/готов|процент|%/u.test(input)
  ) {
    delete data.risk;
    delete data.risk_loss_amount;
    delete data.risk_loss_percent;
  }
  const statedGoal = explicitGoal(input);
  if (statedGoal) data.goal = statedGoal;
  const money = [...numericEvidence(input, 'money')];
  const events: ProfileEvent[] = [];
  const set = (patch: PreferencePatch, label = 'условия', evidence?: string) =>
    events.push({ type: 'set', patch, label, evidence });
  const reject = (label: string) => events.push({ type: 'reject', label });
  const statedBudget = /(?:^|\s)у меня есть\s+(\d[\d\s.,]*[а-яё₽.]+)/u.exec(input);
  // Числа берём из реплики даже при пропуске или ошибке масштаба в ответе модели.
  if (
    money.length === 1 &&
    !hasLossEvidence(input) &&
    awaiting !== 'risk' &&
    !data.operation &&
    !data.risk_loss_amount &&
    statedBudget &&
    numericEvidence(statedBudget[1], 'money').has(money[0])
  ) {
    data.amount = money[0];
    const currencies = currencyEvidence(input);
    if (currencies.length === 1) data.currency = currencies[0];
  }
  // Если модель сама посчитала половину, всё равно повторяем вычисление локально.
  if (supportsHalf(input) && old.amount && data.amount === old.amount / 2 && !money.length) {
    data.operation = 'half';
    delete data.amount;
  }
  const proposal: Proposal = {};
  for (const event of prior)
    if ((event.type === 'confirm' || event.type === 'decline') && event.field) delete data[event.field];
  const durationMentioned =
    /(?<![а-яё])(?:год[а-яё]*|лет|мес(?:яц[а-яё]*)?|полгода|квартал[а-яё]*|срок)(?![а-яё])/u.test(input);
  if (!durationMentioned) delete data.horizon_months;
  if (
    (pending || durationMentioned) &&
    !money.length &&
    !currencyEvidence(input).length &&
    !/сумм|денег|бюджет|влож|тыс|тыщ|млн|миллион|мульт|лям|сотк|есть|капитал/u.test(input) &&
    !/^\d+[.,]?\d*$/u.test(input)
  )
    delete data.amount;
  // Локальные проверки подтверждают извлечение. Непривычные формулировки
  // остаются предложением до явного согласия пользователя.
  const months = numericEvidence(evidence, 'months');
  if (
    typeof data.horizon_months === 'number' &&
    validPreferenceField('horizon_months', data.horizon_months) &&
    !months.size &&
    data.horizon_months !== old.horizon_months
  ) {
    proposal.horizon_months = data.horizon_months;
    delete data.horizon_months;
  }
  if (
    typeof data.amount === 'number' &&
    validPreferenceField('amount', data.amount) &&
    !money.length &&
    !data.operation &&
    !data.risk_loss_amount &&
    !hasLossEvidence(input) &&
    awaiting !== 'risk' &&
    data.amount !== old.amount &&
    !/^\d[\d\s.,]*$/u.test(input)
  ) {
    proposal.amount = data.amount;
    delete data.amount;
  }
  const currencies = currencyEvidence(input);
  if (currencies.length === 1 && (proposal.amount || data.amount != null) && !data.risk_loss_amount)
    data.currency = currencies[0];
  if (typeof data.currency === 'string' && !currencies.includes(data.currency)) {
    if (
      validPreferenceField('currency', data.currency) &&
      !currencies.length &&
      (awaiting === 'currency' || /валют|бакс|рубл|еврик/u.test(input)) &&
      data.currency !== old.currency
    )
      proposal.currency = data.currency;
    if (currencies.length === 1) data.currency = currencies[0];
    else delete data.currency;
  }
  if (Object.keys(proposal).length) events.push({ type: 'propose', values: proposal });
  const apply = (label: string, patch: PreferencePatch) => set(patch, label, evidence);
  const { goal, liquidity, currency, amount, horizon_months, risk, risk_loss_amount, risk_loss_percent, operation } =
    data;
  if (
    typeof goal === 'string' &&
    Object.hasOwn(goalOptions, goal) &&
    /[а-яё]{3}/u.test(input) &&
    !/(?:^|\s)не\s+(?:хочу|надо|нуж|раст|сохран|увелич|получ)/iu.test(input)
  ) {
    const patch = goal === 'income' ? { goal, income_mode: 'payouts' } : { goal };
    if (
      input.endsWith('?') ||
      (goal === 'income' && awaiting !== 'goal' && !/выплат|поступлен|доход|дивиденд|рент/iu.test(input))
    ) {
      try {
        checkPreferenceEvidence({ goal }, input, old);
        set(patch);
      } catch {
        /* Вопрос не подтверждает смену цели. */
      }
    } else set(patch);
  }
  if (typeof liquidity === 'string' && validPreferenceField('liquidity', liquidity) && /[а-яё]{3}/u.test(input))
    set({ liquidity });
  const lossMoney = risk_loss_amount != null;
  const moneyCurrency = currency != null && !lossMoney ? { currency: currency as string } : {};
  if (operation != null) {
    if (
      operation === 'half' &&
      old.amount &&
      amount == null &&
      supportsHalf(input) &&
      validPreferenceField('amount', old.amount / 2)
    )
      set({ amount: old.amount / 2 });
    else reject('сумму');
  } else if (amount != null) {
    if (
      lossMoney ||
      ((awaiting === 'risk' || hasLossEvidence(input)) &&
        numericEvidence(input, 'money').size === 1 &&
        risk_loss_percent == null)
    )
      reject('сумму');
    else {
      apply('сумму', { amount: amount as number });
      if (moneyCurrency.currency) apply('валюту', moneyCurrency);
    }
  } else if (moneyCurrency.currency)
    apply('валюту', awaiting === 'risk_loss_currency' ? { risk_loss_currency: moneyCurrency.currency } : moneyCurrency);
  if (horizon_months != null) apply('срок', { horizon_months: horizon_months as number });
  if (risk != null || lossMoney || risk_loss_percent != null) {
    if (
      [risk, risk_loss_amount, risk_loss_percent].filter((v) => v != null).length !== 1 ||
      (risk != null && risk !== 'no') ||
      (lossMoney && amount != null)
    )
      reject('допустимое снижение');
    else
      apply(
        'допустимое снижение',
        risk === 'no'
          ? { risk: 'no' }
          : lossMoney
            ? {
                risk_loss_amount: risk_loss_amount as number,
                ...(currency ? { risk_loss_currency: currency as string } : {}),
              }
            : { risk_loss_percent: risk_loss_percent as number },
      );
  }
  const count =
    typeof data.count === 'number' &&
    [1, 2, 3].includes(data.count) &&
    /фонд|пример|вариант|покаж|топ|предлож|пар[уы]|тройк/u.test(input) &&
    (!numericEvidence(input).size || numericEvidence(input).has(data.count))
      ? data.count
      : undefined;
  return { events, count };
}
