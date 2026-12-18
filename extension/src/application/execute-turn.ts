import { checkPlan, contextId, instruction, planScope, planTool } from '../dialogue/fund-plan';
import { advance, emptyDialogue, type Action } from '../dialogue/state';
import { checkPreferenceEvidence, numericEvidence } from '../dialogue/preferences.ts';
import {
  dialogueHelp,
  clarificationReply,
  asksCardTopic,
  moneyMarketExample,
  wantsExample,
  similarComparison,
  dialoguePrompt,
  resolvePositions,
  followupSize,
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
import { searchKnowledge } from '../tools/research';
import { type Turn } from '../dialogue/turn';
import { nextField, legacyField, questions, type Field } from '../dialogue/preferences';
import { modelAnswer } from './model-answer';
const readCatalog = () => readSite(fetchCatalog);

export async function executeTurn(
  {
    dialogue,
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
  }: QuestionContext,
  turn: Turn,
) {
  suggestionFunds = dialogue?.list ?? suggestionFunds;
  const previous = dialogue ?? {
    ...emptyDialogue(),
    list: suggestionFunds,
    excluded: messages.flatMap((m) => m.excludedIds ?? []),
  };
  let action: Action | undefined;
  let objects: number[] | undefined;
  let awaitingConfirmation = false;
  const calculation: { pending: Conditional | null } = { pending: null };
  let answer = '';
  let explainedTopic: string | undefined;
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
  const last = previousTurns.at(-1);
  const awaiting = previous.awaiting === undefined ? legacyField(last?.asked ?? previous.pending) : previous.awaiting;
  const help =
    turn.kind === 'route' ? dialogueHelp(question, awaiting, preferences, previousTurns.at(-2)?.content) : null;
  const requestedCount = turn.kind === 'selection' && turn.count ? turn.count : previous.requestedCount;
  let field: Field | null = null;
  let selection = false;
  const scope = planScope(question, previous);
  question = scope.question;
  const alternative = alternativeQuery(question);
  const topic = searchTopic(question);
  const contextualId = contextId(question, previous, siteUrl);
  const rejected = new Set(previous.excluded);
  let excludedIds: number[] = [];
  const explicit = /[a-z]{2,}/iu.test(question);
  const dependentSearch =
    /найд|подбер|покаж/iu.test(question) &&
    /перв[а-яё]*\s+(?:два|двух|2)/iu.test(question) &&
    !similarComparison(question);
  const needsPlan =
    !dependentSearch &&
    (!explicit || alternative !== null) &&
    !researchFollowup &&
    !conditional &&
    !confirmed &&
    (scope.contextual ||
      topic ||
      alternative !== null ||
      asksCardTopic(question) ||
      isFundPageTopicQuestion(question) ||
      similarComparison(question) ||
      isCombinedFundResearch(question));
  let decision;
  if (turn.kind === 'route' && !help && scope.blocked) decision = checkPlan('', question, previous, siteUrl);
  else if (turn.kind === 'route' && !help && needsPlan) {
    await requireSite();
    setWork(describeTool('plan'));
    const response = await generator(
      [
        { role: 'system', content: instruction },
        {
          role: 'user',
          content: dialoguePrompt(previousTurns, question, {
            conditions: preferences,
            lastQuestion: previous.pending,
            previousFundsCount: previous.list.length,
            previousFunds: previous.list.slice(0, 3).map(({ name, ticker, isin }) => ({ name, ticker, isin })),
            focus: previous.focus?.name,
            lastAction: previous.last?.type,
            pageId: fundIdFromUrl(siteUrl),
          }),
        },
      ],
      { tools: [planTool], max_new_tokens: 384, do_sample: false, tokenizer_encode_kwargs: { enable_thinking: false } },
    );
    await requireSite();
    decision = checkPlan(response[0]?.generated_text?.at(-1)?.content ?? '', question, previous, siteUrl);
  }
  const positions = decision?.ids ?? [];
  const kind = decision?.kind;
  const anonymous = parseAnonymousHoldings(question);

  let searchDone = false;
  let pending: string | null = null;
  async function inspect(selected: FundReference[], overlap = false) {
    setWork(describeTool('get_fund_details'));
    const details = await readSite((context) =>
      Promise.all(selected.map((f) => fetchFundDetails({ ...context, id: f.id }))),
    );
    action = selected.length === 1 ? 'details' : overlap ? 'overlap' : 'compare';
    objects = selected.map((f) => f.id);
    nextSuggestions = selected;
    transient = true;
    nextLinks.push(...details.flatMap(fundSectionLinks));
    if (details.length === 1) {
      const description = /^\s*объясни(?:те)?\s+этот\s+фонд(?:\s+простыми\s+словами)?\s*[.!?]*\s*$/iu.test(question)
        ? describeSimpleFundDetails(details[0])
        : describeFundDetails(details[0], { question });
      fundDescriptions.push(description);
      return description;
    }
    setWork(describeTool(overlap ? 'compare_fund_holdings' : 'compare_named_funds'));
    if (overlap)
      return describeIssuerOverlap(disclosedIssuerOverlap(details)) + '\nНе является инвестиционной рекомендацией';
    const comparison = describeNamedComparison(details);
    fundDescriptions.push(...comparison.split('\n\n').slice(1, 1 + details.length));
    return comparison;
  }
  async function executePlan() {
    const result = await modelAnswer({
      turn,
      awaiting,
      requestedCount,
      preferences,
      generator,
      requireSite,
      setWork,
      rejected,
      question,
      siteUrl: contextualId ? 'https://finmayak.com/funds/' + contextualId : null,
      suggestionFunds: previous.focus ? [previous.focus] : suggestionFunds,
      previousTurns,
    });
    ({
      field,
      selection,
      action,
      answer,
      explainedTopic,
      transient,
      nextSuggestions,
      nextLinks,
      preferences,
      pending,
      searchDone,
      pendingConditional: calculation.pending,
      awaitingConfirmation,
      fundDescriptions,
    } = result);
  }
  const previousMessage = previousTurns.at(-1);
  const amountConfirmed =
    previousMessage?.role === 'assistant' &&
    previousMessage.confirmAmount === true &&
    /^(?:да|верно|точно|именно|всё верно|все верно)[!. ]*$/iu.test(question);
  let confirmAmount = false,
    offerExamples = false;
  const listIds = kind === 'list' ? previous.list.map((f) => f.id).filter((id) => !rejected.has(id)) : null;
  if (turn.kind === 'chat' || turn.kind === 'units') {
    answer = turn.answer;
    if (turn.kind === 'units') {
      pending = answer;
      field = turn.field;
      selection = true;
    }
  } else if (help) {
    if (help.pending) field = awaiting;
    ({ answer, pending } = help);
  } else if (turn.kind === 'selection') {
    await executePlan();
  } else if (kind === 'search_knowledge') {
    setWork(describeTool('search_knowledge'));
    const report = await readSite((ctx) => searchKnowledge(ctx, question));
    answer = report.answer;
    nextLinks = report.links;
    transient = true;
  } else if (decision?.message) {
    answer = pending = decision.message;
  } else if (listIds) {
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
  } else if (wantsExample(question, previousMessage, preferences, awaiting)) {
    offerExamples = true;
    answer =
      'Например, у фондов денежного рынка можно сравнить валюту активов и расходы. Стоимость пая может снизиться, страхования вкладов нет. Это пример для знакомства. Показать фонды денежного рынка?';
  } else if (amountConfirmed) {
    // Подтверждение относится к единственной сумме в предыдущем вопросе.
    preferences = checkPreferenceEvidence({ amount: 100000, currency: 'RUB' }, previousMessage.content, preferences);
    field = nextField(preferences);
    selection = true;
    pending = nextStep(preferences);
    answer = 'Рассмотрим 100 000 ₽. ' + (pending || describeGuidance(preferences).text);
  } else if (
    /(?<![а-яё])сотк[ауи](?![а-яё])/iu.test(question) &&
    /лежит|есть|деньг|влож|пристро|накоп|свободн/iu.test(question) &&
    !/[0-9]|земл|участ|доллар|евро|юан|фонд|процент|потер|риск/iu.test(question)
  ) {
    confirmAmount = true;
    answer = 'Под «соткой» вы имеете в виду 100 тысяч рублей?';
  } else if (kind === 'exclude') {
    const catalog = await readCatalog();
    const current = resolvePositions(
      previous.list.map((f) => f.id),
      catalog,
    );
    action = 'exclude';
    excludedIds = positions;
    nextSuggestions = current.filter((f) => !positions.includes(f.id));
    transient = true;
    answer =
      'Исключил из обсуждения: ' +
      current
        .filter((f) => positions.includes(f.id))
        .map((f) => f.name)
        .join(', ') +
      '.';
    if (/покаж|найди|предлож|посмотр/iu.test(question)) {
      setWork(describeTool('get_funds'));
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
    if (nextSuggestions.length && nextSuggestions.every((f) => current.some((item) => item.id === f.id)))
      answer += '\nОстались в списке: ' + nextSuggestions.map((f) => f.name).join(', ') + '.';
  } else if (kind === 'details' || kind === 'compare' || kind === 'overlap') {
    setWork(describeTool('get_funds'));
    const catalog = await readCatalog();
    const selected = positions.every((id) => catalog.some((f) => f.id === id))
      ? resolvePositions(positions, catalog)
      : [];
    if (!selected.length) answer = pending = 'Фонда больше нет в каталоге. Какой другой фонд разобрать?';
    else {
      const prefix =
        selected.length > 1 && /хуже|лучше/iu.test(question)
          ? 'Порядок в списке не определяет, какой фонд лучше. Вот чем они отличаются.\n\n'
          : '';
      answer = prefix + (await inspect(selected, kind === 'overlap'));
    }
  } else if (
    kind === 'cheaper' &&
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
  } else if (kind === 'search' && topic && alternative === null) {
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
    action = 'compare';
    ({ answer, transient, nextSuggestions, nextLinks } = await compareForPreferences({
      preferences,
      generator,
      requireSite,
      setWork,
      rejected,
    }));
  } else if (kind === 'calculate') {
    const id = positions[0];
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
        validateHistoricalFund(fund, params.query, question, { contextFunds: [fund] });
        setWork(describeTool('get_fund_details'));
        const details = await fetchFundDetails({ ...context, id });
        setWork(describeTool('historical_windows'));
        action = 'calculate';
        nextSuggestions = [fund];
        const assumption = /руб|₽|\bRUB\b/iu.test(question)
          ? ''
          : 'Для примера считаю сумму в рублях. Если вы имели в виду другую валюту, уточните её.\n\n';
        return assumption + describeHistoricalWindows(details, params.amount, params.months);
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
      action = 'calculate';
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
  } else if (kind === 'similar') {
    const historicalRequest = isCombinedFundResearch(question);
    const referenceId = positions[0] ?? contextualId;
    if (!alternative && !referenceId)
      answer = 'Уточните, с каким фондом искать похожие: назовите один фонд или откройте его разбор.';
    else {
      setWork(describeTool('get_funds'));
      const catalog = await readCatalog();
      const resolution =
        alternative && !/страниц|открыт|перв|втор|трет/iu.test(question)
          ? resolveDetailsFund(catalog, alternative)
          : null;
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
        action = 'compare';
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
  } else if (decision) {
    answer = pending = 'Уточните, что вы хотите сделать с фондами?';
  } else if (isAmbiguousFundOrdinal(question)) {
    answer = 'Уточните, какой фонд вы имеете в виду: напишите его название или тикер.';
    action = 'clarify';
  } else if (/^\s*(?:а\s+)?если\s+деньги\s+понадобятся\s+раньше\s*[?!.,]*\s*$/iu.test(question)) {
    answer =
      'Тогда важно проверить условия продажи и срок расчётов: у фондов они могут различаться, а стоимость пая может снижаться. Через сколько времени деньги могут понадобиться?';
    action = 'clarify';
  } else if (anonymous) {
    action = 'anonymous';
    answer = describeAnonymousHoldings(anonymous);
  } else if (
    /^\s*чем\s+(?:можно\s+|мне\s+)?дополнить\s*[?!.,]*\s*$/iu.test(question) &&
    previous.last?.type === 'anonymous'
  ) {
    answer =
      'Чтобы обсудить дополнение портфеля, уточните названия или тикеры обоих фондов и валюту каждого вложения. Без состава фондов нельзя оценить пересечения или делать вывод о диверсификации. Не является инвестиционной рекомендацией';
  } else if (
    /^\s*(?:(?:что\s+бы\s+ты|что\s+ты|что\s+вы|что\s+бы\s+вы)\s+посоветовал(?:и)?|почему\s+(?:ты\s+советуешь\s+)?этот(?:\s+фонд)?)\s*[?!.,]*\s*$/iu.test(
      question,
    )
  ) {
    const afterComparison = previous.last?.type === 'compare';
    if (afterComparison) {
      const ids = previous.last?.ids ?? [];
      suggestionFunds = ids.flatMap((id) => previous.list.filter((f) => f.id === id));
      if (suggestionFunds.length !== ids.length) suggestionFunds = [];
      action = 'compare';
      objects = ids;
    }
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
    try {
      await executePlan();
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !/^Уточните(?: запрос:| сведения для запрошенного действия|, какой термин)/u.test(error.message)
      )
        throw error;
      await requireSite();
      if (awaiting && previous.intent === 'selection') {
        field = awaiting;
        selection = true;
        answer = pending = questions[field];
      } else {
        setWork(describeTool('clarify'));
        const review = await generator([], {
          review: { recovery: true, turns, question, pending: error.message, count: 0, available: [] },
        });
        await requireSite();
        answer = clarificationReply(review.action === 'ask' ? review.question : undefined, turns);
        pending = answer.endsWith('?') ? answer : null;
      }
    }
  }
  if (
    !pending &&
    searchDone &&
    nextSuggestions.length &&
    !fundDescriptions.length &&
    /сравн|отлич|сопостав|разниц|пересеч|состав|внутри|расход|услови|разбер|подроб|риск/iu.test(question)
  ) {
    await requireSite();
    setWork(describeTool('review'));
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
  if (confirmAmount || offerExamples || calculation.pending) pending = answer;
  if (pendingFundResearch && persistentContent) pending = persistentContent;
  action ??= pending
    ? 'clarify'
    : nextSuggestions.length === 1 && !searchDone
      ? 'details'
      : nextSuggestions.length
        ? 'search'
        : 'chat';
  dialogue = advance(previous, action, nextSuggestions, excludedIds, pending, objects);
  dialogue.awaiting = field;
  if (!selection && previous.intent === 'selection' && action === 'chat' && !pending && !nextSuggestions.length)
    dialogue.awaiting = awaiting;
  if (turn.kind === 'units') dialogue.unitValue = turn.value;
  if (turn.kind === 'chat' && turn.intro) dialogue.intent = 'intro';
  else if (selection || field || (previous.intent === 'selection' && action === 'chat')) dialogue.intent = 'selection';
  if (dialogue.intent === 'selection' && requestedCount && !nextSuggestions.length)
    dialogue.requestedCount = requestedCount;
  suggestionFunds = dialogue.list;
  const reply = {
    role: 'assistant' as const,
    content: answer,
    verified: true,
    explainedTopic,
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
  return {
    dialogue,
    reply,
    preferences,
    suggestionFunds,
    pendingConditional: calculation.pending,
    pendingFundResearch,
    awaitingConfirmation,
  };
}
