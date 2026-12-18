import { lossPercentage } from '../dialogue/closed-answer';
import type { QuestionContext } from './context';

// Явные команды навигации и одно числовое поле открытого калькулятора.
// Любая дополнительная фраза возвращает управление интерпретатору.
export function command(c: QuestionContext) {
  const input = c.question.trim().toLowerCase();
  if (/^(?:вернись|верн[её]мся|назад) к подбору[.!]?$/u.test(input)) return { intent: 'selection', reply: 'resume' };
  const d = c.dialogue;
  if (/^(?:напомни|повтори|покажи) (?:мои )?(?:условия|параметры|профиль)[.!?]?$/u.test(input))
    return { intent: 'summary', reply: 'message' };
  if (
    d?.work?.active === 'selection' &&
    !d.proposal &&
    (d.awaiting === 'risk' || d.awaiting === 'horizon') &&
    /^\d+(?:[.,]\d+)?$/u.test(input)
  )
    return { intent: 'selection', reply: 'message' };
  if (d?.proposal && !d.suspended && /^(?:да|нет|верно|подтверждаю)[.!]?$/u.test(input))
    return { intent: 'selection', reply: 'message' };
  if (d?.work?.active !== 'savings' && d?.awaiting && lossPercentage(input.replace(/[.!]+$/u, '').trim(), d.awaiting))
    return { intent: 'selection', reply: 'message' };
  if (!c.dialogue?.work?.savings) return;
  if (/^(?:вернись|верн[её]мся|назад) к расч[её]ту[.!]?$/u.test(input))
    return { intent: 'selection', reply: 'savings' };
  if (
    c.dialogue.work.active === 'savings' &&
    /^(?:ежемесячный взнос|взнос|цель|старт)\s+\d[\d .,]*\s*(?:тыс\.?|млн|тысяч[аи]?)?\s*(?:руб(?:лей|ля|ль)?|₽)[.!]?$/u.test(
      input,
    )
  )
    return { intent: 'selection', reply: 'savings' };
  return undefined;
}
