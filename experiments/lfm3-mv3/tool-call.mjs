// Только экспериментальный инструмент с фиктивными данными, без сети.
/** @param {unknown} text */
export function runTestTool(text) {
  if (typeof text !== 'string') throw new Error('Вызов инструмента отсутствует');
  const match = /^\s*<tool_call>\s*<function=get_fund_price>\s*<parameter=ticker>\s*([A-Z0-9]{1,12})\s*<\/parameter>\s*<\/function>\s*<\/tool_call>\s*$/.exec(text);
  if (!match) throw new Error('Некорректный или неподдерживаемый вызов инструмента');
  if (match[1] !== 'LQDT') throw new Error('Тикер отсутствует в тестовых данных');
  return { ticker: match[1], price: 123.45, source: 'тестовые данные' };
}
