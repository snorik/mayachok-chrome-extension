import {
  handleCompareNamedFunds,
  handleGetCompanyDetails,
  handleGetFundGroups,
  handleSearchPayoutTerms,
  handleGetMarketSummary,
  handleHistory,
  handleGetFundDetails,
} from './facts-handlers';
import { handleGetFunds, handleGuidance } from './guidance-handlers';

import { tools } from '../tools/registry.ts';
import { cashFlow, allocation } from '../tools/local-tools.ts';
import { research } from '../tools/research.ts';

import { nextField, type Field } from '../dialogue/preferences.ts';

import { describeTool, UNKNOWN_TOOL_ANSWER } from '../panel/answer-status.ts';
import { readSite } from '../browser/site-operation.ts';

import { isRiskQuestion, checkedAnswer, LIMIT_TEXT } from '../domain/risk.ts';
import { calledName, nextStep, withoutThinking } from '../dialogue/intent.ts';

import { calculateConditionalCall } from '../tools/conditional-tool.ts';

import { calculateSequenceCall } from '../tools/sequence-tool.ts';
import { calculateExpensesCall } from '../tools/expenses-tool.ts';

import { capabilities } from '../dialogue/conversation';
import { searchKnowledge } from '../tools/research';
import { explainFundTerm } from '../tools/education-tool.ts';

import type { FundReference } from '../domain/fund';
import type { Conditional } from './context';
import type { planTurn, TurnContext } from './plan-turn';
type Plan = Awaited<ReturnType<typeof planTurn>>;
type Call = Plan['calls'][number];

import type { Agent } from './agent';
import type { Action } from '../dialogue/state';

type Name = NonNullable<Call>['name'];
export type ByName = { [K in Name]: Extract<NonNullable<Call>, { name: K }> };
export type Input = { context: TurnContext; plan: Plan; agent: Agent };
export interface Observation {
  answer: string;
  explainedTopic?: string;
  field?: Field | null;
  detailsQuestion?: string;
  pending?: string | null;
  transient?: boolean;
  nextSuggestions?: FundReference[];
  nextLinks?: string[];
  fundDescriptions?: string[];
  searchDone?: boolean;
  awaitingConfirmation?: boolean;
  pendingConditional?: Conditional | null;
}
export type Handlers = { [K in Name]: (input: Input, call: ByName[K]) => Promise<Observation> };

