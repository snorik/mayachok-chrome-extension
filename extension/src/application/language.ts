import { subjects } from '../dialogue/subject';
import { numericEvidence, checkPreferenceEvidence } from '../dialogue/preferences';
import { lessonTopics } from '../tools/education-tool';
import { actionArguments, actionNames } from '../dialogue/contract';

import { tools } from '../tools/registry';

import type { QuestionContext } from './context';
import type { Schema } from '../llm/types';
import { conversationContext, type Observation } from './conversation-context';
import { memory, task } from '../dialogue/semantic';
import { isRecord } from '../validation';
import { describeTool } from '../panel/answer-status';

export async function generate(
  c: Pick<QuestionContext, 'generator' | 'requireSite'>,
  name: string,
  parameters: Schema,
  instruction: string,
  data: unknown,
) {
  await c.requireSite();
  const tool = { function: { name, parameters } };
  const response = await c.generator(
    [
      { role: 'system', content: instruction },
      { role: 'user', content: typeof data === 'string' ? data : JSON.stringify(data) },
    ],
    { tools: [tool], max_new_tokens: 384, do_sample: false, tokenizer_encode_kwargs: { enable_thinking: false } },
  );
  await c.requireSite();
  try {
    return JSON.parse(response[0]?.generated_text?.[0]?.content ?? '') as unknown;
  } catch {
    return null;
  }
}

// Одинаковые схемы переиспользуются WebLLM. Не добавляем в enum текст сообщения.
export function choiceSchema(key: string, values: string[]): Schema {
  return {
    type: 'object',
    properties: { [key]: { type: 'string', enum: values } },
    required: [key],
    additionalProperties: false,
  };
}

const words = new Intl.Segmenter('ru', { granularity: 'word' });
const catalog = tools.map((t) => t.function.name + ' ' + (t.function.description ?? '').slice(0, 95)).join('\n');

// Разделяем смысл продолжения и его параметры. Названия фондов и длинная
// история не должны подменять вопрос при выборе типа действия.
async function followup(c: QuestionContext, context: ReturnType<typeof memory>) {
  const task = await generate(
    c,
    'interpret_turn',
    choiceSchema('scope', ['compare', 'details', 'reason', 'other']),
    'Перед пользователем список фондов. Задача — классифицировать запрос. compare: сравнение нескольких или поиск минимума/максимума, например «у кого меньше расходов», «где выше», «у кого из них». details: один конкретный фонд, его состав или показатель, включая «у него», «а второй?». reason: «почему?», объяснение предыдущего вывода. other: другие задачи, определение термина, новая тема, несколько действий, запрет, имена или тикеры.',
    c.question,
  );
  if (!isRecord(task)) return;
  if (task.scope === 'reason' && context.comparison && c.dialogue?.frame?.operation === 'compare')
    return { intent: 'tools', reply: 'clarify_result', reference: 'comparison', metric: 'inherit' };
  if (task.scope !== 'compare' && task.scope !== 'details') return;
  const compare = task.scope === 'compare';
  const params = await generate(
    c,
    'interpret_turn',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        reference: {
          type: 'string',
          enum: compare
            ? ['list', 'specific', 'deny']
            : ['focus', 'first', 'second', 'third', 'last', 'specific', 'deny'],
        },
        metric: { type: 'string', enum: [...subjects, 'inherit', 'general'] },
        ...(compare ? { direction: { type: 'string', enum: ['min', 'max', 'none'] } } : {}),
      },
      required: compare ? ['reference', 'metric', 'direction'] : ['reference', 'metric'],
    },
    (compare
      ? 'list — сравнение показанных по умолчанию. specific — явно названы фонды, номера или новая группа. Меньше или ниже min, больше или выше max, иначе none.'
      : 'focus — «у него», «этот фонд». first — первый, second — второй, third — третий, last — последний. specific — новая группа, имя, тикер или открытая карточка.') +
      ' Запрет — deny. Расходы costs, доходность returns, состав holdings. Если просят тот же показатель или указан только номер, metric=inherit. Общий обзор general.',
    c.question,
  );
  if (!isRecord(params)) return;
  if (params.reference === 'deny') return { intent: 'clarify', reply: 'message' };
  const metric = params.metric === 'general' ? {} : { metric: params.metric };
  if (compare && params.reference === 'list')
    return {
      intent: 'tools',
      reply: 'compare',
      reference: 'list',
      ...metric,
      ...(params.direction === 'none' ? {} : { direction: params.direction }),
    };
  const positions = new Map([
    ['first', 1],
    ['second', 2],
    ['third', 3],
    ['last', -1],
  ]);
  const position = typeof params.reference === 'string' ? positions.get(params.reference) : undefined;
  if (!compare && (position || params.reference === 'focus'))
    return {
      intent: 'tools',
      reply: 'details',
      reference: position ? 'list' : 'focus',
      ...(position ? { position } : {}),
      ...(params.metric === 'general' && c.dialogue?.frame?.operation === 'details' ? { metric: 'inherit' } : metric),
    };
  return;
}

