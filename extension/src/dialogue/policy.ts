import { missingFields, isField, questions, type Preferences } from './preferences';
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
  const missing = missingFields(preferences);
  if (!missing.length || preferences.holdings?.length) return { ...base, turn: { kind: 'selection', count } };
  if (isField(focus) && missing.includes(focus) && focus !== previous?.work?.deferredField) {
    return { ...base, turn: { kind: 'selection', count, ask: { field: focus, answer: questions[focus] } } };
  }
  // Неполный профиль запрещает личный подбор. Дальнейший ход выбирает модель.
  return { ...base, turn: { kind: 'selection', count, needsQuestion: true } };
}
