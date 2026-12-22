import type { answerQuestion } from '../../src/application/answer-question';
type Result = Awaited<ReturnType<typeof answerQuestion>>;
export interface Scenario {
  name: string;
  questions: string[];
  check: (turns: Result[]) => boolean;
}
const selection = [
  'Помоги подобрать фонд',
  'капитал',
  'есть пару соток тыщ рублей',
  'да',
  'тратить не планирую',
  'через лет 5',
  'ага',
];
const correctProfile = ({ preferences: p }: Result) =>
  p.amount === 200000 && p.currency === 'RUB' && p.goal === 'growth' && p.horizon_months === 60;
export const smoke: Scenario[] = [
  {
    name: 'Цель и переключение',
    questions: [
      'Есть 200 тысяч, хочу через пять лет купить машину. Что посоветуешь?',
      'Миллиона полтора. Могу откладывать по 15 тысяч.',
      'А если 20 тысяч в месяц?',
      'Сравни два фонда денежного рынка',
      'Вернемся к расчету',
    ],
    check: (t) =>
      t[1].dialogue.work?.savings?.target === 1500000 &&
      t[3].dialogue.last?.type === 'compare' &&
      t[3].reply.funds.length === 2 &&
      t[4].dialogue.work?.savings?.monthly === 20000 &&
      t[4].reply.content.replace(/\s/g, '').includes('нехватает100000₽'),
  },
  {
    name: 'Сумма риска',
    questions: [...selection, '10 тр'],
    check: (t) =>
      correctProfile(t[7]) && t[7].preferences.risk_loss_amount === 10000 && t[7].dialogue.awaiting === 'liquidity',
  },
  {
    name: 'Единицы и сравнение',
    questions: [...selection, 'Хорошо а можешь мне топ 2 фонда сравнить?', '5', 'проценты'],
    check: (t) =>
      correctProfile(t[9]) &&
      t[7].dialogue.compareCount === 2 &&
      t[8].dialogue.unitValue === 5 &&
      t[9].preferences.risk_loss_percent === 5,
  },
  {
    name: 'Проценты',
    questions: [...selection, 'небольшое, процентов 5'],
    check: (t) => correctProfile(t[7]) && t[7].preferences.risk_loss_percent === 5,
  },
  {
    name: 'Расходы, опечатка и повторный вопрос',
    questions: [
      'Что такое фонд?',
      'Покажи пару фондов денежного рынка',
      'У кого из них коммисия пониже?',
      'Так у кого ниже?',
      'А где издержки больше?',
      'Что внутри второго?',
    ],
    check(t) {
      const pair = t[1].dialogue.list;
      return (
        t[0].reply.explainedTopic === 'pif' &&
        pair.length === 2 &&
        t
          .slice(2, 5)
          .every(
            (step, i) =>
              step.dialogue.last?.type === 'compare' &&
              step.dialogue.frame?.topics[0] === 'costs' &&
              step.dialogue.last.ids.join() === pair.map((f) => f.id).join() &&
              step.dialogue.frame.direction === (i === 2 ? 'max' : 'min') &&
              !step.dialogue.awaiting,
          ) &&
        t[5].dialogue.focus?.id === pair[1].id &&
        t[5].dialogue.frame?.topics.includes('holdings') === true
      );
    },
  },
];
export function* variations(): Generator<Scenario> {
  for (const initial of [50, 100, 200, 500])
    for (const years of [1, 3, 5, 10])
      for (const monthly of [5, 10, 20])
        for (const target of [1, 2])
          for (const correction of [0, 5, 15]) {
            yield {
              name: [initial, years, monthly, target, correction].join('/'),
              questions: [
                `Есть ${initial} тысяч рублей, через ${years} ${years === 1 ? 'год' : years === 3 ? 'года' : 'лет'} хочу купить машину`,
                `Цель ${target} млн рублей, ежемесячный взнос ${monthly} тысяч`,
                'Вернемся к подбору',
                'Вернемся к расчету',
                `Ежемесячный взнос ${correction} тыс рублей`,
              ],
              check: (t) => {
                const p = t[4].dialogue.work?.savings;
                return (
                  p?.target === target * 1e6 &&
                  p.initial === initial * 1000 &&
                  p.months === years * 12 &&
                  p.monthly === correction * 1000 &&
                  t[1].dialogue.work?.savings?.monthly === monthly * 1000 &&
                  t[4].preferences.amount === undefined &&
                  t[4].reply.content
                    .replace(/\s/g, '')
                    .includes(String(initial * 1000 + years * 12 * correction * 1000) + '₽')
                );
              },
            };
          }
}

// Дополнительные диалоги идут после матрицы, чтобы сохранить номера прежних сценариев.
export const auditScenarios: Scenario[] = [
  {
    name: 'Пара с разными действиями',
    questions: [
      'Покажи три фонда денежного рынка в рублях',
      'Второй оставь, а первый и третий сравни по расходам',
      'А у кого из этой пары они выше?',
    ],
    check(t) {
      const ids = t[0].dialogue.list.map((f) => f.id);
      return (
        ids.length === 3 &&
        t
          .slice(1)
          .every(
            ({ dialogue: d }) =>
              d.last?.type === 'compare' &&
              d.last.ids.join() === [ids[0], ids[2]].join() &&
              d.frame?.topics[0] === 'costs',
          ) &&
        t[2].dialogue.frame?.direction === 'max'
      );
    },
  },
  {
    name: 'Три суммы, поправка и сводка',
    questions: [
      'Рассчитай накопления на машину. Сейчас 200 тысяч рублей, через 5 лет нужно 1,5 млн рублей, откладываю 15 тысяч рублей в месяц',
      'А если ежемесячно по 20 тысяч?',
      'Напомни, что я тебе уже сказал',
    ],
    check(t) {
      return (
        t.every(({ dialogue, preferences }, i) => {
          const plan = dialogue.work?.savings;
          return (
            plan?.initial === 200000 &&
            plan.target === 1500000 &&
            plan.months === 60 &&
            plan.monthly === (i === 0 ? 15000 : 20000) &&
            !Object.keys(preferences).length
          );
        }) && t[2].reply.content.includes('План накоплений')
      );
    },
  },
];

