import { type Subject } from '../dialogue/subject';
import { candidateQuestion } from '../dialogue/choice';
import type { FundDetails } from '../browser/fund-details';
import type { Fund, FundReference } from '../domain/fund';
import { queryFunds } from '../domain/fund-query.ts';
import { fundSectionLinks } from '../panel/trusted-links.ts';
import { fundIdFromUrl } from '../browser/site-context.ts';

export function resolveDetailsFund(catalog: Fund[], query: string) {
  if (
    typeof query === 'string' &&
    /^(?:фонд|пиф|бпиф)(?:\s+(?:российских|иностранных|валютных|государственных|корпоративных|крупных|малых|смешанных))?\s+(?:акций|облигаций|денежного\s+рынка|драгоценных\s+металлов|золота)$/iu.test(
      query.trim(),
    )
  )
    return {
      fund: null,
      message:
        'Это описание категории, а не однозначное название фонда. Уточните управляющую компанию, тикер, ISIN или полное название.',
    };
  const matches = queryFunds(catalog, { query }).funds;
  const clean = (value: unknown) =>
    String(value ?? '')
      .normalize('NFKC')
      .toLocaleLowerCase('ru')
      .replace(/ё/g, 'е')
      .trim();
  const exact = matches.filter((f) => [f.ticker, f.isin, f.name].some((v) => v && clean(v) === clean(query)));
  const candidates = exact.length ? exact : matches;
  if (candidates.length === 1) return { fund: candidates[0] };
  return {
    fund: null,
    candidates,
    message: candidates.length
      ? candidateQuestion(candidates)
      : 'В актуальном каталоге фонд не найден. Уточните тикер, ISIN или название.',
  };
}

// Идентификатор из модели сам по себе не доказывает, что пользователь
// назвал фонд; допустим также однозначный проверенный контекст ссылки.
export function resolveMentionedFund(
  catalog: Fund[],
  query: string,
  question: string,
  { siteUrl, contextFunds = [] }: { siteUrl?: string | null; contextFunds?: FundReference[] } = {},
) {
  if (typeof query !== 'string' || typeof question !== 'string' || !query.trim())
    throw new Error('Уточните название фонда.');
  const normalize = (value: unknown) =>
    String(value ?? '')
      .normalize('NFKC')
      .toLocaleLowerCase('ru')
      .replace(/ё/g, 'е')
      .trim();
  if (normalize(question).includes(normalize(query))) return resolveDetailsFund(catalog, query);
  if (
    (question.match(/(?<![A-Z0-9])[A-Z][A-Z0-9]{1,11}(?![A-Z0-9])/g) ?? []).some(
      (id) => !['RUB', 'USD', 'CNY', 'EUR'].includes(id),
    )
  )
    throw new Error('Уточните название фонда: оно не подтверждено сообщением.');
  const activeId = fundIdFromUrl(siteUrl);
  const ids = activeId
    ? [activeId]
    : [
        ...new Set(
          contextFunds
            .filter((f) => Number.isSafeInteger(f?.id) && f.url === `https://finmayak.com/funds/${f.id}`)
            .map((f) => f.id),
        ),
      ];
  if (ids.length !== 1) throw new Error('Уточните, какой фонд имеется в виду.');
  const fund = catalog.find((f) => f.id === ids[0]);
  if (!fund || ![fund.name, fund.ticker, fund.isin].some((value) => value && normalize(value) === normalize(query)))
    throw new Error('Уточните, какой фонд имеется в виду.');
  return { fund };
}

export function describePayoutTerms(d: FundDetails) {
  if (
    !d ||
    !Number.isSafeInteger(d.id) ||
    d.id <= 0 ||
    d.url !== `https://finmayak.com/funds/${d.id}` ||
    !d.payoutTerms
  )
    throw new TypeError('Нужны проверенные подробности фонда');
  const terms = d.payoutTerms.value == null ? 'данные об условиях отсутствуют' : String(d.payoutTerms.value);
  const inclusion =
    d.returnsIncludePayouts === true
      ? 'известные выплаты включены в показатели доходности'
      : d.returnsIncludePayouts === false
        ? 'выплаты не включены в показатели доходности'
        : 'учёт выплат в показателях доходности неизвестен';
  return `Условия выплат: ${terms}; дата: ${d.payoutTerms.asOf || 'неизвестна'}. По данным карточки ${inclusion}. ${d.payoutCaveat ? 'На сайте есть предупреждение о неполной истории выплат. ' : ''}Полнота месячной истории выплат не подтверждена. Отметка об условиях не определяет график или сумму будущих выплат. Выплата отличается от изменения стоимости пая; условия не гарантируют будущую сумму или периодичность. Годовую доходность нельзя делить на 12 и считать гарантированной ежемесячной выплатой. Источник: ${d.url} Справка о выплатах: https://finmayak.com/learn/vyplaty`;
}