async function handleCashFlow({ context }: Input) {
  return { answer: cashFlow(context.question) };
}
async function handleHoldingAllocation({ context, plan }: Input) {
  return { answer: allocation(context.question, plan.preferences.holdings) };
}
async function handleGetAssistantCapabilities({ context, plan }: Input) {
  return { ...capabilities(plan.pendingQuestion), field: context.awaiting };
}
async function handleSearchKnowledge({ context }: Input) {
  const report = await readSite((ctx) => searchKnowledge(ctx, context.question));
  return { answer: report.answer, nextLinks: report.links, transient: true };
}
async function handleResearchSite({ context }: Input) {
  const report = await readSite((ctx) => research(ctx, context.question));
  return { answer: report.answer, nextLinks: report.links, transient: true };
}
async function handleExplainFundTerm(
  { context, plan }: Input,
  call: ByName['explain_fund_term'],
): Promise<Observation> {
  const { question, previousTurns } = context;
  const { calls, previousAssistant, clarificationTopic } = plan;
  let explainedTopic: string | undefined;
  let answer: string | undefined;
  let nextLinks: string[] = [];
  const sameTopic = previousAssistant?.explainedTopic === call.params.topic;
  const afterClarification = clarificationTopic === call.params.topic;
  answer = explainFundTerm(
    call.params,
    question,
    true,
    afterClarification || (sameTopic && context.settings?.experience === 'beginner')
      ? 'example'
      : sameTopic || context.settings?.experience === 'beginner' || context.settings?.detail === 'brief'
        ? 'simple'
        : 'text',
  );
  if (calls.length === 1) {
    explainedTopic = call.params.topic;
    if (sameTopic && previousTurns.at(-3)?.explainedTopic === explainedTopic)
      throw new Error('Уточните запрос: выясните, какая деталь в последнем примере непонятна.');
  }
  nextLinks = [...answer.matchAll(/https:\/\/finmayak\.com\/learn\/[a-z0-9-]+/g)].map((match) => match[0]);
  return { explainedTopic, answer, nextLinks };
}
async function handleCalculateExternalExpenses({ context }: Input, call: ByName['calculate_external_expenses']) {
  return { answer: calculateExpensesCall(call.params, context.question) };
}
async function handleCalculateSequence({ context }: Input, call: ByName['calculate_sequence']) {
  return { answer: calculateSequenceCall(call.params, context.question) };
}
async function handleCalculateConditional({ context: { question } }: Input, call: ByName['calculate_conditional']) {
  try {
    return { answer: calculateConditionalCall(call.params, question) };
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('Уточните')) throw error;
    return { pendingConditional: { params: call.params, question }, answer: error.message };
  }
}
async function unresolved({ context, plan }: Input): Promise<Observation> {
  const { setWork, question } = context;
  const { preferences, result, text } = plan;
  let answer: string | undefined;
  let pending: string | null = null;
  let field: Field | null = null;
  const name = calledName(text);
  if (name && !tools.some((t) => t.function.name === name)) {
    // Неизвестный инструмент не выполняется: нейтральный статус без его имени и проверенный ответ.
    setWork(describeTool(name));
    answer = UNKNOWN_TOOL_ANSWER;
  } else if (isRiskQuestion(question)) answer = checkedAnswer(question, text);
  else if (/(?<![а-яё])сча(?![а-яё])/iu.test(question))
    answer =
      'СЧА — стоимость чистых активов всего фонда, а стоимость пая — одной доли. Большая СЧА сама по себе не доказывает более высокую доходность или меньший риск. Источник: https://finmayak.com/learn';
  else if (/влож|инвест|фонд|доход|руб|деньг|капитал|накоплен/i.test(question)) {
    field = nextField(preferences);
    answer = pending = nextStep(preferences) || 'Какие фонды вы хотите изучить?';
  } else {
    const conversational = result?.[0]?.conversational === true && withoutThinking(text)?.trim();
    answer =
      conversational && conversational.length <= 2000 && !/[<>]/.test(conversational) ? conversational : LIMIT_TEXT;
  }
  return { answer, pending, field };
}
export const handlers: Handlers = {
  cash_flow: handleCashFlow,
  holding_allocation: handleHoldingAllocation,
  get_assistant_capabilities: handleGetAssistantCapabilities,
  search_knowledge: handleSearchKnowledge,
  research_site: handleResearchSite,
  explain_fund_term: handleExplainFundTerm,
  compare_named_funds: handleCompareNamedFunds,
  compare_fund_holdings: handleCompareNamedFunds,
  get_company_details: handleGetCompanyDetails,
  get_fund_groups: handleGetFundGroups,
  calculate_historical_period: handleHistory,
  search_payout_terms: handleSearchPayoutTerms,
  get_market_summary: handleGetMarketSummary,
  calculate_external_expenses: handleCalculateExternalExpenses,
  calculate_sequence: handleCalculateSequence,
  historical_windows: handleHistory,
  calculate_conditional: handleCalculateConditional,
  get_fund_details: handleGetFundDetails,
  get_funds: handleGetFunds,
  guidance: handleGuidance,
};
function invoke<K extends Name>(name: K, input: Input, call: ByName[K]) {
  return handlers[name](input, call);
}
export async function executeTool(context: TurnContext, plan: Plan, call: Call, agent: Agent) {
  const input = { context, plan, agent };
  if (call) context.setWork(describeTool(call.name === 'guidance' ? 'update_preferences' : call.name));
  const {
    answer,
    field = null,
    detailsQuestion,
    pending = null,
    explainedTopic,
    transient = false,
    nextSuggestions = [],
    nextLinks = [],
    searchDone = false,
    pendingConditional = null,
    awaitingConfirmation = false,
    fundDescriptions = [],
  } = await (call ? invoke(call.name, input, call) : unresolved(input));
  let action: Action | undefined;
  if (typeof answer !== 'string' || !answer)
    throw new Error('Уточните запрос: действие не вернуло проверенный результат.');
  if (
    call?.name === 'calculate_conditional' ||
    call?.name === 'calculate_sequence' ||
    call?.name === 'calculate_external_expenses'
  )
    action = pendingConditional ? 'clarify' : 'calculate';
  if (detailsQuestion) action = 'clarify';
  else if (nextSuggestions.length)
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
  return {
    action,
    detailsQuestion,
    answer,
    field,
    pending,
    explainedTopic,
    transient,
    nextSuggestions,
    nextLinks,
    searchDone,
    pendingConditional,
    awaitingConfirmation,
    fundDescriptions,
  };
}
