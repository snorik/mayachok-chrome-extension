import { numericEvidence } from './preferences.mjs';

// Простой вопрос с одной суммой можно обработать без угадывания остальных условий.
export function simpleInvestmentAmount(question) {
  if (typeof question !== 'string' || !/^\s*(?:у\s+меня\s+(?:есть\s+)?)?\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?\s*(?:к|тыс(?:яч[а-яё]*)?\.?|млн\.?)?\s*(?:руб(?:лей|ля|ль)?\.?|₽)\s*[,;:.—-]?\s*(?:куда\s+(?:мне\s+)?(?:вложить|инвестировать)|что\s+(?:с\s+ними\s+)?делать)\s*[?!.,]*\s*$/iu.test(question)) return null;
  const amounts = [...numericEvidence(question, 'money')];
  return amounts.length === 1 && amounts[0] > 0 && amounts[0] <= 1e15 ? amounts[0] : null;
}
