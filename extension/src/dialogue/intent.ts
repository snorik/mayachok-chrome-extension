import { GROUPS } from '../domain/groups.ts';
import { preferenceProperties, decodePreference } from './preferences.ts';
export { GROUPS } from '../domain/groups.ts';
export { validPreferences, nextStep } from './preferences.ts';
const allowed: Record<string, string[]> = { group: Object.keys(GROUPS) };
export const tool = {
  type: 'function',
  function: {
    name: 'update_preferences',
    description:
      'Сохранить только явно указанные условия пользователя или их исправления. Не угадывать отсутствующие поля. Числа передавать JSON-числами, holdings — JSON-массивом.',
    parameters: { type: 'object', properties: preferenceProperties, additionalProperties: false },
  },
};
export const getFundsTool = {
  type: 'function',
  function: {
    name: 'get_funds',
    description:
      'Показать актуальные фонды из каталога ФинМаяка по прямой просьбе пользователя посмотреть или перечислить фонды. Это не подбор и не персональная рекомендация. Для подбора используй update_preferences.',
    parameters: {
      type: 'object',
      properties: {
        group: {
          type: 'string',
          enum: allowed.group,
          description: 'Группа фондов, только если пользователь явно её назвал; иначе параметр не передаётся.',
        },
        group_name: {
          type: 'string',
          description: 'Точное название явно названной группы источника, если её нет в enum; не придумывай группу.',
        },
        query: {
          type: 'string',
          description:
            'Название фонда, тикер, ISIN или название управляющей компании, явно указанное пользователем. Не добавляй общие слова.',
        },
        sort: {
          type: 'string',
          enum: ['name', 'return_1y_desc', 'return_2y_desc', 'return_3y_desc', 'return_4y_desc', 'fee_asc', 'nav_desc'],
          description:
            'Только если пользователь явно просит сортировать по показателю; доходность за прошлый период не является прогнозом.',
        },
      },
    },
  },
};

