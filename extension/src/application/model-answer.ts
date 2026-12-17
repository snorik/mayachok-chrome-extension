import { tools } from '../tools/registry.ts';
import { cashFlow, allocation } from '../tools/local-tools.ts';
import { research } from '../tools/research.ts';
import { checkPreferenceEvidence } from '../dialogue/preferences.ts';
import { dialoguePrompt } from '../dialogue/conversation.ts';
import { portfolioGuidance } from '../dialogue/portfolio-guidance.ts';
import { describeClarifications } from '../dialogue/clarifications.ts';
import { routeCategories, describeGuidance } from '../domain/category-rules.ts';
import { describeTool, UNKNOWN_TOOL_ANSWER } from '../panel/answer-status.ts';
import { readSite } from '../browser/site-operation.ts';
import { fundIdFromUrl } from '../browser/site-context.ts';
import { fetchFundDetails } from '../browser/fund-details.ts';
import {
  resolveDetailsFund,
  resolveMentionedFund,
  describeFundDetails,
  describeSimpleFundDetails,
} from '../tools/fund-details-tool.ts';
import { fetchCatalog } from '../browser/catalog.ts';
import { isRiskQuestion, checkedAnswer, LIMIT_TEXT } from '../domain/risk.ts';
import { parseToolCalls, calledName, nextStep, GROUPS, withoutThinking } from '../dialogue/intent.ts';
import { compareFunds } from '../domain/comparison.ts';
import { approximateNames, queryFunds, describeFund, checkFundQueryEvidence } from '../domain/fund-query.ts';
import { holdingAllocation } from '../domain/calculations.ts';
import { fundLinks, fundSectionLinks } from '../panel/trusted-links.ts';
import { calculateConditionalCall } from '../tools/conditional-tool.ts';
import { validateHistoricalCall, validateHistoricalFund, describeHistoricalWindows } from '../tools/historical-tool.ts';
import { validateHistoricalPeriod, describeHistoricalPeriod } from '../tools/historical-period-tool.ts';
import { calculateSequenceCall } from '../tools/sequence-tool.ts';
import { calculateExpensesCall } from '../tools/expenses-tool.ts';
import { validateMarketCall, fetchMarket, describeMarket } from '../tools/market-tool.ts';
import { validatePayoutSearch, searchPayoutTerms, describePayoutSearch } from '../tools/payout-search.ts';
import { validateGroupsCall, fetchFundGroups, describeFundGroups } from '../tools/groups-tool.ts';
import { resolveCompany, fetchCompany, describeCompany } from '../tools/company-tool.ts';
import {
  validateNamedComparison,
  validateOverlapCall,
  describeNamedComparison,
} from '../tools/named-comparison-tool.ts';
import { capabilities } from '../dialogue/conversation';
import { searchKnowledge } from '../tools/research';
import { explainFundTerm } from '../tools/education-tool.ts';
import { disclosedIssuerOverlap, describeIssuerOverlap } from '../domain/portfolio-overlap.ts';
import type { Fund, FundReference } from '../domain/fund';
import type { QuestionContext, ChatMessage, Conditional } from './context';
export async function modelAnswer({
  preferences,
  generator,
  requireSite,
  setWork,
  rejected,
  question,
  siteUrl,
  suggestionFunds,
  previousTurns,
}: Pick<
  QuestionContext,
  'preferences' | 'generator' | 'requireSite' | 'setWork' | 'question' | 'siteUrl' | 'suggestionFunds'
> & { rejected: Set<number>; previousTurns: ChatMessage[] }) {
  const readCatalog = () => readSite(fetchCatalog);
  let awaitingConfirmation = false;
  let pendingConditional: Conditional | null = null;
  let answer: string | undefined;
  let transient = false;
  let nextSuggestions: FundReference[] = [];
  let nextLinks: string[] = [];
  let fundDescriptions: string[] = [];
  let searchDone = false;
  let pending: string | null = null;
  const pendingQuestion = nextStep(preferences);
  const previousAssistant = previousTurns.filter((m) => m.role === 'assistant').at(-1);
  let pageFund: Fund | null = null;
  const activeFundId = fundIdFromUrl(siteUrl);
  if (
    activeFundId &&
    (/(?<![а-яё])(?:этот|этого|этому|этом|эта|эту|него|нему|ней|нём|нем)(?![а-яё])/iu.test(question) ||
      /истори|в\s+прошлом|раньше\s+менял/iu.test(question))
  ) {
    setWork(describeTool('get_funds'));
    const catalog = await readCatalog();
    pageFund = catalog.find((f) => f.id === activeFundId) || null;
  }
  const prompt = [
    {
      role: 'user',
      content: dialoguePrompt(previousTurns, question, {
        conditions: preferences,
        lastQuestion: pendingQuestion && previousAssistant?.asked === pendingQuestion ? pendingQuestion : '',
        pageFund: pageFund && { name: pageFund.name, ticker: pageFund.ticker, isin: pageFund.isin },
        previousFundsCount: suggestionFunds.length,
        previousFunds: suggestionFunds.slice(0, 3).map((f) => ({ name: f.name, ticker: f.ticker, isin: f.isin })),
      }),
    },
  ];
  await requireSite();
  const result = await generator(prompt, {
    tools,
    max_new_tokens: 512,
    do_sample: false,
    tokenizer_encode_kwargs: { enable_thinking: false },
  });
  await requireSite();
  const text = result?.[0]?.generated_text?.at(-1)?.content ?? '';
  let calls: (import('../dialogue/intent').ToolCall | null)[];
  try {
    calls = parseToolCalls(text);
  } catch {
    calls = [null];
  }
  // Проверяем все явно названные объекты до выполнения первого шага.
  for (const call of calls) {
    if (call?.name === 'compare_named_funds') validateNamedComparison(call.params, question);
    if (call?.name === 'compare_fund_holdings') validateOverlapCall(call.params, question);
    if (
      call?.name === 'get_fund_details' ||
      call?.name === 'historical_windows' ||
      call?.name === 'calculate_historical_period'
    ) {
      const query = call.params.query.trim().toLowerCase();
      const named = question.toLowerCase().includes(query);
      const contextual =
        pageFund && [pageFund.name, pageFund.ticker, pageFund.isin].some((value) => value?.toLowerCase() === query);
      if (!query || (!named && !contextual)) throw new Error('Уточните, какой фонд имеется в виду.');
    }
  }
  const replies: string[] = [],
    combinedFunds: FundReference[] = [],
    combinedLinks: string[] = [];
  let action: import('../dialogue/state').Action | undefined;
  let anyTransient = false;
  for (const call of calls) {
    answer = undefined;
    nextSuggestions = [];
    nextLinks = [];
    transient = false;
    if (call) setWork(describeTool(call.name));
    if (call?.name === 'cash_flow') {
      answer = cashFlow(question);
    } else if (call?.name === 'holding_allocation') {
      answer = allocation(question, preferences.holdings);
    } else if (call?.name === 'get_assistant_capabilities') {
      ({ answer, pending } = capabilities(previousAssistant?.asked === pendingQuestion ? pendingQuestion : null));
    } else if (call?.name === 'search_knowledge') {
      const report = await readSite((ctx) => searchKnowledge(ctx, question));
      answer = report.answer;
      nextLinks = report.links;
      transient = true;
    } else if (call?.name === 'research_site') {
      const report = await readSite((ctx) => research(ctx, question));
      answer = report.answer;
      nextLinks = report.links;
      transient = true;
    } else if (call?.name === 'explain_fund_term') {
      setWork(describeTool('explain_fund_term'));
      answer = explainFundTerm(call.params, question, true);
      nextLinks = [...answer.matchAll(/https:\/\/finmayak\.com\/learn\/[a-z0-9-]+/g)].map((match) => match[0]);
    } else if (call?.name === 'compare_named_funds' || call?.name === 'compare_fund_holdings') {
      const queries =
        call.name === 'compare_fund_holdings'
          ? validateOverlapCall(call.params, question)
          : validateNamedComparison(call.params, question);
      const result = await readSite(async (context) => {
        setWork(describeTool('get_funds'));
        const catalog = await fetchCatalog(context);
        const selected: Fund[] = [];
        for (const query of queries) {
          const resolution = resolveDetailsFund(catalog, query);
          if (!resolution.fund) return { message: resolution.message };
          if (selected.some((fund) => fund.id === resolution.fund.id))
            return { message: 'Уточните названия: они указывают на один и тот же фонд.' };
          selected.push(resolution.fund);
        }
        setWork(describeTool('get_fund_details'));
        const details = await Promise.all(selected.map((fund) => fetchFundDetails({ ...context, id: fund.id })));
        setWork(describeTool(call.name));
        return { selected, details };
      });
      if (!result.details) answer = result.message;
      else {
        answer =
          call.name === 'compare_fund_holdings'
            ? `${describeIssuerOverlap(disclosedIssuerOverlap(result.details))}\nНе является инвестиционной рекомендацией`
            : describeNamedComparison(result.details);
        if (call.name === 'compare_named_funds')
          fundDescriptions.push(...answer.split('\n\n').slice(1, 1 + result.details.length));
        nextSuggestions = result.selected;
      }
      transient = true;
    } else if (call?.name === 'get_company_details') {
      setWork(describeTool('get_funds'));
      const found = await readSite(async (context) => {
        const catalog = await fetchCatalog(context);
        const resolution = resolveCompany(catalog, call.params.query, question);
        if (!resolution.company) return resolution;
        setWork(describeTool('get_company_details'));
        return { company: await fetchCompany({ ...context, id: resolution.company.id }) };
      });
      if (!found.company) answer = found.message;
      else {
        answer = describeCompany(found.company);
        nextSuggestions = found.company.funds;
        nextLinks = [found.company.url];
      }
      transient = true;
    } else if (call?.name === 'get_fund_groups') {
      validateGroupsCall(call.params, question);
      setWork(describeTool('get_fund_groups'));
      const groups = await readSite(fetchFundGroups);
      answer = describeFundGroups(groups);
      nextLinks = [
        groups.url,
        ...groups.categories
          .flatMap((category) => [category.url, ...category.children.map((child) => child.url)])
          .filter((url): url is string => !!url),
      ];
      transient = true;
    } else if (call?.name === 'calculate_historical_period') {
      validateHistoricalPeriod(call.params, question);
      transient = true;
      answer = await readSite(async (context) => {
        setWork(describeTool('get_funds'));
        const catalog = await fetchCatalog(context);
        const resolution = resolveDetailsFund(catalog, call.params.query);
        if (!resolution.fund) return resolution.message;
        validateHistoricalFund(resolution.fund, call.params.query, question, {
          siteUrl,
          contextFunds: suggestionFunds,
        });
        setWork(describeTool('get_fund_details'));
        const details = await fetchFundDetails({ ...context, id: resolution.fund.id });
        setWork(describeTool('calculate_historical_period'));
        nextSuggestions = [resolution.fund];
        return describeHistoricalPeriod(details, call.params.amount, call.params.from_month, call.params.to_month);
      });
    } else if (call?.name === 'search_payout_terms') {
      validatePayoutSearch(call.params, question);
      setWork(describeTool('get_funds'));
      const found = await readSite(async (context) => {
        const catalog = await fetchCatalog(context);
        setWork(describeTool('search_payout_terms'));
        return searchPayoutTerms(context, catalog, call.params.query);
      });
      answer = describePayoutSearch(found);
      nextSuggestions = found.scheduled.map(({ id, name, url, actualFeePercent }) => ({
        id,
        name,
        url,
        actualFeePercent: actualFeePercent.value,
      }));
      nextLinks = [...fundLinks(found.checked), 'https://finmayak.com/funds'];
      transient = true;
    } else if (call?.name === 'get_market_summary') {
      validateMarketCall(call.params, question);
      setWork(describeTool('get_market_summary'));
      const market = await readSite(fetchMarket);
      answer = describeMarket(market, call.params.topic);
      nextLinks = [market.url];
      transient = true;
    } else if (call?.name === 'calculate_external_expenses') {
      setWork(describeTool('calculate_external_expenses'));
      answer = calculateExpensesCall(call.params, question);
    } else if (call?.name === 'calculate_sequence') {
      setWork(describeTool('calculate_sequence'));
      answer = calculateSequenceCall(call.params, question);
    } else if (call?.name === 'historical_windows') {
      validateHistoricalCall(call.params, question);
      transient = true;
      answer = await readSite(async (context) => {
        setWork(describeTool('get_funds'));
        const catalog = await fetchCatalog(context);
        const resolution = resolveDetailsFund(catalog, call.params.query);
        if (!resolution.fund) return resolution.message;
        validateHistoricalFund(resolution.fund, call.params.query, question, {
          siteUrl,
          contextFunds: suggestionFunds,
        });
        setWork(describeTool('get_fund_details'));
        const details = await fetchFundDetails({ ...context, id: resolution.fund.id });
        setWork(describeTool('historical_windows'));
        nextSuggestions = [resolution.fund];
        return describeHistoricalWindows(details, call.params.amount, call.params.months);
      });
    } else if (call?.name === 'calculate_conditional') {
      setWork(describeTool('calculate_conditional'));
      try {
        answer = calculateConditionalCall(call.params, question);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('Уточните')) throw error;
        pendingConditional = { params: call.params, question };
        answer = error.message;
      }
    } else if (call?.name === 'get_fund_details') {
      transient = true;
      setWork(describeTool('get_funds'));
      answer = await readSite(async (context) => {
        const catalog = await fetchCatalog(context);
        const resolution = resolveMentionedFund(catalog, call.params.query, question, {
          siteUrl,
          contextFunds: suggestionFunds,
        });
        if (!resolution.fund) return resolution.message;
        setWork(describeTool('get_fund_details'));
        const details = await fetchFundDetails({ ...context, id: resolution.fund.id });
        nextSuggestions = [resolution.fund];
        nextLinks = fundSectionLinks(details);
        const description = /^\s*объясни(?:те)?\s+[A-Z]{2,6}\s*[.!?]*\s*$/iu.test(question)
          ? describeSimpleFundDetails(details)
          : describeFundDetails(details, { question });
        if (description.startsWith(`${details.name}\n`)) fundDescriptions.push(description);
        return description;
      });
    } else if (call?.name === 'get_funds') {
      if (
        !Object.keys(call.params).length &&
        /куда\s+(?:мне\s+)?(?:влож|инвест)|как\s+(?:мне\s+)?(?:влож|инвест)/iu.test(question)
      ) {
        answer = pending = nextStep(preferences) || 'Какие фонды вы хотите изучить?';
      } else {
        const broadMoney =
          !call.params.group_name &&
          ['money_rub', 'money_cny'].includes(call.params.group ?? '') &&
          /денежн[а-яё]*\s+рын/iu.test(question) &&
          !/руб|₽|юан|\b(?:RUB|CNY)\b/iu.test(question);
        const evidenceParams = broadMoney
          ? Object.fromEntries(Object.entries(call.params).filter(([key]) => key !== 'group'))
          : call.params;
        checkFundQueryEvidence(evidenceParams, question);
        setWork(describeTool('get_funds'));
        const catalog = await readCatalog();
        transient = true;
        const group = call.params.group ? GROUPS[call.params.group] : call.params.group_name || null;
        const eligible = catalog.filter((f) => !rejected.has(f.id));
        const searchCatalog = broadMoney
          ? eligible.filter((fund) => [GROUPS.money_rub, GROUPS.money_cny].includes(fund.group ?? ''))
          : eligible;
        const result = queryFunds(searchCatalog, {
          group: broadMoney ? null : group,
          query: call.params.query,
          sort: call.params.sort,
        });
        if (!result.funds.length) {
          const close =
            call.params.query && !call.params.sort
              ? approximateNames(
                  searchCatalog.filter((f) => broadMoney || !group || f.group === group),
                  call.params.query,
                )
              : [];
          nextSuggestions = close.slice(0, 3);
          answer = close.length
            ? [
                'Точного совпадения нет. Вы имели в виду один из этих фондов?',
                ...nextSuggestions.map((f) => f.name + '\n' + f.url),
              ].join('\n\n')
            : 'По этим условиям совпадений в каталоге нет. Какой критерий можно изменить?';
        } else {
          const sortLabels: Record<string, string> = {
            return_1y_desc: 'доходность за год',
            return_2y_desc: 'доходность за два года',
            return_3y_desc: 'доходность за три года',
            return_4y_desc: 'доходность за четыре года',
            fee_asc: 'фактические расходы',
            nav_desc: 'СЧА',
          };
          const basis =
            result.sort === 'name'
              ? 'Порядок по названию, это не рейтинг.'
              : `Сортировка: ${sortLabels[result.sort]}; учтены ${result.funds.length} из ${result.matched} найденных фондов${result.asOf ? ` с одинаковой датой доходности ${result.asOf}` : ' с доступным показателем'}. Сортировка не означает прогноз или рекомендацию.`;
          const count = result.funds.length;
          const displayed = /(?<![а-яё])(?:все|весь)(?![а-яё])|полный\s+список/iu.test(question)
            ? result.funds
            : result.funds.slice(0, 3);
          const noun = { zero: 'фондов', two: 'фонда', one: 'фонд', few: 'фонда', many: 'фондов', other: 'фонда' }[
            new Intl.PluralRules('ru').select(count)
          ];
          const intro = `Актуальный каталог ФинМаяка${broadMoney ? ', фонды денежного рынка в разных валютах' : group ? `, группа: ${group}` : ''}. Найдено ${count} ${noun}.${displayed.length < count ? ` Для начала показываю ${displayed.length}; остальные можно изучить в каталоге.` : ''} ${basis} Прошлая доходность не гарантирует будущую, стоимость пая может снижаться. Даты СЧА и расходов не подтверждены.\nНе является инвестиционной рекомендацией`;
          answer = [intro, ...displayed.map(describeFund)].join('\n\n');
          nextSuggestions = displayed;
          searchDone = true;
        }
      }
    } else if (call?.name === 'update_preferences') {
      preferences = checkPreferenceEvidence(call.params, question, preferences);
      let catalog: Fund[] | null = null;
      let holdingsMessage: string | null = null;
      const resolvedHoldings: Fund[] = [];
      if (preferences.holdings?.length) {
        setWork(describeTool('get_funds'));
        catalog = await readCatalog();
        for (const holding of preferences.holdings) {
          const resolution = resolveDetailsFund(catalog, holding.query);
          if (!resolution.fund) {
            holdingsMessage = `Для имеющегося фонда «${holding.query}» нужно уточнение. ${resolution.message}`;
            break;
          }
          if (resolvedHoldings.some((f) => f.id === resolution.fund.id)) {
            holdingsMessage = 'Уточните вложения: два названия указывают на один фонд.';
            break;
          }
          resolvedHoldings.push(resolution.fund);
        }
      }
      if (holdingsMessage) {
        answer = holdingsMessage;
        transient = true;
      } else {
        const route = routeCategories(preferences);
        if (route.status === 'explore' && route.groups.length === 1) {
          setWork(describeTool('get_funds'));
          catalog ||= await readCatalog();
        }
        const guidance = describeGuidance(
          preferences,
          (catalog || []).filter((f) => !rejected.has(f.id)),
        );
        answer = guidance.text;
        if (guidance.route.status === 'clarify' && !preferences.holdings?.length && calls.length === 1) {
          pending = guidance.route.question;
          answer = pending;
        }
        nextSuggestions = guidance.funds;
        const portfolioIdea = portfolioGuidance(resolvedHoldings, preferences);
        if (portfolioIdea) {
          answer += `\n\n${portfolioIdea}`;
          nextLinks.push(...fundLinks(resolvedHoldings), 'https://finmayak.com/groups');
        }
        if (preferences.holdings?.length) {
          const allocation = holdingAllocation(preferences.holdings);
          if (allocation.total !== null) {
            const fmt = (number: number) => number.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
            answer += `\n\nСообщённые вложения: ${fmt(allocation.total)} ${allocation.currency}. ${allocation.rows.map((row) => `${row.name}: ${fmt(row.amount)} ${allocation.currency} (${fmt(row.percent)}%)`).join('; ')}. Округление долей — до двух знаков. ${allocation.limitation}`;
          } else {
            const rows = allocation.rows
              .map(
                (row) =>
                  `${row.name}: ${row.amount == null ? 'сумма неизвестна' : `${row.amount.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${row.currency || '(валюта неизвестна)'}`}`,
              )
              .join('; ');
            answer += `\n\nСообщённые вложения: ${rows}. ${allocation.limitation} Это не данные брокерского счёта.`;
          }
        }
        if (resolvedHoldings.length >= 2 && Object.hasOwn(call.params, 'holdings')) {
          setWork(describeTool('get_fund_details'));
          try {
            const details = await readSite(async (context) => {
              const rows = [];
              for (const fund of resolvedHoldings) rows.push(await fetchFundDetails({ ...context, id: fund.id }));
              return rows;
            });
            answer += `\n\n${describeIssuerOverlap(disclosedIssuerOverlap(details))}`;
            nextSuggestions = [
              ...new Map([...nextSuggestions, ...resolvedHoldings].map((fund) => [fund.id, fund])).values(),
            ];
            transient = true;
          } catch {
            await requireSite();
            answer += '\n\nНе удалось получить свежие составы фондов, поэтому пересечения не проверены.';
          }
        }
        transient = Boolean(catalog);
        if (
          guidance.comparable &&
          preferences.risk === 'accept' &&
          !preferences.hard_loss_limit &&
          compareFunds(
            (catalog || []).filter((f) => !rejected.has(f.id)),
            route.groups[0],
          ).funds.length >= 2
        ) {
          awaitingConfirmation = true;
          answer +=
            '\n\nЕсли хотите сравнить несколько фондов этой группы на общую дату, ответьте «да». Можно вместо этого задать другой вопрос.';
        }
      }
    } else {
      const name = calledName(text);
      if (name && !tools.some((t) => t.function.name === name)) {
        // Неизвестный инструмент не выполняется: нейтральный статус без его имени и проверенный ответ.
        setWork(describeTool(name));
        answer = UNKNOWN_TOOL_ANSWER;
      } else if (isRiskQuestion(question)) answer = checkedAnswer(question, text);
      else if (/(?<![а-яё])сча(?![а-яё])/iu.test(question))
        answer =
          'СЧА — стоимость чистых активов всего фонда, а стоимость пая — одной доли. Большая СЧА сама по себе не доказывает более высокую доходность или меньший риск. Источник: https://finmayak.com/learn';
      else if (/влож|инвест|фонд|доход|руб|деньг|капитал|накоплен/i.test(question))
        answer = pending = nextStep(preferences) || 'Какие фонды вы хотите изучить?';
      else {
        const conversational = result?.[0]?.conversational === true && withoutThinking(text)?.trim();
        answer =
          conversational && conversational.length <= 2000 && !/[<>]/.test(conversational) ? conversational : LIMIT_TEXT;
      }
    }
    if (typeof answer !== 'string' || !answer)
      throw new Error('Уточните запрос: действие не вернуло проверенный результат.');
    if (
      call?.name === 'calculate_conditional' ||
      call?.name === 'calculate_sequence' ||
      call?.name === 'calculate_external_expenses'
    )
      action = pendingConditional ? 'clarify' : 'calculate';
    if (nextSuggestions.length)
      action =
        call?.name === 'compare_named_funds'
          ? 'compare'
          : call?.name === 'compare_fund_holdings'
            ? 'overlap'
            : call?.name === 'get_fund_details'
              ? 'details'
              : call?.name === 'historical_windows' || call?.name === 'calculate_historical_period'
                ? 'calculate'
                : 'search';
    replies.push(answer);
    combinedFunds.push(...nextSuggestions);
    combinedLinks.push(...nextLinks);
    anyTransient ||= transient;
  }
  answer = replies.join('\n\n');
  const clarification = describeClarifications(result?.[0]?.clarifications, question);
  if (clarification) answer += `\n\n${clarification}`;
  nextSuggestions = [...new Map(combinedFunds.map((fund) => [fund.id, fund])).values()];
  nextLinks = [...new Set(combinedLinks)];
  transient = anyTransient;
  return {
    action,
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
  };
}
