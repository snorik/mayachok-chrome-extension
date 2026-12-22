import { reduceProfile, type ProfileState } from '../dialogue/profile-reducer';
import { tools } from '../tools/registry';
import { questions, type Field } from '../dialogue/preferences';
import { dialoguePrompt } from '../dialogue/conversation';
import { parseToolCalls } from '../dialogue/intent';

import { fundIdFromUrl } from '../browser/site-context';
import { describeTool } from '../panel/answer-status';
import { validateNamedComparison, validateOverlapCall } from '../tools/named-comparison-tool';
import type { Fund } from '../domain/fund';
import type { QuestionContext, ChatMessage } from './context';
import type { Turn } from '../dialogue/turn';
export type TurnContext = Pick<
  QuestionContext,
  'observations' | 'preferences' | 'generator' | 'requireSite' | 'setWork' | 'question' | 'siteUrl' | 'suggestionFunds'
> & {
  turn: Turn;
  dialogue?: import('../dialogue/state').Dialogue;
  settings?: import('../dialogue/workspace').Settings;
  awaiting: Field | null;
  requestedCount?: number;
  rejected: Set<number>;
  previousTurns: ChatMessage[];
};
export async function planTurn(
  {
    turn,
    dialogue,
    awaiting,
    requestedCount,
    preferences,
    generator,
    requireSite,
    setWork,
    question,
    siteUrl,
    suggestionFunds,
    previousTurns,
    observations,
  }: TurnContext,
  agent: import('./agent').Agent,
) {
  const pendingQuestion = dialogue?.pending ?? (awaiting ? questions[awaiting] : null);
  const previousAssistant = previousTurns.filter((m) => m.role === 'assistant').at(-1);
  // Уточняющий вопрос сохраняет тему ещё на одну реплику.
  const clarificationTopic = previousAssistant?.asked && !awaiting ? previousTurns.at(-3)?.explainedTopic : undefined;

  await requireSite();
  if (turn.kind === 'selection') {
    return {
      preferences,
      selection: true,
      calls: [{ name: 'guidance' as const, holdingsChanged: false }],
      previousAssistant,
      clarificationTopic,
      pendingQuestion,
      result: [],
      text: '',
    };
  }

  let pageFund: Fund | null = null;
  const activeFundId = fundIdFromUrl(siteUrl);
  if (activeFundId && turn.kind === 'route' && turn.page) {
    setWork(describeTool('get_funds'));
    const catalog = await agent.evidence.readCatalog();
    pageFund = catalog.find((f) => f.id === activeFundId) || null;
  }
  const prompt = [
    {
      role: 'user',
      content: dialoguePrompt(previousTurns, question, {
        conditions: preferences,
        observations: observations?.slice(-2),
        interpreted: true,
        explainedTopic: previousAssistant?.explainedTopic ?? clarificationTopic,
        awaitingExplanation: clarificationTopic ? true : undefined,
        awaiting,
        requestedCount,
        lastQuestion: pendingQuestion ?? '',
        pageFund: pageFund && { name: pageFund.name, ticker: pageFund.ticker, isin: pageFund.isin },
        previousFundsCount: suggestionFunds.length,
        previousFunds: suggestionFunds.slice(0, 3).map((f) => ({ name: f.name, ticker: f.ticker, isin: f.isin })),
      }),
    },
  ];
  let calls: (import('../dialogue/intent').ToolCall | null)[];
  setWork(describeTool('route'));
  const selected = turn.kind === 'route' ? turn.tool : undefined;
  const allowed = selected ? tools.filter((t) => t.function.name === selected) : tools;
  if (!allowed.length) throw Error('Уточните действие.');
  const result = await generator(prompt, {
    tools: allowed,
    max_new_tokens: 512,
    do_sample: false,
    tokenizer_encode_kwargs: { enable_thinking: false },
  });
  await requireSite();
  const text = result?.[0]?.generated_text?.at(-1)?.content ?? '';

  try {
    calls = parseToolCalls(text);
  } catch {
    calls = [null];
  }
  if (selected && (calls.length !== 1 || calls[0]?.name !== selected))
    throw Error('Уточните запрос: действие не соответствует плану.');
  const selection = result[0]?.intent === 'selection' || calls.some((call) => call?.name === 'update_preferences');
  if (result[0]?.intent === 'selection') calls = [];
  const updates = calls.flatMap((call) =>
    call?.name === 'update_preferences'
      ? [{ type: 'set' as const, patch: call.params, label: 'условия', evidence: question }]
      : [],
  );
  let profile: ProfileState | undefined;
  if (updates.length) {
    profile = reduceProfile(preferences, dialogue, updates, question, awaiting);
    if (profile.rejected.length) throw Error('Уточните запрос: не удалось проверить условия.');
    preferences = profile.preferences;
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

  // Изменения уже проверены и применены к копии профиля. Исполнитель получает только действия чтения.
  const actions = calls.filter((call) => call?.name !== 'update_preferences');
  const steps: ((typeof actions)[number] | { name: 'guidance'; holdingsChanged: boolean })[] = [...actions];
  if (selection)
    steps.push({
      name: 'guidance',
      holdingsChanged: calls.some(
        (call) => call?.name === 'update_preferences' && Object.hasOwn(call.params, 'holdings'),
      ),
    });
  return {
    profile,
    preferences,
    selection,
    calls: steps,
    previousAssistant,
    clarificationTopic,
    pendingQuestion,
    result,
    text,
  };
}
