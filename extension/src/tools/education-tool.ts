const BASE = 'https://finmayak.com';
const lessons: Record<string, { match: RegExp; text: string; path: string }> = {
  pif: {
    match:
      /(?<![а-яё])(?:пиф|бпиф)(?![а-яё])|паев[а-яё]*\s+(?:инвестиционн[а-яё]*\s+)?фонд|(?:что\s+(?:такое|означает)|объясни(?:те)?|поясни(?:те)?)\s+(?:инвестиционный\s+)?фонд(?![а-яё])/iu,
    text: 'Паевой инвестиционный фонд объединяет деньги пайщиков; управляющая компания вкладывает их по правилам фонда. Пай отражает долю в фонде, а его стоимость может как расти, так и снижаться. Биржевой ПИФ можно купить и продать на бирже, а условия операций нужно проверять отдельно.',
    path: '/learn/pif-i-bpif',
  },
  nav: {
    match: /(?<![а-яё])сча(?![а-яё])|стоимост[ьи]\s+чистых\s+активов/iu,
    text: 'СЧА — стоимость чистых активов всего фонда: стоимость его активов за вычетом обязательств. Цена пая относится к одной доле, поэтому СЧА и цена пая — разные показатели. Большая СЧА сама по себе не доказывает более высокую доходность или меньший риск.',
    path: '/learn/pif-i-bpif',
  },
  unit: {
    match: /(?<![а-яё])па[йяиюе](?![а-яё])|стоимост[ьи]\s+пая/iu,
    text: 'Пай — доля пайщика в фонде. Расчётная стоимость и биржевая цена пая могут различаться; условия покупки и продажи зависят от фонда и канала сделки.',
    path: '/learn/pif-i-bpif',
  },
  returns: {
    match: /доходност|результат\s+инвестир/iu,
    text: 'Доходность показывает изменение стоимости за определённый период; её нельзя сравнивать без учёта дат, цены и включённых выплат. Личный результат зависит также от времени сделки, налогов и внешних расходов. Прошлая доходность не гарантирует будущую.',
    path: '/learn/dohodnost',
  },
  risk: {
    match: /риск|убыт|потер|просад|волатильност/iu,
    text: 'Стоимость пая может снижаться, поэтому возможен убыток. Прошлая доходность не гарантирует будущую; просадка и волатильность описывают прошлые изменения и не устанавливают предел будущих потерь.',
    path: '/learn/kak-sravnivat-fondy',
  },
  fees: {
    match: /расход|комисси|надбав|скидк/iu,
    text: 'Фактические расходы фонда и предельные расходы по его правилам — разные показатели. Расходы, отражённые в стоимости пая, повторно не вычитаются из исторической доходности; надбавки, скидки, брокерские расходы и налоги проверяются отдельно.',
    path: '/learn/raskhody',
  },
  payouts: {
    match: /выплат/iu,
    text: 'Выплата дохода пайщику отличается от роста стоимости пая. Наличие выплат по правилам не гарантирует будущую сумму или регулярность; важно проверить полноту истории выплат и их учёт в доходности.',
    path: '/learn/vyplaty',
  },
  rating: {
    match: /рейтинг|зв[её]зд/iu,
    text: 'Звёзды описывают прошлые результаты относительно фондов своей рейтинговой группы, с учётом правил допуска. Основной и молодой дивизионы напрямую не сопоставимы; отсутствие звёзд само по себе не означает плохой фонд. Рейтинг не гарантирует будущую доходность и не является абсолютной оценкой риска.',
    path: '/learn/rejting',
  },
};
export const educationTool = {
  type: 'function',
  function: {
    name: 'explain_fund_term',
    description:
      'Объяснить понятие с учётом контекста. pif — фонд, nav — СЧА, unit — пай, returns — доходность, risk — риск потерь, fees — расходы, payouts — выплаты, rating — рейтинг.',
    parameters: {
      type: 'object',
      properties: { topic: { type: 'string', enum: Object.keys(lessons) } },
      required: ['topic'],
      additionalProperties: false,
    },
  },
};

export function requestsDefinition(question: string) {
  return (
    typeof question === 'string' &&
    definitionRequest.test(question) &&
    !/не\s+(?:объясняй|рассказывай|поясняй)/iu.test(question) &&
    Object.values(lessons).some((lesson) => lesson.match.test(question))
  );
}

export function explainFundTerm(params: { topic: string }, question: string, contextual = false) {
  const lesson =
    params &&
    Object.keys(params).join(',') === 'topic' &&
    Object.hasOwn(lessons, params.topic) &&
    lessons[params.topic];
  const explicit = explicitTerm(question);
  if (
    !lesson ||
    !question.trim() ||
    /не\s+(?:объясняй|рассказывай|поясняй)/iu.test(question) ||
    (explicit && explicit !== params.topic) ||
    (requestsDefinition(question) && !lesson.match.test(question)) ||
    (!contextual && !requestsDefinition(question))
  )
    throw new Error('Уточните, какой термин о фондах объяснить.');
  return `${lesson.text}\nИсточник: ${BASE}${lesson.path}\nНе является инвестиционной рекомендацией`;
}

const definitionRequest = /что|чем|как|объясни|поясни|расскажи|почему|зачем|означа|значени|отлич/iu;

// Только самостоятельный вопрос о термине. Тикер, число или второе действие
// остаются для общего планировщика. Тему определяет тот же словарь, что у исполнителя.
export function explicitTerm(question: string) {
  const match =
    /^(?:объясни(?:те)?|поясни(?:те)?|что такое|что означает)\s+(?:(?:что такое|термин)\s+)?((?:паевой )?(?:инвестиционный )?фонд|[а-яё]+)(?:\s+(?:фонда|пифа))?(?:\s+простыми словами)?[?.!]*$/iu.exec(
      question.trim().replace(/,?\s+/gu, ' '),
    );
  if (!match) return null;
  if (/(?:^| )фонд$/iu.test(match[1]) && lessons.pif.match.test(question)) return 'pif';
  const topics = Object.keys(lessons).filter((key) => lessons[key].match.test(match[1]));
  return topics.length === 1 ? topics[0] : null;
}
