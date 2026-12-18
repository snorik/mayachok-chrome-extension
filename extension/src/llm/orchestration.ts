import { complete } from './assistant.ts';
import { isRecord, isStringArray } from '../validation';
import type { Engine, Tool, Schema, ToolArguments } from './types';
import type { Preferences } from '../dialogue/preferences';
// Эксперимент: план проверяется целиком до исполнения. Панель его пока не использует.
import { requestStructuredCall, parseStructuredCall } from './tool-adapter.ts';
import { preferenceToolFor } from '../dialogue/orchestration.ts';
import { getFundDetailsTool, getFundsTool } from '../dialogue/intent.ts';
import { checkPreferenceEvidence, numericEvidence, hasLossEvidence } from '../dialogue/preferences.ts';
import { checkFundQueryEvidence } from '../domain/fund-query.ts';

const actions = ['conditions', 'risk', 'holdings', 'details', 'funds', 'other'];
export const planTool = {
  type: 'function',
  function: {
    name: 'choose_actions',
    description:
      'Выбери все явно необходимые действия. conditions: пользователь сообщает условия подбора или просит подбор. Сумма и срок в условном арифметическом расчёте сами по себе не означают подбор. Просьба подбора сама по себе не означает funds. risk: пользователь говорит о СВОЕЙ готовности к убытку. holdings: пользователь явно утверждает, что уже владеет фондами, или исправляет ранее сообщённые вложения; запрос цен не доказывает владение. details: сведения о конкретном названном фонде, включая цену, состав, доходность, комиссии и риски фонда. funds: только явное перечисление или поиск фондов, когда пользователь не называет конкретный фонд. other: только при отсутствии остальных действий. Не добавляй неподтверждённые действия.',
    parameters: {
      type: 'object',
      properties: { actions: { type: 'array', items: { type: 'string', enum: actions } } },
      required: ['actions'],
      additionalProperties: false,
    },
  },
};

// В WebLLM используем подмножество схем: отсутствие суммы означает неизвестность.
function safeSchema(schema: Schema | undefined): Schema {
  if (!schema || typeof schema !== 'object') throw new Error('Неизвестная схема');
  const next = { ...schema };
  if (Array.isArray(next.type)) next.type = next.type.find((type) => type !== 'null');
  if (next.type === 'object') {
    next.additionalProperties = false;
    next.required = next.required || [];
    next.properties = Object.fromEntries(
      Object.entries(next.properties || {}).map(([key, value]) => [key, safeSchema(value)]),
    );
  }
  if (next.type === 'array') next.items = safeSchema(next.items);
  return next;
}
export function schemaFor(action: string) {
  const original =
    action === 'details' ? getFundDetailsTool : action === 'funds' ? getFundsTool : preferenceToolFor(action);
  const parameters = safeSchema(original.function.parameters);
  // Категорию нельзя выводить только из срока, суммы или отношения к риску.
  if (action === 'conditions') delete parameters.properties?.group;
  if (action === 'holdings' && parameters.properties?.holdings.items?.properties)
    parameters.properties.holdings.items.properties.amount_unknown = {
      type: 'boolean',
      description: 'true только если пользователь явно исправляет сумму этого фонда на неизвестную',
    };
  const descriptions: Record<string, string> = {
    holdings:
      'Извлеки все названные пользователем уже имеющиеся вложения. Вызови инструмент, если пользователь сообщил хотя бы один имеющийся фонд. Не выдумывай названия или суммы.',
    conditions:
      'Извлеки только явно сообщённые условия подбора: сумму, цель, срок, валюту, доступ к деньгам и способ получения дохода. liquidity=by_date означает доступ к указанной дате, anytime — в любой момент, flexible — возможность отложить выход. Не выдумывай значения.',
    risk: 'Извлеки только явно сообщённое отношение пользователя к убытку. Не угадывай значения.',
  };
  const description = descriptions[action];
  return {
    ...original,
    function: { ...original.function, ...(description ? { name: `extract_${action}`, description } : {}), parameters },
  };
}

export async function chooseActions(engine: Engine, question: string, previous: Preferences = {}, lastQuestion = '') {
  const response = await complete(engine, {
    messages: [
      { role: 'system', content: `${planTool.function.description} Верни только JSON со списком actions.` },
      {
        role: 'user',
        content:
          'Ранее названные фонды: []\nСообщение: Есть 2000 рублей на два месяца, готов к убытку, уже держу LQDT.',
      },
      { role: 'assistant', content: '{"actions":["conditions","risk","holdings"]}' },
      { role: 'user', content: 'Ранее названные фонды: []\nСообщение: Готов к временному снижению на 1%.' },
      { role: 'assistant', content: '{"actions":["risk"]}' },
      { role: 'user', content: 'Ранее названные фонды: []\nСообщение: Нет, деньги понадобятся через шесть месяцев.' },
      { role: 'assistant', content: '{"actions":["conditions"]}' },
      {
        role: 'user',
        content: 'Ранее названные фонды: []\nСообщение: Сколько будет 100 тысяч при условном росте 8% за год?',
      },
      { role: 'assistant', content: '{"actions":["other"]}' },
      {
        role: 'user',
        content: `Предыдущий вопрос помощника (только контекст): ${lastQuestion}\nРанее названные фонды: ${JSON.stringify((previous.holdings || []).map((h) => h.query))}\nСообщение: ${question}`,
      },
    ],
    response_format: { type: 'json_object', schema: JSON.stringify(planTool.function.parameters) },
    temperature: 0,
    max_tokens: 128,
  });
  const choice = response?.choices?.[0];
  if (choice?.finish_reason !== 'stop') throw new Error('Уточните, что вы хотите узнать.');
  let value: unknown;
  try {
    value = JSON.parse(choice.message.content ?? '');
  } catch {
    throw new Error('Уточните, что вы хотите узнать.');
  }
  if (!isRecord(value) || !isStringArray(value.actions) || Object.keys(value).join(',') !== 'actions')
    throw new Error('Уточните, что вы хотите узнать.');
  return { kind: 'call' as const, params: { actions: value.actions } };
}