export async function interpret(
  c: QuestionContext,
  observations: Observation[] = [],
): Promise<{ raw: unknown; remaining?: string; attempted?: string }> {
  c.setWork(describeTool('route'));
  const context = memory(c);
  const snapshot = conversationContext(c, observations);
  const collecting =
    context.work?.active === 'selection' &&
    !context.work.paused &&
    observations.some((o) => o.status === 'incomplete' && o.action.startsWith('selection.'));
  if (!collecting) snapshot.missing = [];
  const allowed = actionNames.filter((name) => {
    if (observations.some((o) => o.status === 'rejected' && o.action === name)) return false;
    if (name === 'invest' && observations.some((o) => o.action === 'selection.message' && o.status !== 'rejected'))
      return false;
    if (name.startsWith('selection.ask_')) {
      if (!collecting) return false;
      const field = name.slice('selection.ask_'.length);
      return context.missing.some((f) => f === field) && context.work?.deferredField !== field && !context.proposal;
    }
    if (name === 'confirm.accept' || name === 'confirm.decline') return !!c.confirmed;
    if (name === 'selection.accept' || name === 'selection.decline') return !!context.proposal;
    if (name === 'calculation.message') return !!c.conditional;
    if (name === 'period.message') return !!c.pendingBefore;
    if (name === 'savings.forget_savings') return !!context.work?.savings && !observations.length;
    return true;
  });
  let remaining: string | undefined;
  let attempted: string | undefined;
  const raw = await validateDecision(c, await decide());
  return { raw, remaining, attempted };
  async function decide() {
    if (context.list && context.list.length > 1 && !observations.length) {
      const resolved = await followup(c, context);
      if (resolved) return resolved;
    }
    const schemaChoice = choiceSchema('action', allowed);
    schemaChoice.properties!.remaining = { type: 'string' };
    const decision = await generate(
      c,
      'interpret_turn',
      schemaChoice,
      task +
        '\nТолько для составной просьбы скопируй в remaining дословно ещё не выполненную часть message. Для одного действия пропусти remaining. Если последнее наблюдение содержит remaining, выполни эту часть с учётом исходного запроса.' +
        '\nДействия: ' +
        allowed.join(', ') +
        '\nИнструменты:\n' +
        catalog,
      snapshot,
    );
    if (!isRecord(decision) || typeof decision.action !== 'string') return null;
    if (!allowed.includes(decision.action)) return null;
    attempted = decision.action;
    if (typeof decision.remaining === 'string') {
      const part = decision.remaining.trim();
      const current = observations.findLast((o) => o.remaining)?.remaining ?? c.question;
      // Полная реплика без конечной пунктуации не является второй задачей.
      if (
        part &&
        current.includes(part) &&
        Array.from(words.segment(current.replace(part, ''))).some((segment) => segment.isWordLike)
      )
        remaining = part;
    }
    const parsed = actionArguments(decision.action);
    if (!parsed) return null;
    const { intent, reply, schema } = parsed;
    const action = intent + '.' + reply;
    if (intent === 'selection' && reply === 'message') {
      if (!context.preferences.amount) delete schema.properties.operation;
      if (!numericEvidence(c.question, 'percent').size) delete schema.properties.risk_loss_percent;
      if (!numericEvidence(c.question, 'money').size) {
        delete schema.properties.risk_loss_amount;
        delete schema.properties.amount;
      }
      if (!numericEvidence(c.question, 'months').size) delete schema.properties.horizon_months;
    }
    if (
      (intent === 'tools' &&
        [
          'list',
          'compare',
          'details',
          'holdings',
          'overlap',
          'plan',
          'combined',
          'replace',
          'alternative',
          'show_examples',
        ].includes(reply)) ||
      intent === 'invoke' ||
      intent === 'calculation'
    ) {
      const verdict = await generate(
        c,
        'interpret_turn',
        choiceSchema('verdict', ['allow', 'deny']),
        'Проверь запрет. deny только если пользователь запрещает или отменяет это действие. Если просьба или вопрос без запрета — allow, даже при нехватке данных.',
        { action: decision.action, message: c.question },
      );
      if (!isRecord(verdict) || verdict.verdict !== 'allow') return { intent: 'clarify', reply: 'message' };
    }
    if (action === 'lesson.explain') {
      const term = await generate(
        c,
        'interpret_turn',
        {
          type: 'object',
          properties: {
            topic: { type: 'string', enum: [...lessonTopics, 'assistant', 'unknown'] },
            format: { type: 'string', enum: ['text', 'simple', 'example'] },
          },
          required: ['topic', 'format'],
          additionalProperties: false,
        },
        'Определи один термин, названный пользователем. nav СЧА или стоимость чистых активов, fees расходы, unit пай, pif ПИФ или паевой фонд, money_market денежный рынок, rating рейтинг, risk риск, returns доходность, payouts выплаты. assistant — вопрос о тебе, твоих возможностях или назначении. unknown если нет однозначного термина. format=simple если просят простыми словами, example для примера, иначе text.',
        c.question,
      );
      if (isRecord(term) && term.topic === 'assistant') return { intent: 'intro', reply: 'capabilities' };
      return isRecord(term) && term.topic !== 'unknown'
        ? { intent, reply, topic: term.topic, ...(term.format ? { format: term.format } : {}) }
        : null;
    }
    if (!Object.keys(schema.properties).length) return { intent, reply };
    const instructions: Record<string, string> = {
      savings:
        'reply=savings для накоплений, resume_savings для возврата, forget_savings удалить. amount старт, target цель, monthly взнос, horizon_months срок. Отдельная сумма для быстрого доступа reserve и дословная цитата reserve_quote даже если сумма неизвестна.',
      selection:
        'count размер списка. value число, scale множитель. amount сумма целиком, currency явная валюта, horizon_months срок. Только явно заданная цель goal (growth рост, preserve сохранение, income выплаты) с дословной goal_quote. Желание вложить деньги само по себе цель не задаёт. Осторожность risk=low, умеренный moderate, высокий high, полный запрет потерь no. Не путай количество и процент. liquidity anytime в любой момент, by_date к дате, flexible могу ждать. operation=half половина.',
      lesson:
        'reply=explain для определения, simplify для упрощения предыдущего (topic=previous), example для примера. topic=money_market денежный рынок, pif ПИФ, unit пай, nav СЧА, fees комиссии.',
      tools:
        'reply=list показать примеры категории из темы последнего объяснения (group обязателен, денежный рынок money_rub), compare сравнить, details изучить один фонд, overlap пересечение. Для ссылок на показанные объекты без group укажи reference=list даже если список пуст, position и second_position номера с единицы, -1 последний. comparison последняя пара, focus выбранный, page текущая карточка, named названия дословно из message. При продолжении сравнения clarify_result. metric costs расходы, holdings состав, risk риск, returns доходность, payout выплаты, prices цены, rating рейтинг, flows потоки, inherit как раньше. direction min меньше, max больше. count только явно заданное число фондов. plan сложный поиск, replace замена, alternative аналог, combined с расчётом, study изучить, anonymous вложения без названий, supplement дополнить, early_exit досрочный выход, help помощь, risk_question про риск.',
      settings: 'reply=settings, detail brief/full, experience beginner/experienced.',
      confirm: 'accept согласие, decline отказ.',
    };
    if (intent === 'tools' && context.list && ['compare', 'details', 'holdings', 'overlap'].includes(reply)) {
      if (reply === 'details' || reply === 'holdings') {
        schema.required = ['reference', 'metric'].filter((k) => Object.hasOwn(schema.properties, k));
      }
      instructions.tools =
        'Укажи reference=list для показанных объектов, их номера position и second_position начиная с единицы. Для названий reference=named. Вопрос о составе metric=holdings, комиссиях costs, доходности returns. Для нового фонда укажи reference=new и first_query из message. Для новой группы укажи group. Не подставляй названия из контекста. «Из них» без номеров означает reference=list, без position, count и названий. Минимум direction=min, максимум direction=max. Для сравнения без направления пропусти direction.';
    }
    if (action === 'tools.list') {
      schema.required = ['group', 'count', 'order'];
      instructions.tools =
        'Укажи группу group из сообщения или из темы объяснения. Денежный рынок money_rub, в юанях money_cny. Для основных или крупнейших фондов order=size (по СЧА), для примеров без критерия order=name. count — число фондов цифрой, включая числа прописью (два = 2). Если количество не указано, count=0.';
    }
    // WebLLM компилирует комбинации необязательных полей. Большие схемы
    // разбиваем на части, сохраняя уже выбранное действие.
    const raw: Record<string, unknown> = { intent, reply };
    const keys = Object.keys(schema.properties);
    for (let i = 0; i < keys.length; i += 7) {
      const part = keys.slice(i, i + 7);
      const properties = Object.fromEntries(part.map((k) => [k, schema.properties[k]]));
      const args = await generate(
        c,
        'interpret_turn',
        { ...schema, properties, required: schema.required.filter((k) => part.includes(k)) },
        'Заполни только явно сообщённые в message аргументы. Для неизвестных значений пропускай поле. Можно вернуть {}. ' +
          instructions[intent],
        {
          ...snapshot,
          action: decision.action,
        },
      );
      if (!isRecord(args) || Object.keys(args).some((key) => !Object.hasOwn(properties, key))) return null;
      Object.assign(raw, args);
    }
    if (intent === 'savings' && (raw.reserve_quote !== undefined || raw.reserve !== undefined)) {
      // Цитата могла быть дополнена словами модели. В таком случае сохраняем
      // только исходную часть сообщения и запрашиваем подтверждение.
      const quote = typeof raw.reserve_quote === 'string' ? raw.reserve_quote.toLowerCase().trim() : '';
      const source = quote && c.question.toLowerCase().includes(quote) ? quote : undefined;
      const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
      if (!source && quote) {
        const quoted = words(quote);
        const fragment = c.question
          .split(/[,;.!?]/u)
          .map((part) => part.trim())
          .find((part) => {
            const tokens = words(part);
            let i = 0;
            for (const token of quoted) if (token === tokens[i]) i++;
            return tokens.length >= 3 && tokens.length === i;
          });
        if (fragment) {
          raw.reserve_quote = fragment;
          delete raw.reserve;
          return raw;
        }
      }
      delete raw.reserve_quote;
      if (source) raw.reserve_quote = source;
      if (
        !source ||
        typeof raw.reserve !== 'number' ||
        raw.reserve <= 0 ||
        !numericEvidence(source, 'money').has(raw.reserve) ||
        raw.reserve === raw.amount ||
        raw.reserve === raw.monthly ||
        raw.reserve === raw.target
      )
        delete raw.reserve;
    }
    if (action === 'tools.list' && raw.count === 0) delete raw.count;
    if (typeof raw.count === 'number' && !numericEvidence(c.question).has(raw.count)) delete raw.count;
    if (
      intent === 'tools' &&
      context.list &&
      ['compare', 'details', 'holdings', 'overlap'].includes(reply) &&
      !raw.first_query &&
      !raw.group &&
      !raw.reference
    )
      return null;
    for (const key of ['first_query', 'second_query', 'third_query'])
      if (typeof raw[key] === 'string' && !c.question.toLowerCase().includes(raw[key].toLowerCase())) return null;
    if (intent === 'selection' && raw.goal) {
      if (typeof raw.goal_quote !== 'string' || !c.question.toLowerCase().includes(raw.goal_quote.toLowerCase())) {
        delete raw.goal;
        delete raw.goal_quote;
      }
    }
    if (intent === 'selection' && raw.goal) {
      const checked = await generate(
        c,
        'interpret_turn',
        choiceSchema('goal', ['unknown', 'preserve', 'growth', 'income']),
        'Проверь, названа ли цель. Просто намерение вложить деньги, бюджет или срок — unknown. Рост капитала growth, сохранение preserve, регулярные выплаты income.',
        c.question,
      );
      if (!isRecord(checked) || checked.goal !== raw.goal) {
        delete raw.goal;
        delete raw.goal_quote;
      }
    }
    return raw;
  }
}

