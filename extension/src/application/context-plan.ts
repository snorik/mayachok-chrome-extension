import { generate, choiceSchema } from './language';
import { isRecord } from '../validation';
import { checkPlan, instruction, planTool } from '../dialogue/fund-plan';
import { fundIdFromUrl } from '../browser/site-context';
import { describeTool } from '../panel/answer-status';

import { searchTopic } from '../domain/fund-query';
import { parseAnonymousHoldings } from '../domain/anonymous-holdings';
import { capabilities, dialoguePrompt, riskHelp } from '../dialogue/conversation';
import type { QuestionContext } from './context';
import type { Turn } from '../dialogue/turn';
import type { Dialogue } from '../dialogue/state';
import { questions, type Field } from '../dialogue/preferences';

export async function planContext(
  {
    question,
    preferences,
    siteUrl,
    conditional,
    confirmed,
    researchFollowup,
    generator,
    setWork,
    requireSite,
    messages,
  }: QuestionContext,
  turn: Turn,
  previous: Dialogue,
  awaiting: Field | null,
) {
  const previousTurns = messages.slice(0, -1);
  const mode = turn.kind === 'route' ? turn.mode : undefined;
  const help =
    awaiting === 'risk' && (mode === 'risk_help' || mode === 'skip_risk')
      ? riskHelp(preferences, mode === 'skip_risk')
      : mode === 'help'
        ? capabilities(awaiting ? questions[awaiting] : null)
        : null;
  const contextualId =
    turn.kind === 'route' && turn.page
      ? fundIdFromUrl(siteUrl)
      : (previous.focus?.id ??
        (previous.list.length === 1 ? previous.list[0].id : previous.list.length ? null : fundIdFromUrl(siteUrl)));
  const rejected = new Set(previous.excluded);
  let decision;
  if (turn.kind === 'route' && turn.page && ['details', 'holdings', 'simplify'].includes(mode ?? '')) {
    decision =
      contextualId && !rejected.has(contextualId)
        ? { kind: 'details', ids: [contextualId] }
        : { kind: 'clarify', ids: [], message: 'Откройте карточку фонда или укажите тикер.' };
  }
  if (
    mode &&
    ['plan', 'replace', 'alternative', 'combined'].includes(mode) &&
    !researchFollowup &&
    !conditional &&
    !confirmed
  ) {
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
    const raw = response[0]?.generated_text?.at(-1)?.content ?? '';
    decision = checkPlan(raw, question, previous, siteUrl);
    if (
      (decision.kind === 'compare' && decision.ids.length > 2) ||
      (decision.kind === 'exclude' && previous.list.length && JSON.parse(raw).actions.length === 1)
    ) {
      const verification = await generate(
        { generator, requireSite },
        'dialogue_plan',
        choiceSchema('verdict', ['deny', 'allow']),
        'Проверь, что пользователь явно просит выполнить все действия плана именно над этими объектами. При отрицании, ошибке или сомнении deny.',
        { question, plan: raw },
      );
      if (!isRecord(verification) || verification.verdict !== 'allow')
        decision = { kind: 'clarify', ids: [], message: 'Уточните действие и названия фондов.' };
    }
  }
  const positions = decision?.ids ?? [];
  const kind = decision?.kind;
  const anonymous = mode === 'anonymous' ? parseAnonymousHoldings(question) : null;
  const topic = kind === 'search' ? searchTopic(question) : null;
  const alternative =
    kind === 'similar' &&
    turn.kind === 'route' &&
    turn.query &&
    question.toLowerCase().includes(turn.query.toLowerCase())
      ? turn.query
      : null;

  return { help, alternative, topic, contextualId, rejected, decision, positions, kind, anonymous, question };
}