async function extractPartial(engine: Engine, tool: Tool, question: string) {
  const response = await complete(engine, {
    messages: [
      {
        role: 'system',
        content: `${tool.function.description} Извлеки только явно сообщённые данные. Если значение неизвестно, пропусти его. Не угадывай.`,
      },
      { role: 'user', content: question },
    ],
    response_format: { type: 'json_object', schema: JSON.stringify(tool.function.parameters) },
    temperature: 0,
    max_tokens: 256,
  });
  const choice = response?.choices?.[0];
  if (choice?.finish_reason !== 'stop') throw new Error('Уточните сведения: ответ не завершён.');
  let args: unknown;
  try {
    args = JSON.parse(choice.message.content ?? '');
  } catch {
    throw new Error('Уточните сведения: ответ не удалось разобрать.');
  }
  return parseStructuredCall(JSON.stringify({ decision: 'call', name: tool.function.name, arguments: args }), tool);
}

export async function planVerifiedCalls({
  engine,
  question,
  previous = {},
  lastQuestion = '',
  request = requestStructuredCall,
}: {
  engine: Engine;
  question: string;
  previous?: Preferences;
  lastQuestion?: string;
  request?: typeof requestStructuredCall;
}) {
  if (typeof question !== 'string' || !question.trim()) throw new Error('Уточните запрос.');
  const choice =
    request === requestStructuredCall
      ? await chooseActions(engine, question, previous, lastQuestion)
      : await request(engine, planTool, question);
  if (choice.kind !== 'call') throw new Error('Уточните, что вы хотите узнать.');
  let selected = choice.params.actions;
  if (
    !isStringArray(selected) ||
    !selected.length ||
    selected.some((action) => !actions.includes(action)) ||
    new Set(selected).size !== selected.length ||
    (selected.includes('other') && selected.length > 1)
  )
    throw new Error('Уточните, что вы хотите узнать.');
  // «Куда добавить?» обсуждает условия и имеющийся портфель. Это не просьба
  // вывести каталог, если отдельный поиск пользователь не попросил.
  if (
    selected.includes('holdings') &&
    selected.includes('funds') &&
    /куда\s+(?:можно\s+|мне\s+)?добав/iu.test(question) &&
    !/найди|найти|покажи|показать|перечисли|список/iu.test(question)
  )
    selected = selected.filter((action) => action !== 'funds');
  const calls: { action: string; name: string; params: ToolArguments }[] = [];
  const clarifications = [];
  let preferences = previous;
  for (const action of selected) {
    if (action === 'other') {
      calls.push({ action, name: 'other', params: {} });
      continue;
    }
    const tool = schemaFor(action);
    const input = lastQuestion
      ? 'Предыдущий вопрос помощника, не источник значений: ' + lastQuestion + '\nОтвет пользователя: ' + question
      : question;
    let result = await request(engine, tool, input);
    if (
      result.kind === 'clarify' &&
      request === requestStructuredCall &&
      ['conditions', 'risk', 'holdings'].includes(action)
    )
      result = await extractPartial(engine, tool, question);
    if (result.kind !== 'call' || result.name !== tool.function.name)
      throw new Error('Уточните сведения: действие не удалось проверить.');
    if (action === 'conditions' || action === 'risk') {
      // Модель иногда пропускает явно заданный срок. Восстанавливаем только
      // единственный подтверждённый срок вложения с предлогом «на».
      if (
        action === 'conditions' &&
        result.params.horizon_months == null &&
        /(?:^|\s)на\s+(?:(?:\d+(?:[.,]\d+)?(?:\s*[-–—]\s*\d+(?:[.,]\d+)?)?|один|одна|два|две|три|четыре|пять|шесть|десять|двенадцать)\s*)?(?:год(?:а)?|лет|месяц[аев]*|мес\.?)/iu.test(
          question,
        )
      ) {
        const periods = [...numericEvidence(question, 'months')];
        if (periods.length === 1) result.params.horizon_months = periods[0];
      }
      // Необоснованные необязательные поля не должны отменять достоверные
      // значения; вызывающая сторона обязана показать необходимость уточнения.
      const verified: Preferences = {};
      const ordered = Object.keys(result.params).sort((a, b) =>
        a === 'horizon_months' || a === 'risk' ? -1 : b === 'horizon_months' || b === 'risk' ? 1 : a.localeCompare(b),
      );
      const groups = ordered
        .filter((key) => key !== 'risk_loss_currency')
        .map((key) =>
          key === 'risk_loss_amount' && Object.hasOwn(result.params, 'risk_loss_currency')
            ? [key, 'risk_loss_currency']
            : [key],
        );
      if (Object.hasOwn(result.params, 'risk_loss_currency') && !Object.hasOwn(result.params, 'risk_loss_amount'))
        groups.push(['risk_loss_currency']);
      for (const keys of groups) {
        const patch = Object.fromEntries(keys.map((key) => [key, result.params[key]]));
        try {
          preferences = checkPreferenceEvidence(patch, question, preferences);
          Object.assign(verified, patch);
        } catch {
          clarifications.push(...keys);
        }
      }
      // Единственная сумма и явная цель сохранения подтверждаются текстом,
      // даже если модель пропустила их в извлечении.
      if (action === 'conditions' && /хочу\s+сохран|подбер|куда\s+(?:влож|добав)/iu.test(question)) {
        const amounts = [...numericEvidence(question, 'money')];
        const lossAmounts = new Set(
          question
            .split(/\s+и\s+|[;.!?]|,(?!\d)/iu)
            .filter(hasLossEvidence)
            .flatMap((segment) => [...numericEvidence(segment, 'money')]),
        );
        const candidates = {
          ...(amounts.length === 1 && !lossAmounts.has(amounts[0]) && verified.amount == null
            ? { amount: amounts[0] }
            : {}),
          ...(/хочу\s+сохран/iu.test(question) && verified.goal == null ? { goal: 'preserve' } : {}),
        };
        for (const [key, value] of Object.entries(candidates)) {
          try {
            preferences = checkPreferenceEvidence({ [key]: value }, question, preferences);
            Object.assign(verified, { [key]: value });
          } catch {
            /* Не угадываем спорные условия. */
          }
        }
      }
      if (!Object.keys(verified).length) throw new Error('Уточните условия: ни одно значение не удалось подтвердить.');
      result.params = verified;
    } else if (action === 'holdings') {
      if (Array.isArray(result.params.holdings))
        result.params.holdings = result.params.holdings.map((holding) => {
          const { amount_unknown, ...rest } = holding;
          if (amount_unknown === true) {
            const segments = question.split(/\s+и\s+|[;.!?]|,(?!\d)/iu);
            const evidenced = segments.some(
              (segment) =>
                segment.toLocaleLowerCase('ru').includes(String(rest.query || '').toLocaleLowerCase('ru')) &&
                /неизвест|не\s+помню|не\s+знаю|не\s+указан/iu.test(segment),
            );
            if (!evidenced || rest.amount != null) throw new Error('Уточните, сумма какого фонда неизвестна.');
            rest.amount = null;
          }
          const base: typeof rest = { ...rest };
          delete base.amount;
          delete base.currency;
          checkPreferenceEvidence({ holdings: [base] }, question, preferences);
          for (const key of ['amount', 'currency'] as const)
            if (Object.hasOwn(rest, key)) {
              try {
                checkPreferenceEvidence(
                  {
                    holdings: [
                      {
                        ...base,
                        ...Object.fromEntries(
                          Object.entries(rest).filter(
                            ([k]) => ['amount', 'currency'].includes(k) && (k === key || Object.hasOwn(base, k)),
                          ),
                        ),
                      },
                    ],
                  },
                  question,
                  preferences,
                );
                Object.assign(base, { [key]: rest[key] });
              } catch {
                clarifications.push(`holdings.${key}`);
              }
            }
          return base;
        });
      preferences = checkPreferenceEvidence(result.params, question, preferences);
    } else if (action === 'details') {
      if (
        typeof result.params.query !== 'string' ||
        !question
          .normalize('NFKC')
          .toLocaleLowerCase('ru')
          .includes(result.params.query.normalize('NFKC').toLocaleLowerCase('ru'))
      )
        throw new Error('Уточните название фонда.');
    } else checkFundQueryEvidence(result.params, question);
    calls.push({ action, name: result.name, params: result.params });
  }
  // Несколько явно написанных латинских тикеров не должны молча
  // превращаться моделью в запрос только первого фонда.
  const tickers = [
    ...new Set(
      (question.match(/(?<![A-Za-z0-9])[A-Z]{2,6}(?![A-Za-z0-9])/g) || []).filter(
        (ticker) => !['RUB', 'USD', 'EUR', 'CNY', 'ISIN'].includes(ticker),
      ),
    ),
  ];
  if (tickers.length > 1) {
    const accepted = calls
      .flatMap((call) => [call.params.query, ...(call.params.holdings || []).map((h) => h.query)])
      .filter((value) => typeof value === 'string')
      .map((value) => value.toUpperCase());
    if (tickers.some((ticker) => !accepted.includes(ticker)))
      throw new Error('Уточните запрос: не удалось проверить все названные фонды.');
  }
  return { calls, preferences, clarifications };
}
