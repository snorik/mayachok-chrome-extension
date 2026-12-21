import { missingFields, nextField, questions, type Preferences } from './preferences';
import type { Dialogue, Proposal } from './state';
import { reduceProfile, type ProfileState } from './profile-reducer';
import type { Turn } from './turn';

export interface Decision {
  turn: Turn;
  preferences: Preferences;
  intent: string;
  profile?: ProfileState;
  rejected?: string[];
}
function confirmation(proposal: Proposal, preferences: Preferences, repeated: boolean) {
  const format = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 10 });
  const details = [
    proposal.amount &&
      'сумма — ' + format(proposal.amount) + (preferences.currency === 'RUB' && !proposal.currency ? ' ₽' : ''),
    proposal.risk_loss_percent != null && 'допустимое снижение — ' + format(proposal.risk_loss_percent) + '%',
    proposal.risk_loss_amount != null && 'допустимое снижение в деньгах — ' + format(proposal.risk_loss_amount),
    proposal.currency && 'валюта — ' + proposal.currency,
    proposal.horizon_months && 'срок — ' + format(proposal.horizon_months) + ' мес.',
  ]
    .filter(Boolean)
    .join(', ');

  return repeated
    ? 'Осталось подтвердить: ' + details.replace(/\.$/u, '') + '. Можно ответить «да» или указать другое значение.'
    : 'Правильно понял, ' + details + '? Ответьте «да» или уточните условия.';
}

export function selectionPolicy(profile: ProfileState, previous?: Dialogue, count?: number, focus?: unknown): Decision {
  const { preferences, proposal, rejected } = profile;
  const base = { preferences, profile, rejected, intent: 'selection' };
  if (Object.keys(proposal).length) {
    const same =
      previous?.proposal &&
      Object.keys({ ...previous.proposal, ...proposal }).every(
        (k) => previous.proposal?.[k as keyof Proposal] === proposal[k as keyof Proposal],
      );
    if (same && previous?.retryConfirmation && !previous.suspended) {
      // Не предлагать третье подтверждение того же набора. Запрашиваем
      // одно значение напрямую, сохраняя остальные предположения.
      const key = Object.keys(proposal)[0] as keyof Proposal;
      const field =
        key === 'horizon_months' ? 'horizon' : key === 'risk_loss_percent' || key === 'risk_loss_amount' ? 'risk' : key;
      const answer =
        field === 'amount'
          ? 'Укажите сумму цифрами и добавьте валюту.'
          : field === 'horizon'
            ? 'Напишите срок числом в месяцах или годах.'
            : questions[field];
      const revised = reduceProfile(preferences, { ...previous, ...profile }, [{ type: 'decline', field: key }], '');
      return { ...base, profile: revised, intent: 'retry', turn: { kind: 'selection', count, ask: { field, answer } } };
    }
    return {
      ...base,
      intent: 'proposal',
      turn: {
        kind: 'selection',
        count,
        ask: { field: null, answer: confirmation(proposal, preferences, !!same), retry: !!same },
      },
    };
  }
  const deferred = previous?.work?.deferredField;
  const missing = missingFields(preferences);
  const preferred =
    focus ??
    (rejected.length
      ? previous?.awaiting
      : preferences.risk_preference && missing.includes('risk') && previous?.awaiting !== 'risk'
        ? 'risk'
        : previous?.awaiting === 'goal' && preferences.amount && missing.includes('horizon')
          ? 'horizon'
          : undefined);
  const first = nextField(preferences, preferred);
  const field =
    deferred && first === deferred && preferred !== deferred ? (missing.find((f) => f !== deferred) ?? first) : first;
  const ask = field && !preferences.holdings?.length ? { field, answer: questions[field] } : undefined;
  if (ask?.field === 'risk' && preferences.risk_preference === 'low')
    ask.answer =
      'Вы предпочитаете небольшой риск. Какое временное снижение стоимости допустимо? Можно указать сумму, процент или сказать, что потери неприемлемы.';
  if (count && ask && preferences.risk_preference && !preferences.goal)
    return {
      ...base,
      turn: {
        kind: 'selection',
        count,
        ask: {
          field: 'goal',
          answer:
            'Чтобы обсудить соответствие фондов, уточните цель. Хотите сохранить деньги, получать выплаты или увеличить капитал? Для примеров без подбора можно назвать группу фондов.',
        },
      },
    };
  if (ask && previous?.awaiting === field && previous.repeatedField && !profile.changed && !count) {
    return {
      ...base,
      intent: 'retry',
      turn: {
        kind: 'chat',
        answer:
          'Оставим этот вопрос открытым. Можно уточнить условия позже или написать «сравни два фонда» и перейти к примерам.',
      },
    };
  }
  if (ask && previous?.awaiting === field && previous.pending === ask.answer) {
    const help: Partial<Record<typeof ask.field, string>> = {
      amount: 'Напишите сумму цифрами или словами и укажите валюту.',
      horizon: 'На сколько месяцев или лет вы хотите вложить деньги?',
      risk: 'Укажите допустимое снижение числом с % или суммой в рублях. Если потери неприемлемы, скажите об этом.',
      currency: 'В какой валюте вы будете тратить деньги?',
      liquidity: 'Выберите один вариант — «в любой момент», «к дате» или «могу отложить».',
    };
    ask.answer = help[ask.field] ?? ask.answer;
  }
  return { ...base, turn: { kind: 'selection', count, ask } };
}
