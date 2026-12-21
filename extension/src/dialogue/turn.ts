import {
  accessAnswers,
  investmentConditions,
  standaloneHorizon,
  type Field,
  type Preferences,
  type PreferencePatch,
} from './preferences';

export type Turn =
  | import('./subject').ReadTurn
  | { kind: 'chat'; answer: string; intro?: boolean; clarifyComparison?: boolean; compareCount?: 2 | 3 }
  | ({ kind: 'examples' } & import('../application/research-agent').Research)
  | { kind: 'units'; field: 'risk' | 'horizon'; value: number; answer: string }
  | { kind: 'selection'; count?: number; ask?: { field: Field | null; answer: string; retry?: boolean } }
  | {
      kind: 'fundChoice';
      frame?: import('./subject').AnswerFrame;
      fund?: import('../domain/fund').FundReference;
      question: string;
    }
  | {
      kind: 'route';
      mode?: string;
      count?: number;
      query?: string;
      page?: boolean;
      topics?: import('./subject').Subject[];
      simple?: boolean;
      direction?: 'min' | 'max';
    };

export function profileReply(
  text: string,
  previous: Preferences,
  awaiting: Field | null,
  allowDuration: boolean,
): PreferencePatch | null {
  const months = standaloneHorizon(text, allowDuration);
  if (months) return { horizon_months: months };
  const key = text
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/u, '')
    .trim();
  if (awaiting === 'amount' && /^\d+(?:[ \u00a0]\d{3})*(?:[.,]\d+)?$/u.test(key)) {
    const amount = Number(key.replace(/\s/g, '').replace(',', '.'));
    if (amount > 0 && amount <= 1e15) return { amount };
  }
  if (awaiting === 'risk' && /^\d+(?:[.,]\d+)?\s*(?:%|процент(?:а|ов)?)$/u.test(key)) return null;
  const money = investmentConditions(text, previous);
  if (money) return money;
  if (/^(?:в рублях|рубли)$/u.test(key) && previous.amount) return { currency: 'RUB' };
  const goal = /^(?:(?:хочу|цель)\s+)?(сохранить\s+деньги|получать\s+выплаты|растить\s+капитал)$/u.exec(key);
  if (goal)
    return goal[1].startsWith('сохранить')
      ? { goal: 'preserve' }
      : goal[1].startsWith('получать')
        ? { goal: 'income', income_mode: 'payouts' }
        : { goal: 'growth' };
  const access = accessAnswers.find(
    (option) => option.full === key.replace(/^(?:я\s+)?(?:готова?|могу)\s+(?=отложить выход$)/u, 'могу '),
  );
  if (access) return { liquidity: access.value };
  if (/^(?:теперь\s+)?(?:я\s+)?не\s+готов(?:а)?\s+к\s+(?:убытку|потерям|снижению)$/u.test(key)) return { risk: 'no' };
  return null;
}
