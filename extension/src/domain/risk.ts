// Формулировки основаны на материалах Банка России о ПИФ и риске убытков:
// https://www.cbr.ru/rsci/data_showcase/ и https://www.cbr.ru/RSCI/faq
export const RISK_TEXT =
  'Стоимость пая может снижаться, поэтому возможен убыток. Прошлая доходность не гарантирует будущую. При выборе фонда учитывайте его стратегию, комиссии, срок и свою готовность к риску. Если вы не готовы принять возможный убыток или данных недостаточно, подходящий фонд определить нельзя.';
export const LIMIT_TEXT =
  'Пока я могу объяснить общие риски фондов. Для ответа на этот вопрос проверенных данных недостаточно; откройте каталог и изучите документы фонда.';

export function isRiskQuestion(question: string) {
  return typeof question === 'string' && /риск|убыт|потер|просад|гарант|сомнева|сомнен|боюсь|опаса/i.test(question);
}

export function checkedAnswer(question: string, candidate: unknown) {
  const relevant = isRiskQuestion(question) || /доход|денежн.*рын|фонд/i.test(question);
  if (!relevant) return LIMIT_TEXT;
  // Семантическую эквивалентность произвольного текста надёжно не проверить:
  // принимаем только полное совпадение с проверенным текстом.
  return typeof candidate === 'string' && candidate.trim() === RISK_TEXT ? candidate.trim() : RISK_TEXT;
}

// На короткое выражение сомнения можно ответить проверенным объяснением,
// не скрывая другие явно запрошенные действия за общим резервным текстом.
export function doubtFallback(question: string) {
  return typeof question === 'string' &&
    /^\s*(?:(?:я\s+)?(?:сомневаюсь|боюсь|опасаюсь|не\s+уверен(?:а)?)|(?:а\s+)?(?:ты\s+)?гарантируешь(?:\s+(?:доходность|доход|прибыль))?)\s*[.!?]*\s*$/iu.test(
      question,
    )
    ? RISK_TEXT
    : null;
}