export const continuity: Scenario[] = [
  {
    name: 'Осторожность, отсутствующий список и объяснение',
    questions: [
      'Хочу вложить свободные деньги',
      'У меня есть 300 тысяч рублей',
      'Примерно на два года, сильно рисковать не хочу',
      'Покажи три подходящих фонда',
      'У какого из них меньше расходы?',
      'Что такое фонд денежного рынка?',
      'Объясни попроще',
    ],
    check(t) {
      const p = t[6].preferences;
      return (
        p.amount === 300000 &&
        p.currency === 'RUB' &&
        !p.goal &&
        p.horizon_months === 24 &&
        p.risk_preference === 'low' &&
        p.risk !== 'no' &&
        !p.hard_loss_limit &&
        t.every((r) => !r.reply.funds.length) &&
        t[3].reply.content !== t[2].reply.content &&
        t[4].reply.content.includes('Какие фонды') &&
        t[5].reply.explainedTopic === 'money_market' &&
        t[6].reply.explainedTopic === 'money_market' &&
        t[5].reply.content !== t[6].reply.content
      );
    },
  },
];

const investment: Scenario = {
  name: 'Условия без списка',
  questions: [
    'Хочу вложить свободные деньги.',
    'У меня есть 300 тысяч рублей.',
    'Примерно на два года, сильно рисковать не хочу.',
    'Покажи три подходящих фонда.',
    'У какого из них меньше расходы?',
  ],
  check(t) {
    return (
      t.every(
        (r) =>
          !r.preferences.liquidity &&
          !r.preferences.goal &&
          !r.preferences.risk_loss_amount &&
          !r.preferences.risk_loss_percent,
      ) &&
      t
        .slice(1)
        .every(
          ({ preferences: p }, i) =>
            p.amount === 300000 &&
            p.currency === 'RUB' &&
            !p.goal &&
            (!i || (p.horizon_months === 24 && p.risk_preference === 'low' && !p.hard_loss_limit && p.risk !== 'no')),
        ) &&
      t.every((r) => !r.reply.funds.length) &&
      t[3].dialogue.requestedCount === 3 &&
      t[4].reply.content.includes('?') &&
      /фонд|названи|тикер|спис[ок]/iu.test(t[4].reply.content) &&
      t[4].dialogue.last?.type !== 'compare'
    );
  },
};
const market: Scenario = {
  name: 'Объяснение и объекты',
  questions: [
    'Что такое фонд денежного рынка?',
    'Объясни попроще.',
    'Покажи несколько таких фондов.',
    'Сравни первый и второй по расходам.',
    'А что у второго внутри?',
  ],
  check(t) {
    const [a, b, list, pair, details] = t;
    const ids = list.reply.funds.map((f) => f.id);
    return (
      a.reply.explainedTopic === 'money_market' &&
      b.reply.explainedTopic === a.reply.explainedTopic &&
      a.reply.content !== b.reply.content &&
      ids.length >= 2 &&
      pair.dialogue.frame?.operation === 'compare' &&
      pair.dialogue.frame.topics.includes('costs') &&
      pair.reply.funds.length === 2 &&
      pair.reply.funds.every((f, i) => f.id === ids[i]) &&
      details.dialogue.frame?.topics.includes('holdings') === true &&
      details.reply.funds.length === 1 &&
      details.reply.funds[0].id === ids[1]
    );
  },
};
export const controls: Scenario[] = [
  investment,
  market,
  {
    name: 'Обе цепочки',
    questions: [...investment.questions, ...market.questions],
    check: (t) =>
      investment.check(t.slice(0, 5)) &&
      market.check(t.slice(5)) &&
      t.slice(5).every((r) => r.preferences.amount === 300000 && r.preferences.horizon_months === 24),
  },
];

export const independent: Scenario[] = [
  {
    name: 'Запрет действий',
    questions: ['Не сравнивай фонды и ничего не ищи.'],
    check: (t) => !t[0].reply.funds.length && !t[0].reply.transient && !Object.keys(t[0].preferences).length,
  },
  {
    name: 'Термин с опечаткой',
    questions: ['Объясните, что за штука паевый фонт?'],
    check: (t) => t[0].reply.explainedTopic === 'pif',
  },
  {
    name: 'Исправление суммы',
    questions: ['Мой бюджет для вложений 180 тысяч рублей.', 'Поправка, бюджет 240 тысяч рублей.'],
    check: (t) => t[0].preferences.amount === 180000 && t[1].preferences.amount === 240000 && !t[1].preferences.goal,
  },
  {
    name: 'Две цели и отвлечение',
    questions: [
      'Коплю на автомобиль, сейчас есть 450 тысяч рублей, часть нужна в резерве.',
      'Расскажи, что означает СЧА.',
      'Вернёмся к плану покупки.',
    ],
    check: (t) =>
      t[2].dialogue.work?.savings?.initial === 450000 &&
      !!t[2].dialogue.work?.reserve &&
      !t[2].dialogue.work.reserve.amount &&
      t[1].reply.explainedTopic === 'nav' &&
      t[2].reply.content.includes('?'),
  },
];