export async function validateDecision(c: QuestionContext, raw: unknown) {
  const context = memory(c);
  if (
    isRecord(raw) &&
    raw.intent === 'selection' &&
    typeof raw.liquidity === 'string' &&
    !(
      raw.liquidity === 'by_date' &&
      context.awaiting === 'liquidity' &&
      numericEvidence(c.question, 'months').size === 1
    )
  ) {
    try {
      checkPreferenceEvidence({ liquidity: raw.liquidity }, c.question, c.preferences);
    } catch {
      const proof = await generate(
        c,
        'interpret_turn',
        { type: 'object', properties: { quote: { type: 'string' } }, required: ['quote'], additionalProperties: false },
        'Скопируй только дословную цитату о том, когда нужно иметь доступ к деньгам. Если такого условия нет или оно отличается от указанного, верни пустую строку.',
        { message: c.question, liquidity: raw.liquidity },
      );
      if (
        !isRecord(proof) ||
        typeof proof.quote !== 'string' ||
        !proof.quote.trim() ||
        !c.question.includes(proof.quote)
      )
        delete raw.liquidity;
    }
  }
  if (isRecord(raw) && raw.intent === 'selection' && raw.risk === 'no') {
    const check = await generate(
      c,
      'interpret_turn',
      choiceSchema('risk', ['unknown', 'low', 'no']),
      'Описано ли отношение к потере денег? no — явно отвергается даже минимальный убыток. low — осторожность или нежелание большого риска. unknown — вопрос, другая тема или нет данных.',
      { message: c.question },
    );
    if (!isRecord(check) || !['low', 'no'].includes(String(check.risk))) delete raw.risk;
    else if (check.risk === 'low') raw.risk = 'low';
  }
  if (
    isRecord(raw) &&
    raw.intent === 'tools' &&
    raw.reply === 'compare' &&
    !context.list &&
    context.topic === 'selection' &&
    raw.group != null &&
    !raw.first_query &&
    !raw.reference &&
    !raw.group_quote
  ) {
    const checked = await generate(
      c,
      'interpret_turn',
      {
        type: 'object',
        properties: { source: { type: 'string', enum: ['previous', 'group', 'unknown'] }, quote: { type: 'string' } },
        required: ['source', 'quote'],
        additionalProperties: false,
      },
      'Какие объекты явно указаны? previous для ссылки на прошлые, group только для названной группы, unknown иначе. В quote скопируй дословное название группы или пустую строку.',
      c.question,
    );
    if (
      isRecord(checked) &&
      checked.source === 'group' &&
      typeof checked.quote === 'string' &&
      checked.quote.trim() &&
      c.question.includes(checked.quote)
    )
      raw.group_quote = checked.quote;
    else return { intent: 'tools', reply: 'compare', reference: 'list' };
  }
  if (
    !isRecord(raw) ||
    raw.intent !== 'tools' ||
    raw.reference !== 'list' ||
    (raw.reply !== 'compare' && raw.reply !== 'overlap') ||
    context.list?.length !== 3 ||
    raw.first_query != null ||
    raw.position == null ||
    raw.second_position == null ||
    raw.position === raw.second_position
  )
    return raw;

  // В одной реплике могут упоминаться и участники сравнения, и фонды для других действий.
  const pair = await generate(
    c,
    'interpret_turn',
    pairSchema,
    'В списке три фонда. Выпиши дословно фрагмент запроса с двумя участниками сравнения (quote), затем их номера в порядке сравнения (first и second, от 1 до 3). Пропусти объекты других действий. Если пара неясна, верни пустую цитату и нули.',
    c.question,
  );
  if (
    !isRecord(pair) ||
    typeof pair.quote !== 'string' ||
    !pair.quote.trim() ||
    !c.question.includes(pair.quote) ||
    typeof pair.first !== 'number' ||
    typeof pair.second !== 'number' ||
    ![1, 2, 3].includes(pair.first) ||
    ![1, 2, 3].includes(pair.second) ||
    pair.first === pair.second
  )
    return null;
  return { ...raw, position: pair.first, second_position: pair.second };
}
const pairSchema: Schema = {
  type: 'object',
  properties: { quote: { type: 'string' }, first: { type: 'integer' }, second: { type: 'integer' } },
  required: ['quote', 'first', 'second'],
  additionalProperties: false,
};
