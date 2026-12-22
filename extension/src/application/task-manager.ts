import { fundIdFromUrl } from '../browser/site-context';
import { isLessonTopic } from '../tools/education-tool';
import { researchFields, resolveSubject } from '../dialogue/subject';
import { resolveChoice, unitQuestion } from '../dialogue/choice';
import type { QuestionContext } from './context';
import { InvalidInterpretation, decodeMeaning, type Meaning, type Objective } from '../dialogue/contract';
import { savingsTask } from '../dialogue/savings-task';
import { isGroupKey, GROUPS } from '../domain/groups';
import { isField, missingFields, questions } from '../dialogue/preferences';
import type { Decision } from '../dialogue/policy';
import type { Settings, Work } from '../dialogue/workspace';
import { profileSummary, resolveMeaning } from '../dialogue/semantic';
import { reduceProfile } from '../dialogue/profile-reducer';
import { selectionPolicy } from '../dialogue/policy';

export type TaskDecision = Decision & { objective?: Objective; settings?: Settings; work?: Work };
function contextTask(c: QuestionContext, meaning: Meaning): TaskDecision | undefined {
  const d = c.dialogue;
  if (!d) return;
  const choice = resolveChoice(d, c.question, meaning);
  if (meaning.reply === 'risk_question') {
    const answer =
      'У фонда нет гарантии сохранности вложений. Цена пая может снизиться, даже если раньше она почти не менялась. Страхование банковских вкладов на паи не распространяется.' +
      (d.awaiting === 'risk'
        ? ' Если снижение неприемлемо, так и скажите. Можно также назвать допустимый процент или пока пропустить вопрос.'
        : '');
    return { intent: 'task', preferences: c.preferences, turn: { kind: 'chat', answer } };
  }
  const turn =
    choice ??
    (['details', 'compare', 'overlap', 'holdings', 'simplify', 'clarify_result'].includes(String(meaning.reply))
      ? resolveSubject(d, c.question, meaning)
      : undefined);
  if (!turn) return;
  const pageId = fundIdFromUrl(c.siteUrl);
  if (
    turn.kind === 'inspect' &&
    turn.funds.length === 1 &&
    pageId &&
    turn.funds[0].id !== pageId &&
    meaning.reference === 'list' &&
    meaning.position != null
  )
    return {
      intent: 'clarify',
      preferences: c.preferences,
      turn: { kind: 'chat', answer: 'Проверить открытую карточку или указанный фонд из списка?' },
    };

  return {
    intent: 'task',
    preferences: c.preferences,
    turn,
    work: turn.kind === 'inspect' || turn.kind === 'fundChoice' ? { ...d.work, active: 'research' } : d.work,
  };
}
export function chooseTask(raw: unknown, c: QuestionContext): TaskDecision {
  const input = c.question.trim().toLowerCase();
  const old = c.dialogue;
  const settings = { ...old?.settings },
    work = { ...old?.work };
  const data = decodeMeaning(raw);
  if (
    (data.intent === 'confirm' && !c.confirmed && !old?.proposal) ||
    (data.intent === 'period' && !c.pendingBefore) ||
    (data.intent === 'calculation' && !c.conditional)
  )
    throw new InvalidInterpretation();
  if (data.intent === 'selection' && isField(data.focus)) {
    const field = data.focus;
    if (
      !missingFields(c.preferences).includes(field) ||
      field === work.deferredField ||
      (old?.proposal && !old.suspended)
    )
      throw new InvalidInterpretation();
    return {
      intent: 'selection',
      preferences: c.preferences,
      settings,
      work: { ...work, active: 'selection', paused: false },
      turn: { kind: 'selection', ask: { field, answer: questions[field] } },
    };
  }
  if (
    (data.intent === 'invoke' && data.reply === 'get_assistant_capabilities') ||
    (data.intent === 'tools' && data.reply === 'help')
  )
    return { intent: 'intro', preferences: c.preferences, turn: { kind: 'conversation', subject: 'capabilities' } };
  if (data.intent === 'invoke') {
    return {
      intent: 'tools',
      preferences: c.preferences,
      settings,
      work: { ...work, active: 'research' },
      turn: {
        kind: 'route',
        tool: String(data.reply),
      },
    };
  }
  if (data.intent === 'clarify')
    return {
      intent: 'clarify',
      preferences: c.preferences,
      turn: { kind: 'conversation', subject: 'clarification' },
    };
  if (
    data.intent === 'selection' &&
    old?.work?.active === 'savings' &&
    data.reply !== 'resume' &&
    (data.amount != null || data.horizon_months != null || data.operation != null || data.reply === 'quantity')
  ) {
    return {
      intent: 'task',
      preferences: c.preferences,
      turn: { kind: 'chat', answer: 'Это изменение плана накоплений или новые условия подбора фонда?' },
    };
  }
  if (data.intent === 'summary') {
    const { target, monthly, initial, months } = work.savings ?? {};
    const answer = [
      profileSummary(c.preferences),
      work.savings && 'План накоплений',
      work.reserve && 'Резерв ' + (work.reserve.amount ? work.reserve.amount + ' ₽' : 'уточняется'),
      initial != null && 'Старт ' + initial + ' ₽',
      target && 'Цель ' + target + ' ₽',
      monthly != null && 'Взнос ' + monthly + ' ₽ в месяц',
      months && 'Срок ' + months + ' мес.',
    ]
      .filter(Boolean)
      .join('\n');
    return {
      intent: 'summary',
      preferences: c.preferences,
      turn: { kind: 'chat', answer: answer || 'Пока у меня нет подтверждённых условий.' },
    };
  }
  if (data.intent === 'confirm' && c.confirmed && data.reply === 'decline')
    return { intent: 'task', preferences: c.preferences, turn: { kind: 'chat', answer: 'Хорошо, сравнение отложим.' } };
  if (
    data.intent === 'selection' &&
    data.reply === 'unit' &&
    (!old?.pending || old.unitValue == null || old.work?.paused || old.proposal)
  )
    throw new InvalidInterpretation();
  const previousTopic = c.messages.at(-2)?.explainedTopic;
  if (
    (data.intent === 'tools' || data.intent === 'lesson') &&
    (data.reply === 'explain' || data.reply === 'simplify' || data.reply === 'example')
  ) {
    const topic = data.reply === 'simplify' || data.topic === 'previous' || !data.topic ? previousTopic : data.topic;
    if (isLessonTopic(topic))
      return {
        intent: 'task',
        preferences: c.preferences,
        work,
        settings,
        turn: {
          kind: 'lesson',
          topic,
          format:
            data.reply === 'example' || data.format === 'example'
              ? 'example'
              : data.reply === 'simplify' || data.format === 'simple' || settings.detail === 'brief'
                ? 'simple'
                : 'text',
        },
      };
  }
  if (data.intent === 'lesson' && data.reply !== 'simplify') throw new InvalidInterpretation();
  const contextual = contextTask(c, data);
  if (contextual) return contextual;
  if (data.intent === 'lesson') throw new InvalidInterpretation();
  const respond = (answer: string): TaskDecision => ({
    settings,
    work,
    intent: 'task',
    preferences: c.preferences,
    turn: { kind: 'chat', answer },
  });
  if (
    data.intent === 'tools' &&
    !old?.list.length &&
    !c.suggestionFunds.length &&
    !data.first_query &&
    (data.reference === 'list' ||
      data.reference === 'comparison' ||
      (old?.intent === 'selection' &&
        data.reply === 'compare' &&
        data.group != null &&
        !data.reference &&
        !(typeof data.group_quote === 'string' && input.includes(data.group_quote.toLowerCase()))))
  )
    return respond('Я ещё не показывал фонды. Какие фонды сравнить? Укажите названия или группу.');
  if (data.experience === 'beginner' || data.experience === 'experienced') settings.experience = data.experience;
  if (data.detail === 'brief' || data.detail === 'full') settings.detail = data.detail;
  if (data.reply === 'settings')
    return respond('Запомнил, как вам удобнее получать ответы. Эти настройки хранятся на устройстве.');
  if (data.reply === 'forget_savings') {
    delete work.savings;
    delete work.savingsSources;
    delete work.reserve;
    if (work.active === 'savings') delete work.active;
    return respond('План накоплений удалён. История сообщений сохранена.');
  }
  if (old?.awaiting && work.active !== 'savings' && (data.reply === 'defer' || data.reply === 'unknown')) {
    work.paused = true;
    work.deferredField = old.awaiting;
    work.deferred = data.reply === 'unknown' ? 'unknown' : 'declined';
    return respond('Пропустим этот вопрос. Можно изучить группу фондов или сравнить конкретные названия.');
  }
  const savings = savingsTask(input, data, work, settings);
  if (savings) return { ...respond(savings.answer), work: savings.work };
  if (data.reply === 'resume') {
    delete work.paused;
    const deferred = work.deferredField;
    delete work.deferred;
    delete work.deferredField;
    work.active = 'selection';
    if (!deferred && old?.unitValue != null && (old.awaiting === 'risk' || old.awaiting === 'horizon')) {
      const value = old.unitValue;
      return {
        settings,
        work,
        intent: 'retry',
        preferences: c.preferences,
        turn: {
          kind: 'units',
          field: old.awaiting,
          value,
          answer: unitQuestion(old.awaiting, value),
        },
      };
    }
    return {
      ...selectionPolicy(reduceProfile(c.preferences, old, [], input), old, undefined, deferred),
      work,
      settings,
    };
  }
  if (
    typeof data.group === 'string' &&
    isGroupKey(data.group) &&
    (['list', 'compare', 'overlap', 'compare_examples'].includes(String(data.reply)) || old?.compareCount)
  ) {
    const group = GROUPS[data.group];
    const count = data.count ?? old?.compareCount ?? 3;
    if (count !== 1 && count !== 2 && count !== 3)
      return respond('За один раз могу показать до трёх примеров. Сколько показать?');
    const operation =
      data.objective === 'overlap'
        ? 'overlap'
        : old?.compareCount || data.objective === 'compare' || data.reply === 'compare_examples'
          ? 'compare'
          : 'list';
    if (operation !== 'list' && count === 1)
      return respond('Для сравнения нужны хотя бы два фонда. Укажите второй фонд.');
    return {
      intent: 'compare',
      preferences: c.preferences,
      settings,
      work: { ...work, active: 'research' },
      objective: operation,
      turn: {
        kind: 'examples',
        group,
        count,
        operation,
        ...researchFields(data),
        bySize: operation === 'list' && data.order === 'size',
      },
    };
  }

  if (
    (data.reply === 'compare_examples' ||
      (data.reply === 'compare' && data.count && !data.reference && !data.first_query)) &&
    !c.suggestionFunds.length
  ) {
    const count = data.count === 3 ? 3 : 2;
    return {
      intent: 'compare',
      preferences: c.preferences,
      settings,
      work: { ...work, active: 'research' },
      objective: 'compare',
      turn: {
        kind: 'chat',
        compareCount: count,
        answer:
          'Общего топа нет. Напишите названия фондов или группу, например «Смешанные фонды — умеренные». В группе сравню первые ' +
          count +
          ' по алфавиту.',
      },
    };
  }

  if (
    data.intent === 'tools' ||
    (data.objective &&
      data.intent !== 'selection' &&
      data.intent !== 'period' &&
      data.intent !== 'calculation' &&
      data.intent !== 'confirm')
  ) {
    return {
      intent: 'tools',
      objective: data.objective,
      preferences: c.preferences,
      settings,
      work: { ...work, active: 'research' },
      turn: {
        kind: 'route',
        ...researchFields(data, old?.frame),
        mode: String(data.reply),
        ...(data.first_query && (data.reply === 'details' || data.reply === 'holdings')
          ? { tool: 'get_fund_details' }
          : data.first_query && data.second_query && (data.reply === 'compare' || data.reply === 'overlap')
            ? { tool: data.reply === 'compare' ? 'compare_named_funds' : 'compare_fund_holdings' }
            : {}),

        count: typeof data.count === 'number' ? data.count : undefined,
        query: typeof data.first_query === 'string' ? data.first_query : undefined,
        page: data.reference === 'page',
      },
    };
  }
  const plan = resolveMeaning(data, c);
  if (plan.turn.kind === 'selection' || plan.turn.kind === 'units') {
    work.active = 'selection';
    if (plan.profile?.changed || plan.turn.kind === 'units') {
      delete work.paused;
      if (!work.deferredField || !missingFields(plan.preferences).includes(work.deferredField)) {
        delete work.deferred;
        delete work.deferredField;
      }
    }
  }
  if (plan.turn.kind === 'route' || plan.intent === 'compare') work.active = 'research';
  return { ...plan, settings, work };
}
