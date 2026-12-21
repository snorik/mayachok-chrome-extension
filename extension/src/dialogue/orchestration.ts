import { isStringArray } from '../validation';
import type { ToolGenerator } from '../application/context';
import type { Preferences } from './preferences';
import { preferenceProperties, checkPreferenceEvidence } from './preferences.ts';
import { withoutThinking, parseToolCall, getFundsTool, getFundDetailsTool } from './intent.ts';

// На первом этапе модель выбирает все необходимые действия и группы условий.
export const actionNames = ['details', 'funds', 'conditions', 'risk', 'holdings', 'other'];
export const actionTool = {
  type: 'function',
  function: {
    name: 'choose_actions',
    description:
      'Выбери все действия сообщения: details — подробности фонда, funds — поиск каталога, conditions — цель, сумма, срок, валюта или доступ, risk — отношение к потере, holdings — имеющиеся вложения, other — другой вопрос. Подбор сам по себе не означает поиск каталога.',
    parameters: {
      type: 'object',
      properties: { actions: { type: 'array', items: { type: 'string', enum: actionNames } } },
      required: ['actions'],
      additionalProperties: false,
    },
  },
};

export function parseActions(text: unknown): string[] {
  if (typeof text !== 'string') throw new Error('Не удалось определить действия. Уточните запрос.');
  const match =
    /^\s*<tool_call>\s*<function=choose_actions>\s*<parameter=actions>\s*([^<>]+?)\s*<\/parameter>\s*<\/function>\s*<\/tool_call>\s*$/.exec(
      withoutThinking(text),
    );
  let actions: unknown;
  try {
    actions = JSON.parse(match?.[1] ?? '');
  } catch {
    throw new Error('Не удалось определить действия. Уточните запрос.');
  }
  if (
    !isStringArray(actions) ||
    !actions.length ||
    actions.length > actionNames.length ||
    new Set(actions).size !== actions.length ||
    actions.some((a) => !actionNames.includes(a))
  )
    throw new Error('Не удалось определить действия. Уточните запрос.');
  return actions;
}

const preferenceGroups: Record<string, string[]> = {
  conditions: ['goal', 'horizon', 'horizon_months', 'amount', 'currency', 'liquidity', 'income_mode', 'group'],
  risk: ['risk', 'risk_preference', 'risk_loss_percent', 'risk_loss_amount', 'risk_loss_currency', 'hard_loss_limit'],
  holdings: ['holdings'],
};

export function preferenceToolFor(action: string) {
  const fields = preferenceGroups[action];
  if (!fields) throw new Error('Неизвестная группа условий.');
  return {
    type: 'function',
    function: {
      name: 'update_preferences',
      description: 'Сохрани только явно сообщённые условия или исправления; не угадывай отсутствующие значения.',
      parameters: {
        type: 'object',
        properties: Object.fromEntries(fields.map((key) => [key, preferenceProperties[key]])),
        additionalProperties: false,
      },
    },
  };
}

// Проверка выбранной схемы дополняет общую проверку значений и их подтверждения.
export function applyPreferenceCall(action: string, text: string, question: string, previous: Preferences) {
  const fields = preferenceGroups[action];
  if (!fields) throw new Error('Неизвестная группа условий.');
  const call = parseToolCall(text);
  if (call.name !== 'update_preferences' || Object.keys(call.params).some((key) => !fields.includes(key)))
    throw new Error('Уточните условия: ответ не соответствует выбранному действию.');
  return checkPreferenceEvidence(call.params, question, previous);
}

const options = (tools: { function: { name: string } }[]) => ({
  tools,
  max_new_tokens: 512,
  do_sample: false,
  tokenizer_encode_kwargs: { enable_thinking: false },
});
const responseText = (response: { generated_text: { content: string }[] }[]) =>
  response?.[0]?.generated_text?.at(-1)?.content ?? '';

// На каждом шаге модель видит только небольшую схему; отклонённое действие не выполняется.
export async function planCalls({
  generate,
  question,
  context,
}: {
  generate: ToolGenerator;
  question: string;
  context: unknown;
}) {
  const prompt = [
    {
      role: 'system',
      content:
        'Выбери все действия для последнего сообщения через choose_actions. Имеющиеся вложения относятся к holdings. Не придумывай намерения. Если действий несколько, укажи каждое.',
    },
    { role: 'user', content: 'Хочу подобрать фонд: 2000 рублей на два месяца, готов к убытку.' },
    {
      role: 'assistant',
      content:
        '<tool_call><function=choose_actions><parameter=actions>["conditions","risk"]</parameter></function></tool_call>',
    },
    { role: 'user', content: `Контекст: ${JSON.stringify(context)}\nПоследнее сообщение: ${question}` },
  ];
  const actions = parseActions(responseText(await generate(prompt, options([actionTool]))));
  const calls = [];
  for (const action of actions) {
    if (action === 'other') {
      calls.push({ name: 'other', params: {} });
      continue;
    }
    const schema =
      action === 'details' ? getFundDetailsTool : action === 'funds' ? getFundsTool : preferenceToolFor(action);
    const instruction =
      action === 'conditions' || action === 'risk' || action === 'holdings'
        ? 'Извлеки только явно сообщённые условия или исправления через update_preferences. Не угадывай отсутствующие сведения. risk=accept означает готовность к убытку, no — отказ от убытка, unknown — сомнение. Суммы имеющихся фондов относятся к holdings, а не к новой сумме.'
        : 'Вызови инструмент только с явно названными фондом и критериями. Не угадывай отсутствующие значения.';
    const result = await generate(
      [
        { role: 'system', content: instruction },
        { role: 'user', content: `Контекст: ${JSON.stringify(context)}\nПоследнее сообщение: ${question}` },
      ],
      options([schema]),
    );
    const text = responseText(result);
    const call = parseToolCall(text);
    if (call.name !== schema.function.name) throw new Error('Уточните запрос: действие не удалось проверить.');
    if (preferenceGroups[action] && Object.keys(call.params).some((key) => !preferenceGroups[action].includes(key)))
      throw new Error('Уточните условия: ответ не соответствует выбранному действию.');
    calls.push({ ...call, action });
  }
  return calls;
}
