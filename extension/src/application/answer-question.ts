import { checkPreferenceEvidence, numericEvidence } from '../dialogue/preferences.ts';
import {
  asksCardTopic,
  moneyMarketExample,
  wantsExample,
  previousListIds,
  similarComparison,
  referencedPositions,
  resolvePositions,
  checkedQuestion,
  followupSize,
  simpleInvestmentAmount,
  isCombinedFundResearch,
  isAmbiguousFundOrdinal,
  isFundPageTopicQuestion,
} from '../dialogue/conversation.ts';
import { parseAnonymousHoldings, describeAnonymousHoldings } from '../domain/anonymous-holdings.ts';
import { studyAdvice, needsStudyFacts } from '../dialogue/study-advice.ts';
import { describeGuidance } from '../domain/category-rules.ts';
import { describeTool } from '../panel/answer-status.ts';
import { readSite } from '../browser/site-operation.ts';
import { describeComparison, describeComparisonRisk } from '../domain/comparison-result.ts';
import { fundIdFromUrl } from '../browser/site-context.ts';
import { fetchFundDetails } from '../browser/fund-details.ts';
import { resolveDetailsFund, describeFundDetails, describeSimpleFundDetails } from '../tools/fund-details-tool.ts';
import { fetchCatalog } from '../browser/catalog.ts';
import { nextStep, GROUPS } from '../dialogue/intent.ts';
import { similarFunds, alternativeQuery } from '../domain/comparison.ts';
import { lowerFeeAlternatives, searchTopic, topicMatches, queryFunds, describeFund } from '../domain/fund-query.ts';
import { fundLinks, fundSectionLinks } from '../panel/trusted-links.ts';
import { calculateConditionalCall } from '../tools/conditional-tool.ts';
import { validateHistoricalCall, validateHistoricalFund, describeHistoricalWindows } from '../tools/historical-tool.ts';
import { validateHistoricalPeriod, describeHistoricalPeriod } from '../tools/historical-period-tool.ts';
import { describeNamedComparison } from '../tools/named-comparison-tool.ts';
import { disclosedIssuerOverlap, describeIssuerOverlap } from '../domain/portfolio-overlap.ts';
import type { Fund, FundReference } from '../domain/fund';
import type { QuestionContext, Conditional } from './context';
import { compareForPreferences } from './compare-funds';
import { modelAnswer } from './model-answer';
const readCatalog = () => readSite(fetchCatalog);

