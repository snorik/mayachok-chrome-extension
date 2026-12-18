import type { Fund } from './fund';
import type { Preferences } from '../dialogue/preferences';
import { GROUPS, isComparableGroup, isGroupKey } from './groups.ts';
import { nextStep } from '../dialogue/preferences.ts';
import { describeFund } from './fund-query.ts';
const COMMON = [
  'Доходность сравнивается за одинаковые периоды и на сопоставимые даты; прошлый результат не является прогнозом.',
  'Звёзды относятся только к своей группе и дивизиону. Общего рейтинга категорий здесь нет; отсутствие звёзд само по себе не недостаток.',
  'Неизвестные расходы, валюта активов и условия выхода не считаются подходящими по умолчанию. Дата или значение, которых нет в источнике, остаются неизвестными.',
];
export function routeCategories(state: Preferences) {
  const base: { groups: string[]; reasons: string[]; limitations: string[] } = {
    groups: [],
    reasons: [],
    limitations: [...COMMON],
  };
  if (state.risk === 'no' || state.hard_loss_limit)
    return {
      ...base,
      status: 'unmatched' as const,
      reasons: [
        'Не могу подтвердить соответствие фонда условию об отсутствии убытка или гарантированном пределе потери. Можно продолжить изучение фондов без вывода о личном соответствии.',
      ],
    };
  const question = nextStep(state);
  if (question) return { ...base, status: 'clarify' as const, question };
  base.limitations.unshift(
    'Сообщённый допустимый убыток — ваше условие для обсуждения, а не гарантированная граница будущего снижения.',
  );
  if (state.group && isGroupKey(state.group))
    return {
      ...base,
      status: 'explore' as const,
      groups: [GROUPS[state.group]],
      reasons: [
        'Вы явно назвали эту группу. Могу показать её данные для изучения; это не подтверждает личное соответствие группы только из указанного срока или процента риска.',
      ],
    };
  if (state.goal === 'preserve') {
    const group = state.currency === 'RUB' ? GROUPS.money_rub : state.currency === 'CNY' ? GROUPS.money_cny : null;
    return {
      ...base,
      status: 'explore' as const,
      groups: group ? [group] : [],
      reasons: [
        group
          ? `${state.horizon === 'short' ? 'На коротком сроке' : 'Для начала изучения при цели сохранения'} предлагаю рассмотреть денежный рынок в валюте будущих трат. Это согласованное правило навигации Маячка, а не гарантия сохранения суммы.`
          : 'Для указанной валюты не подтверждена соответствующая группа денежного рынка. Не подменяю её рублёвыми или юаневыми фондами. Другие категории можно разобрать отдельно с их валютным и рыночным риском.',
      ],
      limitations: [
        ...base.limitations,
        'Даже для денежного рынка надо отдельно проверить валюту активов, минимальную сумму, расходы, канал покупки и фактические сроки продажи и расчётов. Паи не застрахованы как вклад.',
      ],
    };
  }
  if (state.goal === 'income' && state.income_mode === 'payouts')
    return {
      ...base,
      status: 'explore' as const,
      reasons: [
        'Выплаты нужно проверять по правилам конкретных фондов: категория не гарантирует выплаты на счёт, их размер или периодичность. Назовите фонд для проверки условий выплат; рост стоимости пая не заменяет денежную выплату.',
      ],
    };
  if (state.goal === 'growth' || (state.goal === 'income' && state.income_mode === 'capital_growth'))
    return {
      ...base,
      status: 'explore' as const,
      groups: [
        GROUPS.stocks_growth,
        GROUPS.stocks_value,
        GROUPS.stocks_mid,
        GROUPS.stocks_small,
        GROUPS.mixed_conservative,
        GROUPS.mixed_moderate,
        GROUPS.mixed_aggressive,
      ],
      reasons: [
        'Можно изучить различия акционных и смешанных стратегий без общего победителя. Число процентов допустимого снижения не выбирает за вас одну из этих групп.',
      ],
      limitations: [
        ...base.limitations,
        state.liquidity !== 'flexible'
          ? 'Если дата использования денег фиксирована или деньги могут понадобиться в любой момент, соответствие рыночных стратегий этому условию не подтверждено.'
          : 'Возможность отложить выход не гарантирует восстановления цены. Длинный срок сам по себе не делает акции безопасными.',
      ],
    };
  return {
    ...base,
    status: 'explore' as const,
    groups: Object.values(GROUPS),
    reasons: [
      'Доступны все опубликованные группы для изучения. Сначала можно обсудить различия стратегий; выбор режима или профиль для прямого вопроса о фонде не требуется.',
    ],
  };
}
const currencyLabels: Record<string, string> = { RUB: '₽', CNY: 'CNY', USD: 'USD', EUR: 'EUR', OTHER: 'другая валюта' };
const currencyLabel = (value?: string) => currencyLabels[value ?? ''] || '(валюта не уточнена)';
export function groupCriteria(group: string) {
  if (group.startsWith('Фонд денежного рынка'))
    return 'Критерии изучения: валюта активов и будущих трат, ставка-ориентир, фактические расходы и условия покупки и продажи.';
  if (group.startsWith('Фонд облигаций'))
    return 'Критерии изучения: состав эмитентов, кредитное качество и полнота его покрытия, купон, дюрация при наличии, валютная экспозиция, история и расходы. Прогноз ставок не подставляется.';
  if (group.startsWith('Фонд акций'))
    return 'Критерии изучения: подтверждённый размер компаний и стиль, текущий состав, концентрации, история риска и расходы. Желание высокой доходности само по себе не выбирает малые или средние компании.';
  if (group.startsWith('Смешанные фонды'))
    return 'Критерии изучения: доли классов активов, дата и покрытие раскрытия, история и расходы. Название «консервативный» не означает отсутствия потерь.';
  if (group === GROUPS.metals)
    return 'Критерии изучения: базовый металл, подтверждённая валютная экспозиция, история и расходы. Защита портфеля в любой ситуации не обещается.';
  return 'Группа не распознана правилами сопоставления: доступны исходное название, подробности и ограничения, без придуманного уровня риска или общего рейтинга.';
}
export function describeGuidance(
  state: Preferences,
  catalog: Fund[] = [],
  holdingsMessage: string | null = null,
  limit = 3,
) {
  const route = routeCategories(state);
  const lines = [];
  let displayedFunds: Fund[] = [];
  if (state.amount != null)
    lines.push(`Сообщённая сумма: ${state.amount.toLocaleString('ru-RU')} ${currencyLabel(state.currency)}.`);
  if (state.horizon_months != null)
    lines.push(
      state.horizon_min_months != null
        ? `Срок: ${state.horizon_min_months.toLocaleString('ru-RU')}–${state.horizon_months.toLocaleString('ru-RU')} мес. Для правил учитывается более ранняя граница.`
        : `Срок: до ${state.horizon_months.toLocaleString('ru-RU')} мес.`,
    );
  if (state.risk_loss_percent != null)
    lines.push(
      `Обсуждаемый допустимый убыток: ${state.risk_loss_percent.toLocaleString('ru-RU')}%. Это не гарантия предела.`,
    );
  if (state.risk_loss_amount != null)
    lines.push(
      `Обсуждаемый допустимый убыток: ${state.risk_loss_amount.toLocaleString('ru-RU')} ${currencyLabel(state.risk_loss_currency)}. Это не гарантия предела.`,
    );
  if (state.holdings?.length)
    lines.push(
      `Сообщённые имеющиеся вложения:\n${state.holdings.map((h) => `${h.query}: ${h.amount == null ? 'сумма неизвестна' : `${h.amount.toLocaleString('ru-RU')} ${currencyLabel(h.currency)}`}`).join('\n')}. Это ваши сведения, не текущая оценка брокерского счёта.`,
    );
  if (holdingsMessage) lines.push(holdingsMessage);
  if (route.status === 'clarify') {
    lines.push(
      'Можем начать с обзора: фонды денежного рынка, облигаций и акций устроены по-разному и по-разному реагируют на изменения рынка. Например, я могу показать фонды денежного рынка и помочь разобраться в их расходах и рисках. Это варианты для знакомства, а не вывод о том, что они вам подходят.',
    );
    lines.push(
      `${route.question} Если пока не знаете, просто напишите «покажи фонды денежного рынка» — начнём с примера.`,
    );
  } else {
    lines.push(...route.reasons);
    if (route.groups.length) lines.push(`Направления изучения:\n${route.groups.map((g) => `• ${g}`).join('\n')}`);
    if (route.groups.length) lines.push(...new Set(route.groups.map(groupCriteria)));
    lines.push(...route.limitations);
    if (route.groups.length === 1) {
      const candidates = catalog
        .filter((f) => f.group === route.groups[0])
        .sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id - b.id);
      if (!candidates.length)
        lines.push('В свежем каталоге нет фондов указанной группы; сохранённые данные не подставляются.');
      else {
        displayedFunds = candidates.slice(0, limit);
        lines.push(
          `В актуальном каталоге ${candidates.length} фондов группы. Ниже первые ${displayedFunds.length} по названию для изучения; это технический порядок, а не рейтинг или выбор лучших. Полнота валютной экспозиции и индивидуальные условия операций ещё требуют проверки.`,
          ...displayedFunds.map(describeFund),
        );
      }
    }
    if (state.holdings?.length)
      lines.push(
        'Имеющиеся фонды учтены как сообщённые условия. Для совета о дополнении нужны состав, даты и покрытие; отсутствие видимого пересечения не доказывает диверсификацию.',
      );
    lines.push('Правила сравнения: https://finmayak.com/methodology');
  }
  lines.push('Не является инвестиционной рекомендацией');
  return {
    text: lines.join('\n\n'),
    route,
    funds: displayedFunds,
    comparable: route.groups.length === 1 && isComparableGroup(route.groups[0]),
  };
}