export const getFundDetailsTool = {
  type: 'function',
  function: {
    name: 'get_fund_details',
    description:
      'Получить свежие подробности одного явно названного фонда: состав, риск, история, расходы и условия выплат, входа и выхода. Не угадывать название или идентификатор.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Явно названный тикер, ISIN или название фонда' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
};

// Шаблон может начать <think> до возвращаемого продолжения даже при
// enable_thinking=false. Рассуждение не исполняется и не показывается.
export function withoutThinking(text: string) {
  if (typeof text !== 'string') return text;
  const end = text.indexOf('</think>');
  if (end < 0) return text;
  const thought = text.slice(0, end);
  if (/<\/?(?:think|tool_call|function|parameter)(?:[=>\s]|$)/i.test(thought.replace(/^\s*<think>/, ''))) return text;
  return text.slice(end + '</think>'.length);
}
type ToolParameters = {
  search_knowledge: Record<string, never>;
  get_assistant_capabilities: Record<string, never>;
  cash_flow: Record<string, never>;
  holding_allocation: Record<string, never>;
  research_site: Record<string, never>;
  get_fund_groups: Record<string, never>;
  update_preferences: import('./preferences').PreferencePatch;
  get_funds: { group?: keyof typeof GROUPS; group_name?: string; sort?: string; query?: string };
  get_fund_details: { query: string };
  get_company_details: { query: string };
  search_payout_terms: { query: string };
  explain_fund_term: { topic: string };
  get_market_summary: { topic: 'size' | 'fees' };
  compare_named_funds: { first_query: string; second_query: string; third_query?: string };
  compare_fund_holdings: ToolParameters['compare_named_funds'];
  calculate_conditional: { amount: number; months: number; rate_percent: number };
  historical_windows: { amount: number; months: number; query: string };
  calculate_historical_period: { amount: number; from_month: string; to_month: string; query: string };
  calculate_sequence: { amount: number; rates_percent: number[] };
  calculate_external_expenses: Partial<
    Record<'entry_base' | 'entry_rate_percent' | 'exit_base' | 'exit_rate_percent', number>
  >;
};
export type ToolCall = { [K in keyof ToolParameters]: { name: K; params: ToolParameters[K] } }[keyof ToolParameters];
export function parseToolCall(text: string): ToolCall {
  if (typeof text !== 'string') throw new Error('Вызов инструмента отсутствует');
  text = withoutThinking(text);
  const outer =
    /^\s*<tool_call>\s*<function=(search_knowledge|get_assistant_capabilities|cash_flow|holding_allocation|research_site|update_preferences|get_funds|get_fund_details|compare_named_funds|compare_fund_holdings|calculate_conditional|historical_windows|calculate_historical_period|calculate_sequence|calculate_external_expenses|get_market_summary|get_fund_groups|get_company_details|search_payout_terms|explain_fund_term)>\s*([\s\S]*?)\s*<\/function>\s*<\/tool_call>\s*$/.exec(
      text,
    );
  if (!outer) throw new Error('Некорректный вызов инструмента');
  const name = outer[1];
  const params: Record<string, unknown> = {};
  let rest = outer[2].trim();
  const parameter = /^<parameter=([a-z_]+)>\s*([^<>]*?)\s*<\/parameter>\s*/;
  while (rest) {
    const match = parameter.exec(rest);
    if (!match || Object.hasOwn(params, match[1])) throw new Error('Некорректные аргументы инструмента');
    const [, key, value] = match;
    if (name === 'update_preferences') {
      params[key] = decodePreference(key, value);
      rest = rest.slice(match[0].length);
      continue;
    }
    if (['compare_named_funds', 'compare_fund_holdings'].includes(name)) {
      if (
        !['first_query', 'second_query', 'third_query'].includes(key) ||
        (!value.trim() && key !== 'third_query') ||
        value.length > 100 ||
        /[\x00-\x1f\x7f]/.test(value)
      )
        throw new Error('Некорректные аргументы инструмента');
      params[key] = value;
      rest = rest.slice(match[0].length);
      continue;
    }
    if (name === 'get_market_summary') {
      if (key !== 'topic' || !['size', 'fees'].includes(value)) throw new Error('Некорректные аргументы инструмента');
      params[key] = value;
      rest = rest.slice(match[0].length);
      continue;
    }
    if (name === 'explain_fund_term') {
      if (key !== 'topic' || !['pif', 'nav', 'unit', 'returns', 'risk', 'fees', 'payouts', 'rating'].includes(value))
        throw new Error('Некорректные аргументы инструмента');
      params[key] = value;
      rest = rest.slice(match[0].length);
      continue;
    }
    if (name === 'calculate_sequence' && key === 'rates_percent') {
      let rates: unknown;
      try {
        rates = JSON.parse(value);
      } catch {
        throw new Error('Некорректные аргументы инструмента');
      }
      if (
        !Array.isArray(rates) ||
        rates.length < 2 ||
        rates.length > 24 ||
        rates.some((rate: unknown) => typeof rate !== 'number' || !Number.isFinite(rate))
      )
        throw new Error('Некорректные аргументы инструмента');
      params[key] = rates;
      rest = rest.slice(match[0].length);
      continue;
    }
    if (['calculate_sequence', 'calculate_historical_period'].includes(name) && key === 'amount') {
      if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value)))
        throw new Error('Некорректные аргументы инструмента');
      params[key] = Number(value);
      rest = rest.slice(match[0].length);
      continue;
    }
    if (name === 'calculate_historical_period' && ['from_month', 'to_month'].includes(key)) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw new Error('Некорректные аргументы инструмента');
      params[key] = value;
      rest = rest.slice(match[0].length);
      continue;
    }
    if (name === 'calculate_external_expenses') {
      if (
        !['entry_base', 'entry_rate_percent', 'exit_base', 'exit_rate_percent'].includes(key) ||
        !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) ||
        !Number.isFinite(Number(value))
      )
        throw new Error('Некорректные аргументы инструмента');
      params[key] = Number(value);
      rest = rest.slice(match[0].length);
      continue;
    }
    if (name === 'calculate_conditional' || (name === 'historical_windows' && key !== 'query')) {
      if (
        !(name === 'historical_windows' ? ['amount', 'months'] : ['amount', 'rate_percent', 'months']).includes(key) ||
        !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) ||
        !Number.isFinite(Number(value))
      )
        throw new Error('Некорректные аргументы инструмента');
      params[key] = Number(value);
      rest = rest.slice(match[0].length);
      continue;
    }
    const validQuery =
      [
        'get_funds',
        'get_fund_details',
        'historical_windows',
        'calculate_historical_period',
        'search_payout_terms',
        'get_company_details',
      ].includes(name) &&
      (key === 'query' || (name === 'get_funds' && key === 'group_name')) &&
      value.length > 0 &&
      value.length <= 100 &&
      !/[\x00-\x1f\x7f]/.test(value);
    const validSort =
      name === 'get_funds' &&
      key === 'sort' &&
      ['name', 'return_1y_desc', 'return_2y_desc', 'return_3y_desc', 'return_4y_desc', 'fee_asc', 'nav_desc'].includes(
        value,
      );
    const validEnum =
      (name === 'update_preferences' || (name === 'get_funds' && key === 'group')) && allowed[key]?.includes(value);
    if (!validQuery && !validSort && !validEnum) throw new Error('Некорректные аргументы инструмента');
    params[key] = value;
    rest = rest.slice(match[0].length);
  }
  if (name === 'get_funds' && params.group && params.group_name) throw new Error('Уточните одну группу.');
  if (name === 'get_fund_details' && !params.query) throw new Error('Нужно уточнить фонд');
  if (name === 'calculate_conditional' && Object.keys(params).sort().join(',') !== 'amount,months,rate_percent')
    throw new Error('Нужно уточнить условия расчёта');
  if (name === 'historical_windows' && Object.keys(params).sort().join(',') !== 'amount,months,query')
    throw new Error('Нужно уточнить условия расчёта');
  if (
    name === 'calculate_historical_period' &&
    Object.keys(params).sort().join(',') !== 'amount,from_month,query,to_month'
  )
    throw new Error('Нужно уточнить период расчёта');
  if (name === 'calculate_sequence' && Object.keys(params).sort().join(',') !== 'amount,rates_percent')
    throw new Error('Нужно уточнить условия расчёта');
  if (
    name === 'calculate_external_expenses' &&
    (!Object.keys(params).length ||
      Object.hasOwn(params, 'entry_base') !== Object.hasOwn(params, 'entry_rate_percent') ||
      Object.hasOwn(params, 'exit_base') !== Object.hasOwn(params, 'exit_rate_percent'))
  )
    throw new Error('Нужно уточнить условия расходов');
  if (name === 'get_market_summary' && Object.keys(params).join(',') !== 'topic')
    throw new Error('Нужно уточнить раздел рынка');
  if (name === 'explain_fund_term' && Object.keys(params).join(',') !== 'topic')
    throw new Error('Нужно уточнить термин');
  if (name === 'search_payout_terms' && Object.keys(params).join(',') !== 'query')
    throw new Error('Нужно уточнить фонд или управляющую компанию');
  if (name === 'get_company_details' && Object.keys(params).join(',') !== 'query')
    throw new Error('Нужно уточнить управляющую компанию');
  if (['compare_named_funds', 'compare_fund_holdings'].includes(name) && (!params.first_query || !params.second_query))
    throw new Error('Нужно уточнить фонды');
  if (name === 'get_fund_groups' && Object.keys(params).length) throw new Error('Некорректные аргументы инструмента');
  if (name === 'update_preferences' && !Object.keys(params).length) throw new Error('Нет предпочтений для сохранения');
  // Выше проверены допустимые ключи, значения и обязательные поля каждого вызова.
  return { name, params } as ToolCall;
}
// Весь план разбирается до исполнения: посторонний текст, неполный или
// неизвестный вызов отклоняет последовательность целиком.
export function parseToolCalls(text: string) {
  if (typeof text !== 'string') throw new Error('Вызов инструмента отсутствует');
  let rest = withoutThinking(text).trim();
  const calls = [];
  while (rest) {
    const match = /^(<tool_call>\s*<function=[a-z_]+>[\s\S]*?<\/function>\s*<\/tool_call>)\s*/.exec(rest);
    if (!match || calls.length >= 5) throw new Error('Некорректная последовательность вызовов');
    calls.push(parseToolCall(match[1]));
    rest = rest.slice(match[0].length);
  }
  if (!calls.length) throw new Error('Вызов инструмента отсутствует');
  return calls;
}
// Имя функции из вызова без проверки принадлежности: нужно для нейтрального статуса неизвестного инструмента.
export function calledName(text: string) {
  if (typeof text !== 'string') return null;
  text = withoutThinking(text);
  return /^\s*<tool_call>\s*<function=([A-Za-z0-9_]+)>/.exec(text)?.[1] || null;
}
export function parseCall(text: string) {
  const call = parseToolCall(text);
  if (call.name !== 'update_preferences') throw new Error('Некорректный вызов инструмента');
  return call.params;
}
