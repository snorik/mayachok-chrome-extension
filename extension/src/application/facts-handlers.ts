import { research as runResearch, comparisonReport, siteTools } from './research-agent';
import { describeTool } from '../panel/answer-status.ts';
import { readSite } from '../browser/site-operation.ts';
import {
  resolveDetailsFund,
  resolveMentionedFund,
  describeFundDetails,
  describeSimpleFundDetails,
} from '../tools/fund-details-tool.ts';
import { fundLinks, fundSectionLinks } from '../panel/trusted-links.ts';
import { validateHistoricalCall, validateHistoricalFund, describeHistoricalWindows } from '../tools/historical-tool.ts';
import { validateHistoricalPeriod, describeHistoricalPeriod } from '../tools/historical-period-tool.ts';
import { validateMarketCall, fetchMarket, describeMarket } from '../tools/market-tool.ts';
import { validatePayoutSearch, searchPayoutTerms, describePayoutSearch } from '../tools/payout-search.ts';
import { validateGroupsCall, fetchFundGroups, describeFundGroups } from '../tools/groups-tool.ts';
import { resolveCompany, fetchCompany, describeCompany } from '../tools/company-tool.ts';
import { validateNamedComparison, validateOverlapCall } from '../tools/named-comparison-tool.ts';
import type { FundReference } from '../domain/fund';
import type { Input, ByName, Observation } from './tool-handler';
export async function handleCompareNamedFunds(
  { context, agent }: Input,
  call: ByName['compare_named_funds' | 'compare_fund_holdings'],
): Promise<Observation> {
  const { setWork, requireSite, rejected, question } = context;
  const queries =
    call.name === 'compare_fund_holdings'
      ? validateOverlapCall(call.params, question)
      : validateNamedComparison(call.params, question);
  const operation = call.name === 'compare_fund_holdings' ? 'overlap' : 'compare';
  const result = await runResearch({ operation, queries }, siteTools(requireSite, setWork, agent), rejected, agent);
  if (!result.details) return { answer: result.message ?? 'Уточните названия фондов.', transient: true };
  setWork(describeTool(call.name));
  const report = comparisonReport(
    result.details,
    operation,
    context.settings ?? {},
    context.turn.kind === 'route' ? context.turn : undefined,
  );
  return {
    answer: report.body,
    focusId: report.focusId,
    transient: true,
    nextSuggestions: result.funds,
    nextLinks: result.details.flatMap(fundSectionLinks),
    fundDescriptions: report.cards,
  };
}
export async function handleGetCompanyDetails(
  { context, agent }: Input,
  call: ByName['get_company_details'],
): Promise<Observation> {
  const { setWork, question } = context;
  let answer: string | undefined;
  let transient = false;
  let nextSuggestions: FundReference[] = [];
  let nextLinks: string[] = [];
  setWork(describeTool('get_funds'));
  const found = await readSite(async (context) => {
    const catalog = await agent.evidence.catalog(context);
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
  return { answer, transient, nextSuggestions, nextLinks };
}
export async function handleGetFundGroups({ context }: Input, call: ByName['get_fund_groups']): Promise<Observation> {
  const { setWork, question } = context;
  let answer: string | undefined;
  let transient = false;
  let nextLinks: string[] = [];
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
  return { answer, transient, nextLinks };
}
export async function handleSearchPayoutTerms(
  { context, agent }: Input,
  call: ByName['search_payout_terms'],
): Promise<Observation> {
  const { setWork, question } = context;
  let answer: string | undefined;
  let transient = false;
  let nextSuggestions: FundReference[] = [];
  let nextLinks: string[] = [];
  validatePayoutSearch(call.params, question);
  setWork(describeTool('get_funds'));
  const found = await readSite(async (context) => {
    const catalog = await agent.evidence.catalog(context);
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
  return { answer, transient, nextSuggestions, nextLinks };
}
export async function handleGetMarketSummary(
  { context }: Input,
  call: ByName['get_market_summary'],
): Promise<Observation> {
  const { setWork, question } = context;
  let answer: string | undefined;
  let transient = false;
  let nextLinks: string[] = [];
  validateMarketCall(call.params, question);
  setWork(describeTool('get_market_summary'));
  const market = await readSite(fetchMarket);
  answer = describeMarket(market, call.params.topic);
  nextLinks = [market.url];
  transient = true;
  return { answer, transient, nextLinks };
}
export async function handleHistory(
  { context, agent }: Input,
  call: ByName['calculate_historical_period' | 'historical_windows'],
): Promise<Observation> {
  const { question, setWork, siteUrl, suggestionFunds } = context;
  if (call.name === 'historical_windows') validateHistoricalCall(call.params, question);
  else validateHistoricalPeriod(call.params, question);
  return readSite(async (site) => {
    setWork(describeTool('get_funds'));
    const catalog = await agent.evidence.catalog(site);
    const resolution = resolveDetailsFund(catalog, call.params.query);
    if (!resolution.fund) return { answer: resolution.message, transient: true };
    validateHistoricalFund(resolution.fund, call.params.query, question, { siteUrl, contextFunds: suggestionFunds });
    setWork(describeTool('get_fund_details'));
    const details = await agent.evidence.details({ ...site, id: resolution.fund.id });
    setWork(describeTool(call.name));
    const answer =
      call.name === 'historical_windows'
        ? describeHistoricalWindows(details, call.params.amount, call.params.months)
        : describeHistoricalPeriod(details, call.params.amount, call.params.from_month, call.params.to_month);
    return { answer, transient: true, nextSuggestions: [resolution.fund] };
  });
}
export async function handleGetFundDetails(
  { context, agent }: Input,
  call: ByName['get_fund_details'],
): Promise<Observation> {
  const { setWork, question, siteUrl, suggestionFunds, turn: inputTurn } = context;
  setWork(describeTool('get_funds'));
  return readSite(async (context) => {
    const catalog = await agent.evidence.catalog(context);
    const resolution = resolveMentionedFund(catalog, call.params.query, question, {
      siteUrl,
      contextFunds: suggestionFunds,
    });
    if (!resolution.fund) {
      const answer = resolution.message;
      if (!resolution.candidates?.length) return { answer, transient: true };
      return {
        answer,
        pending: answer,
        detailsQuestion: question,
        transient: true,
        nextSuggestions: resolution.candidates,
      };
    }
    setWork(describeTool('get_fund_details'));
    const details = await agent.evidence.details({ ...context, id: resolution.fund.id });
    const route = inputTurn.kind === 'route' ? inputTurn : undefined;
    const description = route?.simple
      ? describeSimpleFundDetails(details, route.topics)
      : describeFundDetails(details, { subjects: route?.topics });
    return {
      answer: description,
      transient: true,
      nextSuggestions: [resolution.fund],
      nextLinks: fundSectionLinks(details),
      fundDescriptions: description.startsWith(details.name + '\n') ? [description] : [],
    };
  });
}
