import { checkPlan, contextId, instruction, planScope, planTool } from '../dialogue/fund-plan';
import { fundIdFromUrl } from '../browser/site-context';
import { describeTool } from '../panel/answer-status';
import { alternativeQuery } from '../domain/comparison';
import { searchTopic } from '../domain/fund-query';
import { parseAnonymousHoldings } from '../domain/anonymous-holdings';
import {
  dialogueHelp,
  dialoguePrompt,
  similarComparison,
  asksCardTopic,
  isFundPageTopicQuestion,
  isCombinedFundResearch,
} from '../dialogue/conversation';
import type { QuestionContext } from './context';
import type { Turn } from '../dialogue/turn';
import type { Dialogue } from '../dialogue/state';
import type { Field } from '../dialogue/preferences';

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
  const help =
    turn.kind === 'route' ? dialogueHelp(question, awaiting, preferences, previousTurns.at(-2)?.content) : null;
  const scope = planScope(question, previous);
  question = scope.question;
  const alternative = alternativeQuery(question);
  const topic = searchTopic(question);
  const contextualId = contextId(question, previous, siteUrl);
  const rejected = new Set(previous.excluded);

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

  return { help, alternative, topic, contextualId, rejected, decision, positions, kind, anonymous, question };
}