export function describeSimpleFundDetails(d: FundDetails, topics: Subject[] = []) {
  if (
    !d ||
    !Number.isSafeInteger(d.id) ||
    d.id <= 0 ||
    d.url !== `https://finmayak.com/funds/${d.id}` ||
    !d.holdings ||
    !d.actualFeePercent ||
    !d.strategy
  )
    throw new TypeError('Нужны проверенные подробности фонда');
  const section = (name: string) => fundSectionLinks(d).find((url) => url.endsWith(`#${name}`)) || d.url;
  const disclosed = d.holdings.positions || [];
  const technical = disclosed.some((p) => p.name && /сделка\s*№/iu.test(p.name));
  const plain = disclosed.filter((p) => p.name && !/сделка\s*№/iu.test(p.name));
  const positions = plain
    .slice(0, 3)
    .map((p) => `${p.name}${p.weightPercent == null ? '' : ` — ${p.weightPercent.toLocaleString('ru-RU')}%`}`);
  const coverage =
    d.holdings.coveragePercent == null
      ? 'полнота раскрытия неизвестна'
      : `раскрыто ${d.holdings.coveragePercent.toLocaleString('ru-RU')}% состава`;
  const fee =
    d.actualFeePercent.value == null ? 'нет данных' : `${d.actualFeePercent.value.toLocaleString('ru-RU')}% в год`;
  if (topics.length === 1 && topics[0] === 'holdings') {
    return [
      d.name,
      `Фонд относится к группе «${d.group || 'группа не указана'}». Покупая пай, вы получаете долю в общем портфеле.`,
      `В опубликованном составе на ${d.holdings.asOf || 'неизвестную дату'} ${coverage}. ` +
        (positions.length
          ? 'Примеры позиций — ' + positions.join(', ') + '.'
          : technical
            ? 'В карточке перечислены сделки под номерами. По одним номерам нельзя определить, какие бумаги стоят за ними.'
            : 'Названия позиций не раскрыты.'),
      section('holdings'),
      'Стоимость пая может снижаться. Не является инвестиционной рекомендацией',
    ].join('\n\n');
  }
  if (topics.length === 1 && topics[0] === 'costs')
    return [
      d.name,
      `Фонд оплачивает свою работу из общих денег пайщиков. Фактические расходы — ${fee} на ${d.actualFeePercent.asOf || 'неизвестную дату'}. При покупке и продаже возможны отдельные расходы.`,
      section('costs'),
      'Не является инвестиционной рекомендацией',
    ].join('\n\n');
  if (topics.length === 1) {
    const topic = topics[0];
    const simple = {
      risk: 'Цена пая может упасть. Просадка показывает, сколько фонд терял от предыдущего пика. В будущем снижение может оказаться сильнее.',
      payout:
        'Выплаты — это деньги, которые фонд перечисляет пайщикам. ' +
        (d.payoutTerms.value ?? 'В карточке нет данных об условиях выплат.') +
        ' Размер будущих выплат неизвестен.',
      returns:
        'Доходность показывает, как изменился результат вложения за выбранное время. Прошлый результат не гарантирует будущий.',
      rating:
        'Звёзды помогают сопоставлять фонды внутри одной группы и одного дивизиона. Они не предсказывают будущую доходность.',
    };
    if (topic === 'risk' || topic === 'payout' || topic === 'returns' || topic === 'rating')
      return [d.name, simple[topic], d.url, 'Не является инвестиционной рекомендацией'].join('\n\n');
  }
  if (topics.length) return describeFundDetails(d, { subjects: topics });
  return [
    `${d.name}. Это фонд из группы «${d.group || 'группа не указана'}»; стратегия по данным карточки: ${d.strategy.value || 'не указана'}. Источник: ${d.url}`,
    `В раскрытом составе${d.holdings.asOf ? ` на ${d.holdings.asOf}` : ' на неизвестную дату'}: ${positions.length ? positions.join('; ') : disclosed.length ? 'подробности позиций приведены в карточке' : 'позиции не указаны'}; ${coverage}. ${positions.length ? 'Показаны не более трёх позиций. ' : ''}${technical ? 'Позиции с техническими названиями можно изучить в карточке. ' : ''}Источник: ${section('holdings')}`,
    `Фактические расходы: ${fee}, дата ${d.actualFeePercent.asOf || 'неизвестна'}. Условия покупки, продажи и внешние расходы нужно проверить отдельно. Источник: ${section('costs')}`,
    'Стоимость пая может снижаться, а прошлая доходность не гарантирует будущую. Полнота выплат и индивидуальные условия требуют отдельной проверки.',
    'Не является инвестиционной рекомендацией',
  ].join('\n\n');
}

