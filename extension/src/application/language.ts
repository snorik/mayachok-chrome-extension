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

const catalog = tools.map((t) => t.function.name + ' ' + (t.function.description ?? '').slice(0, 95)).join('\n');

export async function interpret(c: QuestionContext, observations: Observation[] = []) {
  c.setWork(describeTool('route'));
  const context = memory(c);
  const snapshot = conversationContext(c, observations);
  const allowed = actionNames.filter((name) => {
    if (name === 'invest' && observations.some((o) => o.action === 'selection.message' && o.status !== 'rejected'))
      return false;
    if (name.startsWith('selection.ask_')) {
      if (!observations.length && context.work?.active !== 'selection') return false;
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
  if (observations.some((o) => o.status !== 'rejected')) allowed.push('finish');
  return validateDecision(c, await decide());
  async function decide() {
    const decision = await generate(
      c,
      'interpret_turn',
      choiceSchema('action', allowed),
      task + '\nДействия: ' + allowed.join(', ') + '\nИнструменты:\n' + catalog,
      snapshot,
    );
    if (!isRecord(decision) || typeof decision.action !== 'string') return null;
    if (!allowed.includes(decision.action)) return null;
    if (decision.action === 'finish') return 'finish';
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
        choiceSchema('topic', [...lessonTopics, 'unknown']),
        'Определи один термин, названный пользователем. nav СЧА или стоимость чистых активов, fees расходы, unit пай, pif ПИФ или паевой фонд, money_market денежный рынок, rating рейтинг, risk риск, returns доходность, payouts выплаты. unknown если нет однозначного термина.',
        snapshot,
      );
      return isRecord(term) && term.topic !== 'unknown' ? { intent, reply, topic: term.topic } : null;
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
        'Укажи reference=list для показанных объектов, их номера position и second_position начиная с единицы. Для названий reference=named. Вопрос о составе metric=holdings, комиссиях costs, доходности returns. Для нового фонда укажи reference=new и first_query из message. Для новой группы укажи group. Не подставляй названия из контекста. Для сравнения без направления пропусти direction.';
    }
    if (action === 'tools.list')
      instructions.tools =
        'Укажи группу group из сообщения или из темы объяснения. Денежный рынок money_rub. Не добавляй count без точного числа.';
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
