import { explicitGoal } from '../dialogue/profile-events';
import { resolveSubject } from '../dialogue/subject';
import { resolveChoice, unitQuestion } from '../dialogue/choice';
import type { QuestionContext } from './context';
import { decodeMeaning, type Meaning, type Objective } from '../dialogue/contract';
import { savingsTask } from '../dialogue/savings-task';
import { GROUPS } from '../domain/groups';
import { numericEvidence, missingFields } from '../dialogue/preferences';
import type { Decision } from '../dialogue/policy';
import type { Settings, Work } from '../dialogue/workspace';
import { profileSummary, resolveMeaning } from '../dialogue/semantic';
import { reduceProfile } from '../dialogue/profile-reducer';
import { selectionPolicy } from '../dialogue/policy';

export type TaskDecision = Decision & { objective?: Objective; settings?: Settings; work?: Work };
export function contextTask(c: QuestionContext, meaning?: Meaning): TaskDecision | undefined {
  const d = c.dialogue;
  if (!d) return;
  const choice = resolveChoice(d, c.question);
  if (choice?.kind === 'unitChoice') return chooseTask({ intent: 'selection', reply: 'unit', unit: choice.unit }, c);
  const q = c.question.toLowerCase();
  const question = /[?]|(?:^|\s)(?:можно|бывает|возможно|разве|как|почему|есть ли)\s/u.test(q);
  if (
    question &&
    !/[a-z]|у него|этого фонда|у них|какие риски/iu.test(q) &&
    (/без (?:всякого |какого-либо )?(?:риск|потер|убыт)|нулев.{0,8}риск|исключить риск|нет риска|гаранти.{0,18}(?:возврат|сохран)|не рисковать/u.test(
      q,
    ) ||
      (meaning?.reply === 'risk_question' && /риск|потер|убыт/u.test(q)))
  ) {
    const answer =
      'У фонда нет гарантии сохранности вложений. Цена пая может снизиться, даже если раньше она почти не менялась. Страхование банковских вкладов на паи не распространяется.' +
      (d.awaiting === 'risk'
        ? ' Если снижение неприемлемо, так и скажите. Можно также назвать допустимый процент или пока пропустить вопрос.'
        : '');
    return { intent: 'task', preferences: c.preferences, turn: { kind: 'chat', answer } };
  }
  const turn = choice ?? resolveSubject(d, c.question, meaning);
  if (!turn) return;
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
  if (['simplify', 'holdings', 'risk_question'].includes(String(data.reply))) {
    const contextual = contextTask(c, data);
    if (contextual) return contextual;
  }
  const respond = (answer: string): TaskDecision => ({
    settings,
    work,
    intent: 'task',
    preferences: c.preferences,
    turn: { kind: 'chat', answer },
  });
  if (/^(?:я )?(?:новичок|начинающий)|объясняй простыми словами/u.test(input)) settings.experience = 'beginner';
  if (/я опытный инвестор/u.test(input)) settings.experience = 'experienced';
  if (/отвечай (?:коротко|кратко)|будь краток/u.test(input)) settings.detail = 'brief';
  if (/отвечай (?:подробно|разв[её]рнуто)/u.test(input)) settings.detail = 'full';
  if (
    (settings.detail !== old?.settings?.detail || settings.experience !== old?.settings?.experience) &&
    !/[?]|фонд|влож|накоп/u.test(input)
  )
    return respond('Запомнил, как вам удобнее получать ответы. Эти настройки хранятся на устройстве.');
  if (/^забудь (?:мой )?(?:расч[её]т|план накоплений)[.!]?$/u.test(input)) {
    delete work.savings;
    if (work.active === 'savings') delete work.active;
    return respond('План накоплений удалён. История сообщений сохранена.');
  }
  if (
    old?.awaiting &&
    work.active !== 'savings' &&
    (/^(?:пропусти|не хочу отвечать|не скажу|пропустим|не буду отвечать)[.!]?$/u.test(input) ||
      /^(?:пока )?(?:не знаю|не решил[а]?|затрудняюсь)[.!]?$/u.test(input) ||
      (data.reply === 'defer' && !/[?\d]|фонд|сравн/u.test(input)))
  ) {
    work.paused = true;
    work.deferredField = old.awaiting;
    work.deferred = /не знаю|не решил|затрудняюсь/u.test(input) ? 'unknown' : 'declined';
    return respond('Пропустим этот вопрос. Можно изучить группу фондов или сравнить конкретные названия.');
  }
  const savings = savingsTask(input, data, work, settings, c.preferences);
  if (savings) return { ...respond(savings.answer), work: savings.work };
  if (
    /^(?:вернись|верн[её]мся|назад) к подбору[.!]?$/u.test(input) ||
    (data.reply === 'resume' && old?.intent === 'selection')
  ) {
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
  const group =
    Object.values(GROUPS).find((name) => input.includes(name.toLowerCase())) ??
    (/денежного рынка/u.test(input) && !/юан|cny|валют|доллар|евро/u.test(input) ? GROUPS.money_rub : undefined);
  if (
    group &&
    !/не\s+(?:показыв|сравн|ищи)|[a-z]{3,}/u.test(input.replace(group.toLowerCase(), '')) &&
    (old?.compareCount ||
      data.objective === 'list' ||
      data.objective === 'compare' ||
      data.objective === 'overlap' ||
      /покаж|сравн|сопостав|пересеч|найди/u.test(input)) &&
    !/лучши|топ|дешев|доходност|рейтинг|комисси|расход|тикер|исключ|кроме/u.test(input)
  ) {
    const numbers = numericEvidence(input);
    if ([...numbers].some((n) => n > 3))
      return respond('За один раз могу показать до трёх примеров. Сколько показать?');
    const count = numbers.has(3)
      ? 3
      : numbers.has(2)
        ? 2
        : numbers.has(1)
          ? 1
          : (old?.compareCount ?? (data.count === 2 ? 2 : 3));
    const operation =
      data.objective === 'overlap' || /пересеч|общих эмитент/u.test(input)
        ? 'overlap'
        : old?.compareCount || data.objective === 'compare' || /сравн|сопостав/u.test(input)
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
      turn: { kind: 'examples', group, count, operation },
    };
  }

  if (
    (data.reply === 'compare_examples' || (/сравн/u.test(input) && /топ|(?:два|три|[23]) фонда[.!?]?$/u.test(input))) &&
    /фонд|пример|топ/u.test(input) &&
    !c.suggestionFunds.length
  ) {
    const numbers = numericEvidence(input);
    const count = numbers.has(3) || (!numbers.size && data.count === 3) ? 3 : 2;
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

  // Личный запрос с явной целью и суммой может заканчиваться вопросом
  // о примерах. Не теряем условия из-за выбранного моделью списка.
  if (
    data.objective === 'list' &&
    explicitGoal(input) &&
    (/у меня|мои деньги/u.test(input) || data.amount != null) &&
    !/сравн|[a-z]{3,}/u.test(input)
  ) {
    return {
      ...resolveMeaning({ ...data, intent: 'selection', reply: 'message' }, c),
      settings,
      work: { ...work, active: 'selection' },
    };
  }
  // Явный запрос данных не должен начать или продолжить анкету.
  if (
    data.objective &&
    data.intent !== 'summary' &&
    data.intent !== 'period' &&
    data.intent !== 'calculation' &&
    data.intent !== 'confirm' &&
    !['quantity', 'unit', 'accept', 'decline'].includes(String(data.reply)) &&
    (data.intent === 'tools' ||
      data.intent === 'clarify' ||
      data.intent === 'chat' ||
      (data.intent === 'selection' && /[?]|фонд|сравн|покаж/u.test(input)))
  ) {
    return {
      intent: 'tools',
      objective: data.objective,
      preferences: c.preferences,
      settings,
      work: { ...work, active: 'research' },
      turn: { kind: 'route' },
    };
  }
  const plan = resolveMeaning(data, c);
  if (work.deferredField && plan.turn.kind === 'selection' && plan.turn.ask?.field === work.deferredField) {
    work.paused = true;
    return {
      ...respond(
        'Остался отложенный вопрос. Можем изучить конкретные фонды без оценки личного соответствия или вернуться к подбору.',
      ),
      preferences: plan.preferences,
      profile: plan.profile,
    };
  }
  if (
    work.paused &&
    plan.turn.kind === 'selection' &&
    plan.turn.ask?.field === old?.awaiting &&
    !plan.profile?.changed &&
    !plan.turn.count &&
    !plan.rejected?.length
  )
    return respond('Подбор на паузе. Чтобы продолжить, напишите «вернёмся к подбору».');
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
  if (plan.intent === 'retry' && plan.turn.kind === 'chat') work.paused = true;
  if (plan.turn.kind === 'route' || plan.intent === 'compare') work.active = 'research';
  if (plan.intent === 'summary' && work.savings && plan.turn.kind === 'chat') {
    const { target, monthly, initial, months } = work.savings;
    plan.turn.answer = [
      profileSummary(c.preferences),
      'План накоплений',
      initial != null && 'Старт ' + initial + ' ₽',
      target && 'Цель ' + target + ' ₽',
      monthly != null && 'Взнос ' + monthly + ' ₽ в месяц',
      months && 'Срок ' + months + ' мес.',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return { ...plan, settings, work };
}