export async function answerQuestion({
  question,
  messages,
  preferences,
  suggestionFunds,
  siteUrl,
  conditional,
  confirmed,
  pendingBefore,
  researchFollowup,
  pendingFundResearch,
  generator,
  setWork,
  requireSite,
}: QuestionContext) {
  let awaitingConfirmation = false;
  let pendingConditional: Conditional | null = null;
  let answer: string;
  let transient = false;
  let nextSuggestions: FundReference[] = [];
  let nextLinks: string[] = [];
  let fundDescriptions: string[] = [];
  let persistentContent: string | null = null;
  const previousTurns = messages.slice(0, -1);
  const turns = previousTurns
    .slice(-8)
    .filter((m) => !m.transient)
    .slice(-5)
    .map((m) => [m.role, m.content.slice(0, 160)]);
  const alternative = alternativeQuery(question);
  const positions = alternative === null ? referencedPositions(question, suggestionFunds) : [];
  const rejected = new Set(previousTurns.flatMap((m) => m.excludedIds || []));
  let excludedIds: number[] = [];
  const topic = searchTopic(question);
  const anonymous = parseAnonymousHoldings(question);
  const amount = simpleInvestmentAmount(question);
  let searchDone = false;
  let pending: string | null = null;
  async function inspect(selected: FundReference[], overlap = false) {
    setWork(describeTool('get_fund_details'));
    const details = await readSite((context) =>
      Promise.all(selected.map((f) => fetchFundDetails({ ...context, id: f.id }))),
    );
    nextSuggestions = selected;
    transient = true;
    nextLinks.push(...details.flatMap(fundSectionLinks));
    if (details.length === 1) return describeFundDetails(details[0], { question });
    setWork(describeTool(overlap ? 'compare_fund_holdings' : 'compare_named_funds'));
    if (overlap)
      return describeIssuerOverlap(disclosedIssuerOverlap(details)) + '\nНе является инвестиционной рекомендацией';
    const comparison = describeNamedComparison(details);
    fundDescriptions.push(...comparison.split('\n\n').slice(1, 1 + details.length));
    return comparison;
  }
  const previousMessage = previousTurns.at(-1);
  const amountConfirmed =
    previousMessage?.role === 'assistant' &&
    previousMessage.confirmAmount === true &&
    /^(?:да|верно|точно|именно|всё верно|все верно)[!. ]*$/iu.test(question);
  let confirmAmount = false,
    offerExamples = false;
  const listIds = previousListIds(question, previousTurns, rejected);
  if (listIds) {
    if (!listIds.length) answer = 'В обсуждении не осталось списка фондов. Какие фонды найти?';
    else {
      setWork(describeTool('get_funds'));
      nextSuggestions = resolvePositions(listIds, await readCatalog());
      transient = true;
      answer = [
        'Обновил данные по прежнему списку. Исключённые фонды не показываю.',
        ...nextSuggestions.map(describeFund),
        'Не является инвестиционной рекомендацией',
      ].join('\n\n');
    }
  } else if (moneyMarketExample(question, previousMessage)) {
    setWork(describeTool('get_funds'));
    const examples = (await readCatalog()).filter(
      (f) => !rejected.has(f.id) && [GROUPS.money_rub, GROUPS.money_cny].includes(f.group ?? ''),
    );
    nextSuggestions = queryFunds(examples, {}).funds.slice(0, 3);
    transient = true;
    answer = nextSuggestions.length
      ? [
          'Примеры фондов денежного рынка по алфавиту. Обратите внимание на валюту и расходы.',
          ...nextSuggestions.map(describeFund),
          'Не является инвестиционной рекомендацией',
        ].join('\n\n')
      : 'В каталоге не нашлось примеров фондов денежного рынка.';
  } else if (wantsExample(question, previousMessage, preferences)) {
    offerExamples = true;
    answer =
      'Например, у фондов денежного рынка можно сравнить валюту активов и расходы. Стоимость пая может снизиться, страхования вкладов нет. Это пример для знакомства. Показать фонды денежного рынка?';
  } else if (amountConfirmed) {
    // Подтверждение относится к единственной сумме в предыдущем вопросе.
    preferences = checkPreferenceEvidence({ amount: 100000, currency: 'RUB' }, previousMessage.content, preferences);
    pending = nextStep(preferences);
    answer = 'Рассмотрим 100 000 ₽. ' + (pending || describeGuidance(preferences).text);
  } else if (
    /(?<![а-яё])сотк[ауи](?![а-яё])/iu.test(question) &&
    /лежит|есть|деньг|влож|пристро|накоп|свободн/iu.test(question) &&
    !/[0-9]|земл|участ|доллар|евро|юан|фонд|процент|потер|риск/iu.test(question)
  ) {
    confirmAmount = true;
    answer = 'Под «соткой» вы имеете в виду 100 тысяч рублей?';
  } else if (
    positions.length &&
    /не (?:хочу|подходит|нравится)|исключи|убери|отбрось/iu.test(question) &&
    !/сравн|замен|почему/iu.test(question)
  ) {
    excludedIds = positions;
    nextSuggestions = suggestionFunds.filter((f) => !positions.includes(f.id));
    transient = true;
    answer =
      'Исключил из обсуждения: ' +
      suggestionFunds
        .filter((f) => positions.includes(f.id))
        .map((f) => f.name)
        .join(', ') +
      '.';
    if (/покаж|найди|предлож|посмотр/iu.test(question)) {
      setWork(describeTool('get_funds'));
      const catalog = await readCatalog();
      const current = resolvePositions(
        suggestionFunds.map((f) => f.id),
        catalog,
      );
      const group = current[0].group;
      if (group && current.every((f) => f.group === group)) {
        const seen = new Set([...rejected, ...current.map((f) => f.id)]);
        const others = queryFunds(
          catalog.filter((f) => !seen.has(f.id)),
          { group },
        ).funds.slice(0, 3);
        if (others.length) {
          nextSuggestions = others;
          answer +=
            '\n\n' +
            [
              'Другие фонды той же группы по названию. Состав и риск могут различаться.',
              ...others.map(describeFund),
              'Не является инвестиционной рекомендацией',
            ].join('\n\n');
        } else answer += ' Других фондов этой группы в каталоге не нашёл.';
      } else answer += ' В какой группе искать другие варианты?';
    }
    if (nextSuggestions.length && nextSuggestions.every((f) => suggestionFunds.includes(f)))
      answer += '\nОстались в списке: ' + nextSuggestions.map((f) => f.name).join(', ') + '.';
  } else if (positions.length) {
    setWork(describeTool('get_funds'));
    const selected = resolvePositions(positions, await readCatalog());
    const prefix =
      selected.length > 1 && /хуже|лучше/iu.test(question)
        ? 'Порядок в списке не определяет, какой фонд лучше. Вот чем они отличаются.\n\n'
        : '';
    answer = prefix + (await inspect(selected, /пересеч|общих эмитент|совпад/iu.test(question)));
  } else if (
    suggestionFunds.length &&
    /деш[её]в|поменьше|пониже|меньше|ниже/iu.test(question) &&
    /похож|аналог|другие|ещ[её]|подешевле|подешёвле/iu.test(question) &&
    !/[a-z0-9]|цен[ауые]|па[яй]|доход|риск|(?<![а-яё])не\s/iu.test(question)
  ) {
    setWork(describeTool('get_funds'));
    const cheaper = lowerFeeAlternatives(
      (await readCatalog()).filter((f) => !rejected.has(f.id)),
      suggestionFunds,
    );
    transient = true;
    if (!cheaper?.length) nextSuggestions = suggestionFunds;
    if (!cheaper)
      answer = 'Для сравнения расходов нужна одна группа и известные расходы каждого фонда. С каким фондом сравнить?';
    else if (!cheaper.length)
      answer = 'В этой группе не нашёл фондов с подтверждёнными расходами ниже, чем у всех показанных.';
    else {
      searchDone = true;
      nextSuggestions = cheaper.slice(0, 3);
      answer = [
        'Если под «дешевле» вы имеете в виду фактические расходы, у этих фондов из той же группы они ниже, чем у всех показанных ранее. Даты расходов неизвестны.',
        ...nextSuggestions.map(describeFund),
        'Не является инвестиционной рекомендацией',
      ].join('\n\n');
    }
  } else if (topic && alternative === null) {
    setWork(describeTool('get_funds'));
    const matches = queryFunds(
      topicMatches(
        (await readCatalog()).filter((f) => !rejected.has(f.id)),
        topic,
      ),
    ).funds;
    nextSuggestions = matches.slice(0, 3);
    transient = searchDone = true;
    answer = matches.length
      ? [
          'По теме «' +
            topic.label +
            '» в названиях и метках стратегий найдено фондов: ' +
            matches.length +
            '. Показываю первые по названию. Состав нужно проверить отдельно.',
          ...nextSuggestions.map(describeFund),
          'Не является инвестиционной рекомендацией',
        ].join('\n\n')
      : 'В названиях фондов совпадений по теме «' +
        topic.label +
        '» не нашлось. Знаете название управляющей компании или тикер?';
  } else if (conditional) {
    setWork(describeTool('calculate_conditional'));
    answer = calculateConditionalCall(conditional.params, `${conditional.question}\n${question}`);
  } else if (confirmed) {
    ({ answer, transient, nextSuggestions, nextLinks } = await compareForPreferences({
      preferences,
      generator,
      requireSite,
      setWork,
      rejected,
    }));
  } else if (
    /^\s*как\s+в\s+прошлом\s+менялись\s+бы\s+\d+(?:[.,]\d+)?\s*(?:тысяч[а-яё]*|тыс\.?|млн\.?)\s*(?:руб(?:лей|ля|ль)?\.?)?\s+за\s+(?:\d+|один|два|две|три|четыре|пять|шесть|десять|двенадцать)\s+(?:месяц(?:а|ев)?|год(?:а)?|лет)\s*[?!.,]*\s*$/iu.test(
      question,
    )
  ) {
    const id = fundIdFromUrl(siteUrl) || (suggestionFunds.length === 1 ? suggestionFunds[0].id : null);
    const amounts = [...numericEvidence(question, 'money')],
      periods = [...numericEvidence(question, 'months')];
    if (!id || amounts.length !== 1 || periods.length !== 1)
      answer = 'Уточните фонд, сумму и длительность исторического периода.';
    else {
      transient = true;
      answer = await readSite(async (context) => {
        setWork(describeTool('get_funds'));
        const catalog = await fetchCatalog(context);
        const fund = catalog.find((item) => item.id === id);
        if (!fund) return 'Фонд не найден в свежем каталоге. Уточните его название или тикер.';
        const params = { query: fund.ticker || fund.name, amount: amounts[0], months: periods[0] };
        validateHistoricalCall(params, question);
        validateHistoricalFund(fund, params.query, question, { siteUrl, contextFunds: suggestionFunds });
        setWork(describeTool('get_fund_details'));
        const details = await fetchFundDetails({ ...context, id });
        setWork(describeTool('historical_windows'));
        nextSuggestions = [fund];
        const assumption = /руб|₽|\bRUB\b/iu.test(question)
          ? ''
          : 'Для примера считаю сумму в рублях. Если вы имели в виду другую валюту, уточните её.\n\n';
        return assumption + describeHistoricalWindows(details, params.amount, params.months);
      });
    }
  } else if (/^\s*объясни(?:те)?\s+этот\s+фонд(?:\s+простыми\s+словами)?\s*[.!?]*\s*$/iu.test(question)) {
    const id = fundIdFromUrl(siteUrl) || (suggestionFunds.length === 1 ? suggestionFunds[0].id : null);
    if (!id) answer = 'Уточните, какой фонд имеется в виду: откройте его страницу или назовите тикер.';
    else {
      transient = true;
      answer = await readSite(async (context) => {
        setWork(describeTool('get_funds'));
        const catalog = await fetchCatalog(context);
        const fund = catalog.find((item) => item.id === id);
        if (!fund) return 'Фонд не найден в свежем каталоге. Уточните его название или тикер.';
        setWork(describeTool('get_fund_details'));
        const details = await fetchFundDetails({ ...context, id });
        nextSuggestions = [fund];
        nextLinks = fundSectionLinks(details);
        return describeSimpleFundDetails(details);
      });
    }
  } else if (researchFollowup) {
    const match = /^\s*(?:для\s+)?([A-Z]{2,6})\s+с\s+(\d{4}-(?:0[1-9]|1[0-2]))\s+по\s+(\d{4}-(?:0[1-9]|1[0-2]))/iu.exec(
      question,
    );
    const original = pendingBefore;
    if (!original || !match) throw new Error('Уточните тикер фонда и месяцы исторического расчёта.');
    const amounts = [...numericEvidence(original, 'money')];
    if (amounts.length !== 1) throw new Error('Уточните сумму исторического расчёта.');
    const params = { query: match[1].toUpperCase(), amount: amounts[0], from_month: match[2], to_month: match[3] };
    const evidence = `${original}\n${question}`;
    validateHistoricalPeriod(params, evidence);
    transient = true;
    answer = await readSite(async (context) => {
      setWork(describeTool('get_funds'));
      const catalog = await fetchCatalog(context);
      const resolution = resolveDetailsFund(catalog, params.query);
      if (!resolution.fund) return resolution.message;
      validateHistoricalFund(resolution.fund, params.query, evidence, { siteUrl, contextFunds: suggestionFunds });
      setWork(describeTool('get_fund_details'));
      const details = await fetchFundDetails({ ...context, id: resolution.fund.id });
      setWork(describeTool('calculate_historical_period'));
      nextSuggestions = [resolution.fund];
      const assumption = /руб|₽|\bRUB\b/iu.test(original)
        ? ''
        : 'Для примера считаю сумму в рублях. Если вы имели в виду другую валюту, уточните её.\n\n';
      return assumption + describeHistoricalPeriod(details, params.amount, params.from_month, params.to_month);
    });
    if (nextSuggestions.length) {
      pendingFundResearch = null;
      persistentContent =
        'Исторический расчёт выполнен. Его показатели не сохраняются; запросите расчёт ещё раз, чтобы получить свежие данные.';
    } else {
      persistentContent = 'Не удалось однозначно определить фонд. Уточните тикер и месяцы ещё раз.';
    }
  } else if (alternative !== null || similarComparison(question) || isCombinedFundResearch(question)) {
    const historicalRequest = isCombinedFundResearch(question);
    const referenceId = historicalRequest
      ? fundIdFromUrl(siteUrl) || (suggestionFunds.length === 1 ? suggestionFunds[0].id : null)
      : suggestionFunds.length === 1
        ? suggestionFunds[0].id
        : suggestionFunds.length === 0
          ? fundIdFromUrl(siteUrl)
          : null;
    if (!alternative && !referenceId)
      answer = 'Уточните, с каким фондом искать похожие: назовите один фонд или откройте его разбор.';
    else {
      setWork(describeTool('get_funds'));
      const catalog = await readCatalog();
      const resolution = alternative ? resolveDetailsFund(catalog, alternative) : null;
      const reference = resolution ? resolution.fund : catalog.find((fund) => fund.id === referenceId);
      transient = true;
      const comparison = similarFunds(
        catalog.filter((f) => !rejected.has(f.id)),
        reference,
      );
      if (!reference) answer = resolution?.message || 'Фонд больше не найден в каталоге. Уточните тикер.';
      else if (comparison.funds.length < 2)
        answer =
          'В той же группе недостаточно фондов с сопоставимыми данными на одну дату. Можно открыть каталог и изучить доступные варианты.';
      else {
        const selected = comparison.funds;
        answer = `Альтернативы для ${reference.name} из группы «${comparison.group}». Состав и риск могут отличаться.\n\n${describeComparison({ comparison, selected, alphabetical: true })}`;
        nextSuggestions = selected;
        transient = true;
        setWork(describeTool('get_fund_details'));
        const risks = await readSite(async (context) => {
          const results = await Promise.allSettled(
            selected.map((fund) => fetchFundDetails({ ...context, id: fund.id })),
          );
          await context.ensureSite();
          return results.map((result, index) =>
            result.status === 'fulfilled'
              ? result.value
              : {
                  id: selected[index].id,
                  name: selected[index].name,
                  url: selected[index].url,
                  analytics: { value: null },
                },
          );
        });
        answer += `\n\n${describeComparisonRisk(risks)}`;
        nextLinks = risks.flatMap(fundSectionLinks);
      }
    }
    if (historicalRequest) {
      persistentContent =
        'Исторический расчёт пока не выполнен: укажите тикер фонда и начальный и конечный месяцы. Например: «для LQDT с 2025-01 по 2025-12».';
      pendingFundResearch = question;
      answer += `\n\n${persistentContent}`;
    }
  } else if (
    isFundPageTopicQuestion(question) ||
    (asksCardTopic(question) && (fundIdFromUrl(siteUrl) || suggestionFunds.length === 1))
  ) {
    const single = suggestionFunds.length === 1 ? suggestionFunds[0] : null;
    const id = fundIdFromUrl(siteUrl) || (single && fundIdFromUrl(single.url) === single.id ? single.id : null);
    if (!id) answer = 'Уточните фонд: напишите его название или тикер, либо откройте его страницу на ФинМаяке.';
    else {
      transient = true;
      answer = await readSite(async (context) => {
        setWork(describeTool('get_funds'));
        const catalog = await fetchCatalog(context);
        const fund = catalog.find((item) => item.id === id);
        if (!fund) return 'Фонд не найден в свежем каталоге. Уточните его название или тикер.';
        setWork(describeTool('get_fund_details'));
        const details = await fetchFundDetails({ ...context, id });
        nextSuggestions = [fund];
        nextLinks = fundSectionLinks(details);
        const description = describeFundDetails(details, { question });
        if (description.startsWith(`${details.name}\n`)) fundDescriptions.push(description);
        return description;
      });
    }
  } else if (isAmbiguousFundOrdinal(question)) {
    answer = 'Уточните, какой фонд вы имеете в виду: напишите его название или тикер.';
    nextSuggestions = suggestionFunds;
  } else if (/^\s*(?:а\s+)?если\s+деньги\s+понадобятся\s+раньше\s*[?!.,]*\s*$/iu.test(question)) {
    answer =
      'Тогда важно проверить условия продажи и срок расчётов: у фондов они могут различаться, а стоимость пая может снижаться. Через сколько времени деньги могут понадобиться?';
    nextSuggestions = suggestionFunds;
  } else if (anonymous) {
    answer = describeAnonymousHoldings(anonymous);
  } else if (
    /^\s*чем\s+(?:можно\s+|мне\s+)?дополнить\s*[?!.,]*\s*$/iu.test(question) &&
    parseAnonymousHoldings(messages.filter((message) => message.role === 'user').at(-2)?.content ?? '') &&
    messages
      .filter((message) => message.role === 'assistant')
      .at(-1)
      ?.content.startsWith('Сообщены суммы двух вложений без названий фондов.')
  ) {
    answer =
      'Чтобы обсудить дополнение портфеля, уточните названия или тикеры обоих фондов и валюту каждого вложения. Без состава фондов нельзя оценить пересечения или делать вывод о диверсификации. Не является инвестиционной рекомендацией';
  } else if (amount !== null) {
    preferences = checkPreferenceEvidence({ amount, currency: 'RUB' }, question, preferences);
    pending = nextStep(preferences);
    answer = pending
      ? 'Рассмотрим ' + amount.toLocaleString('ru-RU') + ' ₽. ' + pending
      : describeGuidance(preferences).text;
  } else if (
    /^\s*(?:(?:что\s+бы\s+ты|что\s+ты|что\s+вы|что\s+бы\s+вы)\s+посоветовал(?:и)?|почему\s+(?:ты\s+советуешь\s+)?этот(?:\s+фонд)?)\s*[?!.,]*\s*$/iu.test(
      question,
    )
  ) {
    const last = messages.filter((message) => message.role === 'assistant').at(-1)?.content || '';
    const afterComparison =
      /^(?:Сравнение внутри группы на |Для начала изучения среди показанных|Фонды относятся к одной указанной группе:|Группы фондов различаются или не указаны:)/u.test(
        last,
      );
    let candidates: Fund[] = [];
    const needsFacts = needsStudyFacts(preferences);
    if (afterComparison && suggestionFunds.length >= 2 && suggestionFunds.length <= 3 && needsFacts) {
      setWork(describeTool('get_funds'));
      const catalog = await readCatalog();
      candidates = suggestionFunds
        .map((fund) => catalog.find((item) => item.id === fund.id))
        .filter((f) => f !== undefined);
      if (candidates.length !== suggestionFunds.length) candidates = [];
      transient = true;
    }
    const advice = studyAdvice(candidates, preferences);
    answer = advice.text;
    nextSuggestions = afterComparison && !needsFacts ? suggestionFunds : candidates;
  } else {
    ({
      answer,
      transient,
      nextSuggestions,
      nextLinks,
      preferences,
      pending,
      searchDone,
      pendingConditional,
      awaitingConfirmation,
      fundDescriptions,
    } = await modelAnswer({
      preferences,
      generator,
      requireSite,
      setWork,
      rejected,
      question,
      siteUrl,
      suggestionFunds,
      previousTurns,
      turns,
    }));
  }
  if (pending || (searchDone && nextSuggestions.length && !fundDescriptions.length)) {
    await requireSite();
    setWork(describeTool('think'));
    try {
      const review = await generator([], {
        review: {
          question,
          turns,
          pending,
          count: nextSuggestions.length,
          available: nextSuggestions
            .slice(0, 3)
            .map((f) => ({ fee: Number.isFinite(f.actualFeePercent), annual: Number.isFinite(f.return1y) })),
        },
      });
      await requireSite();
      if (pending && review.action === 'ask')
        answer = answer.replace(pending, checkedQuestion(review.question, pending));
      const count = followupSize(review.action, question, nextSuggestions.length);
      if (!count && searchDone && /сравн|сопостав|отлич|разниц|пересеч/iu.test(question)) {
        answer +=
          nextSuggestions.length < 2
            ? '\n\nДля сравнения нужен ещё один фонд. С каким сравнить?'
            : '\n\nПока показал только результаты поиска. Какие из них сравнить?';
      }
      if (count) {
        const selected = nextSuggestions.slice(0, count);
        const displayed = nextSuggestions;
        const extra = await inspect(selected, review.action === 'overlap');
        nextSuggestions = displayed;
        answer += '\n\n' + extra;
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Подготовка ответа остановлена')) throw error;
      await requireSite();
      if (searchDone)
        answer += '\n\nНе удалось завершить дополнительную проверку. Результаты поиска сохранены в этом ответе.';
    }
  }
  await requireSite();
  setWork(describeTool('prepare'));
  if (nextSuggestions.length || transient || pending || confirmed) suggestionFunds = nextSuggestions;
  const reply = {
    role: 'assistant' as const,
    content: answer,
    verified: true,
    offerExamples,
    confirmAmount,
    asked: pending,
    excludedIds,
    transient,
    persistentContent,
    funds: transient ? nextSuggestions : [],
    fundDescriptions: transient ? fundDescriptions : [],
    links: [
      ...fundLinks(nextSuggestions),
      ...nextLinks,
      'https://finmayak.com/learn',
      'https://finmayak.com/learn/vyplaty',
      'https://finmayak.com/methodology',
    ],
  };
  return { reply, preferences, suggestionFunds, pendingConditional, pendingFundResearch, awaitingConfirmation };
}
