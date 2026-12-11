import { GROUPS } from './groups.mjs';
import { preferenceProperties, decodePreference } from './preferences.mjs';
export { GROUPS } from './groups.mjs';
export { validPreferences, nextStep } from './preferences.mjs';
const allowed = { group: Object.keys(GROUPS) };
export const tool = { type: 'function', function: { name: 'update_preferences', description: 'Сохранить только явно указанные условия пользователя или их исправления. Не угадывать отсутствующие поля. Числа передавать JSON-числами, holdings — JSON-массивом.', parameters: { type: 'object', properties: preferenceProperties, additionalProperties: false } } };
export const getFundsTool = { type: 'function', function: { name: 'get_funds', description: 'Показать актуальные фонды из каталога ФинМаяка по прямой просьбе пользователя посмотреть или перечислить фонды. Это не подбор и не персональная рекомендация. Для подбора используй update_preferences.', parameters: { type: 'object', properties: {
  group: { type: 'string', enum: allowed.group, description: 'Группа фондов, только если пользователь явно её назвал; иначе параметр не передаётся.' },
  group_name: { type: 'string', description: 'Точное название явно названной группы источника, если её нет в enum; не придумывай группу.' },
  query: { type: 'string', description: 'Название фонда, тикер, ISIN или название управляющей компании, явно указанное пользователем. Не добавляй общие слова.' },
  sort: { type: 'string', enum: ['name', 'return_1y_desc', 'return_2y_desc', 'return_3y_desc', 'return_4y_desc', 'fee_asc', 'nav_desc'], description: 'Только если пользователь явно просит сортировать по показателю; доходность за прошлый период не является прогнозом.' },
} } } };

export const getFundDetailsTool = { type: 'function', function: { name: 'get_fund_details', description: 'Получить свежие подробности одного явно названного фонда: состав, риск, история, расходы и условия выплат, входа и выхода. Не угадывать название или идентификатор.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'Явно названный тикер, ISIN или название фонда' } }, required: ['query'], additionalProperties: false } } };

// Шаблон может начать <think> до возвращаемого продолжения даже при
// enable_thinking=false. Рассуждение не исполняется и не показывается.
export function withoutThinking(text) {
  if (typeof text !== 'string') return text;
  const end = text.indexOf('</think>');
  if (end < 0) return text;
  const thought = text.slice(0, end);
  if (/<\/?(?:think|tool_call|function|parameter)(?:[=>\s]|$)/i.test(thought.replace(/^\s*<think>/, ''))) return text;
  return text.slice(end + '</think>'.length);
}
export function parseToolCall(text) {
  if (typeof text !== 'string') throw new Error('Вызов инструмента отсутствует');
  text = withoutThinking(text);
  const outer = /^\s*<tool_call>\s*<function=(update_preferences|get_funds|get_fund_details)>\s*([\s\S]*?)\s*<\/function>\s*<\/tool_call>\s*$/.exec(text);
  if (!outer) throw new Error('Некорректный вызов инструмента');
  const name = outer[1]; const params = {}; let rest = outer[2].trim();
  const parameter = /^<parameter=([a-z_]+)>\s*([^<>]*?)\s*<\/parameter>\s*/;
  while (rest) {
    const match = parameter.exec(rest);
    if (!match || Object.hasOwn(params, match[1])) throw new Error('Некорректные аргументы инструмента');
    const [, key, value] = match;
    if (name === 'update_preferences') { params[key] = decodePreference(key,value); rest = rest.slice(match[0].length); continue; }
    const validQuery = ['get_funds', 'get_fund_details'].includes(name) && (key === 'query' || (name === 'get_funds' && key === 'group_name')) && value.length > 0 && value.length <= 100 && !/[\x00-\x1f\x7f]/.test(value);
    const validSort = name === 'get_funds' && key === 'sort' && ['name', 'return_1y_desc', 'return_2y_desc', 'return_3y_desc', 'return_4y_desc', 'fee_asc', 'nav_desc'].includes(value);
    const validEnum = (name === 'update_preferences' || (name === 'get_funds' && key === 'group')) && allowed[key]?.includes(value);
    if (!validQuery && !validSort && !validEnum) throw new Error('Некорректные аргументы инструмента');
    params[key] = value; rest = rest.slice(match[0].length);
  }
  if (name === 'get_funds' && params.group && params.group_name) throw new Error('Уточните одну группу.');
  if (name === 'get_fund_details' && !params.query) throw new Error('Нужно уточнить фонд');
  if (name === 'update_preferences' && !Object.keys(params).length) throw new Error('Нет предпочтений для сохранения');
  return { name, params };
}
// Имя функции из вызова без проверки принадлежности: нужно для нейтрального статуса неизвестного инструмента.
export function calledName(text) {
  if (typeof text !== 'string') return null;
  text = withoutThinking(text);
  return /^\s*<tool_call>\s*<function=([A-Za-z0-9_]+)>/.exec(text)?.[1] || null;
}
export function parseCall(text) {
  const call = parseToolCall(text);
  if (call.name !== 'update_preferences') throw new Error('Некорректный вызов инструмента');
  return call.params;
}