// Ответ собирается из проверенных полей без свободных чисел и ссылок модели.
export function describeFundDetails(d: FundDetails, { subjects = [] }: { subjects?: Subject[] } = {}) {
  const text = (v: unknown) =>
    v == null
      ? 'нет данных'
      : typeof v === 'number' && Number.isFinite(v)
        ? v.toLocaleString('ru-RU', { maximumFractionDigits: 20 })
        : String(v);
  const fee =
    d.actualFeePercent.value == null ? 'нет данных' : `${d.actualFeePercent.value.toLocaleString('ru-RU')}% в год`;
  const minimum =
    d.minimumInvestmentRub.value == null ? 'нет данных' : `${d.minimumInvestmentRub.value.toLocaleString('ru-RU')} ₽`;
  const periods: Record<string, string> = {
    '1m': 'месяц',
    '3m': 'три месяца',
    '6m': 'полгода',
    '1y': 'год',
    '2y': 'два года',
    '3y': 'три года',
    '4y': 'четыре года',
    ytd: 'период с начала года',
  };
  const value = (f: { value: unknown; asOf: string | null }) => `${text(f.value)}; дата: ${f.asOf || 'неизвестна'}`;
  const pct = (v: number | boolean | null) =>
    typeof v !== 'number' ? 'нет данных' : `${(v * 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`;
  const section = (name: string) => fundSectionLinks(d).find((url) => url.endsWith(`#${name}`)) || d.url;
  const showPrices = subjects.includes('prices');
  const showFlows = subjects.includes('flows');
  const showRatings = subjects.includes('rating_history');
  const topics = Object.fromEntries(subjects.map((key) => [key, true]));
  if (Object.values(topics).some(Boolean) && !showPrices && !showFlows && !showRatings) {
    const focused = [d.name];
    if (topics.gold) {
      const matches = d.holdings.positions.filter((p) => /золот|gold/iu.test(p.name ?? ''));
      focused.push(
        matches.length
          ? 'В раскрытых позициях найдено упоминание золота: ' + matches.map((p) => p.name).join(', ') + '.'
          : 'В названиях раскрытых позиций золото не найдено. Это не доказывает его отсутствие в фонде.',
      );
    }
    if (topics.holdings || topics.gold)
      focused.push(
        `Состав на ${d.holdings.asOf || 'неизвестную дату'}; раскрыто: ${d.holdings.coveragePercent == null ? 'неизвестно' : `${d.holdings.coveragePercent}%`}. ${d.holdings.positions.length ? d.holdings.positions.map((p) => `${p.name || 'Название не раскрыто'}: ${p.weightPercent == null ? 'доля неизвестна' : `${p.weightPercent}%`}`).join('; ') : 'Позиции не раскрыты.'} Источник: ${section('holdings')}`,
      );
    if (topics.costs)
      focused.push(
        `Фактические расходы: ${fee}; дата: ${d.actualFeePercent.asOf || 'неизвестна'}. Предельные расходы: ${value(d.limitFeePercent)} (проценты в год). Вознаграждение УК: ${value(d.managementFeeTerms)}. Инфраструктура: ${value(d.infrastructureFeeTerms)}. Прочие расходы: ${value(d.otherExpenseTerms)}. Надбавка при приобретении пая: ${value(d.entryTerms)}. Скидка при погашении пая: ${value(d.exitTerms)}. Минимальная сумма: ${minimum}; дата неизвестна. Надбавка и скидка не определяют сроки продажи или все внешние расходы. Неизвестные налоги, брокерские расходы, канал покупки и срок владения требуют уточнения. Источник: ${section('costs')}`,
      );
    if (topics.payout) focused.push(describePayoutTerms(d));
    if (topics.risk) {
      const windows = d.analytics.value?.windows;
      focused.push(
        windows
          ? `Риск на ${d.analytics.asOf || 'неизвестную дату'}; бенчмарк: ${d.analytics.value?.benchmarkLabel || 'неизвестен'}. ${
              Object.entries(windows)
                .map(
                  ([months, w]) =>
                    `${months} мес.: волатильность ${pct(w.volatility)}, максимальная месячная просадка ${pct(w.max_drawdown)}${w.capm_caveat ? ', есть оговорка о применимости CAPM' : ''}`,
                )
                .join('; ') || 'Нет данных по окнам'
            }. Месячные данные не показывают внутримесячные просадки. Источник: ${section('analytics')}`
          : 'Показатели риска недоступны. Стоимость пая может снижаться.',
      );
    }
    if (topics.rating) {
      const latest = [...(d.ratings || [])].sort((a, b) => (b.asOf || '').localeCompare(a.asOf || ''))[0];
      focused.push(
        `Рейтинг: ${latest?.stars == null ? 'нет данных' : `${latest.stars} из 5; дата: ${latest.asOf || 'неизвестна'}; группа: ${latest.group || 'неизвестна'}; дивизион: ${latest.division === 'young' ? 'молодые фонды' : latest.division === 'main' ? 'основной' : 'неизвестен'}`}. Причина отсутствия рейтинга / статус: ${value(d.ratingStatus)}. Звёзды разных групп и дивизионов не составляют общий рейтинг. Источник: ${section('mrar')} Методология: https://finmayak.com/methodology`,
      );
    }
    if (topics.returns) {
      const byPeriod = [...d.returns].sort((a, b) => Number(b.period === '1y') - Number(a.period === '1y'));
      const payouts =
        d.returnsIncludePayouts === true
          ? 'Известные выплаты учтены.'
          : d.returnsIncludePayouts === false
            ? 'Выплаты не включены.'
            : 'Учёт выплат неизвестен.';
      if (!byPeriod.length) focused.push('Нет данных о доходности за доступные периоды.');
      else
        focused.push(
          byPeriod
            .map(
              (r) =>
                'Доходность за ' +
                (periods[r.period ?? ''] || r.period || 'неизвестный период') +
                ': ' +
                pct(r.fraction) +
                ' (' +
                (r.startDate || 'начало неизвестно') +
                ' — ' +
                (r.asOf || 'дата неизвестна') +
                ', источник цены: ' +
                (r.priceSource || 'неизвестен') +
                ')',
            )
            .join('\n'),
          payouts,
        );
      focused.push('Источник: ' + section('chart'));
    }
    return [
      ...focused,
      'Прошлая доходность не гарантирует будущую. Расходы фонда, уже включённые в результат, повторно не вычитаются.',
      'Не является инвестиционной рекомендацией',
    ].join('\n\n');
  }
  const lines = [
    d.name,
    `Стратегия: ${value(d.strategy)}. Бенчмарк правил: ${value(d.benchmark)}.`,
    d.latestNav
      ? `Последние данные СЧА и цены пая в блоке источника ${d.latestNav.upstreamSource || 'неизвестен'} на ${d.latestNav.asOf || 'неизвестную дату'}: СЧА ${d.latestNav.nav == null ? 'нет данных' : d.latestNav.nav.toLocaleString('ru-RU')} ₽; цена пая ${d.latestNav.unitPrice == null ? 'нет данных' : `${d.latestNav.unitPrice.toLocaleString('ru-RU')} ₽`}. Источник: ${d.url}`
      : 'Последние данные СЧА и цены пая недоступны.',
    `Записей в доступной истории цен: ${d.priceHistory?.length ?? 0}. Записи разных источников и повторяющиеся даты не объединяются; цена пая сама по себе не учитывает выплаты.`,
    ...(showPrices
      ? (d.priceHistory || []).map(
          (p) =>
            `Цена пая: ${p.price == null ? 'нет данных' : `${p.price.toLocaleString('ru-RU', { maximumFractionDigits: 6 })} ₽`}; СЧА: ${p.nav == null ? 'нет данных' : `${p.nav.toLocaleString('ru-RU')} ₽`}; дата: ${p.asOf || 'неизвестна'}; источник записи: ${p.upstreamSource || 'неизвестен'}.`,
        )
      : []),
    ...(showFlows
      ? d.flows?.length
        ? [
            `Приток и отток средств пайщиков по месяцам (покупки за вычетом погашений), ₽: ${d.flows.map((row) => `${row.month}: ${row.rub == null ? 'нет данных' : row.rub.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}`).join('; ')}. Это движение средств, а не доходность или показатель будущего результата. Источник: ${section('flows')}`,
          ]
        : ['Месячный приток и отток средств: нет данных.']
      : []),
    ...(showRatings
      ? d.ratings?.length
        ? [
            `История оценки: ${d.ratings.map((row) => `${row.asOf || 'дата неизвестна'}: ${row.stars == null ? 'нет оценки' : `${row.stars} из 5`}, группа: ${row.group || 'неизвестна'}, дивизион: ${row.division === 'young' ? 'молодые фонды' : row.division === 'main' ? 'основной' : 'неизвестен'}, источник цены: ${row.priceSource || 'неизвестен'}`).join('; ')}. Звёзды разных групп и дивизионов не составляют общий рейтинг. Источник: ${section('mrar')}`,
          ]
        : ['История оценки рейтинга недоступна или отсутствует.']
      : []),
    `Состав на ${d.holdings.asOf || 'неизвестную дату'}; раскрыто: ${d.holdings.coveragePercent == null ? 'неизвестно' : `${d.holdings.coveragePercent}%`}. Источник: ${section('holdings')}`,
    ...d.holdings.positions.map(
      (p) =>
        `${p.name || 'Название не раскрыто'}: ${p.weightPercent == null ? 'доля неизвестна' : `${p.weightPercent}%`}`,
    ),
    `Фактические расходы: ${fee}; дата: ${d.actualFeePercent.asOf || 'неизвестна'}. Предельные расходы: ${value(d.limitFeePercent)} (проценты в год). Источник: ${section('costs')}`,
    `Вознаграждение УК: ${value(d.managementFeeTerms)}. Инфраструктура: ${value(d.infrastructureFeeTerms)}. Прочие расходы: ${value(d.otherExpenseTerms)}.`,
    `Надбавка при приобретении пая: ${value(d.entryTerms)}. Скидка при погашении пая: ${value(d.exitTerms)}. Минимальная сумма: ${minimum}; дата неизвестна.`,
    describePayoutTerms(d),
    `Причина отсутствия рейтинга / статус: ${value(d.ratingStatus)}. Источник: ${section('mrar')} Методология: https://finmayak.com/methodology`,
    ...d.returns.map(
      (r) =>
        `Доходность за ${periods[r.period ?? ''] || r.period || 'неизвестный период'}: ${pct(r.fraction)}; ${r.startDate || 'начало неизвестно'} — ${r.asOf || 'дата неизвестна'}; источник цены: ${r.priceSource || 'неизвестен'}.`,
    ),
    `Месячных наблюдений: ${d.monthlySeries.length}${d.monthlySeries.length ? `, ${d.monthlySeries[0].month} — ${d.monthlySeries.at(-1)?.month}` : ''}. Пропуски не заполняются.`,
  ];
  if (d.analytics.value) {
    lines.push(
      `Риск на ${d.analytics.asOf || 'неизвестную дату'}; бенчмарк аналитики: ${d.analytics.value?.benchmarkLabel || 'неизвестен'}.`,
    );
    for (const [months, w] of Object.entries(d.analytics.value.windows))
      lines.push(
        `Окно ${months} мес: волатильность ${pct(w.volatility)}, максимальная месячная просадка ${pct(w.max_drawdown)}${w.capm_caveat ? '; на сайте есть оговорка о применимости CAPM' : ''}.`,
      );
  } else lines.push('Показатели риска недоступны.');
  return [
    ...lines,
    ...d.limitations,
    'Прошлая доходность не гарантирует будущую. Расходы фонда, уже включённые в результат, повторно не вычитаются; личные расходы и налоги требуют отдельных данных.',
    d.url,
    'Не является инвестиционной рекомендацией',
  ].join('\n\n');
}
