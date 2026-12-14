import { numericEvidence } from './preferences.mjs';

// Простой вопрос с одной суммой можно обработать без угадывания остальных условий.
export function simpleInvestmentAmount(question) {
  if (typeof question !== 'string' || !/^\s*(?:у\s+меня\s+(?:есть\s+)?)?\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?\s*(?:к|тыс(?:яч[а-яё]*)?\.?|млн\.?)?\s*(?:руб(?:лей|ля|ль)?\.?|₽)\s*[,;:.—-]?\s*(?:куда\s+(?:мне\s+)?(?:вложить|инвестировать)|что\s+(?:с\s+ними\s+)?делать)\s*[?!.,]*\s*$/iu.test(question)) return null;
  const amounts = [...numericEvidence(question, 'money')];
  return amounts.length === 1 && amounts[0] > 0 && amounts[0] <= 1e15 ? amounts[0] : null;
}

export function isCombinedFundResearch(question) {
  if (typeof question !== 'string' || !/^\s*найди(?:те)?\s+похожие\s+на\s+этот\s+фонд\s*,?\s*сравни(?:те)?\s+расходы\s+и\s+посчитай(?:те)?\s+результат\s+на\s+\d(?:[\d\s\u00a0]*\d)?(?:[.,]\d+)?\s*(?:к|тысяч[а-яё]*|тыс\.?|млн\.?|руб(?:лей|ля|ль)?\.?|₽)\s*(?:руб(?:лей|ля|ль)?\.?|₽)?\s+за\s+прошлый\s+год\s*[.!?]*\s*$/iu.test(question)) return false;
  return numericEvidence(question,'money').size === 1;
}

export function validPendingFundResearch(value) {
  return typeof value === 'string' && value.length <= 2000 && isCombinedFundResearch(value) ? value : null;
}

export function isAmbiguousFundOrdinal(question) {
  return typeof question === 'string'
    && /(?<![а-яё])(?:перв(?:ый|ого|ому|ом)|втор(?:ой|ого|ому|ом)|трет(?:ий|ьего|ьему|ьем))\s+фонд[а-яё]*/iu.test(question)
    && !/(?<![A-Za-z0-9])[A-Z]{2,6}(?![A-Za-z0-9])/u.test(question);
}

// Контекст открытой карточки применяется только к коротким общим вопросам,
// в которых нет названия другого фонда или нескольких действий.
export function isFundPageTopicQuestion(question) {
  if (typeof question !== 'string') return false;
  return /^\s*(?:какие\s+расходы\s+(?:я\s+)?понесу|(?:а\s+)?если\s+(?:я\s+)?выйду\s+через\s+(?:\d+|один|одного|два|двух|две|три|тр[её]х|четыре|четыр[её]х|пять|шесть|десять|двенадцать)\s+(?:месяц(?:а|ев)?|мес\.?|год(?:а)?|лет)|(?:я\s+)?хочу\s+получать\s+выплаты\s+от\s+(?:этого\s+)?фонда)\s*[?!.,]*\s*$/iu.test(question);
}
