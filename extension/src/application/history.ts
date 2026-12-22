import type { ChatMessage } from './context';
import type { Dialogue } from '../dialogue/state';

// Сводка хранит темы, а не значения условий. Цифры остаются в проверенных полях.
export const historyBudget = 12000;
export function compactHistory(messages: ChatMessage[], dialogue: Dialogue) {
  let remaining = historyBudget;
  let start = messages.length;
  while (start > 0) {
    const cost = messages[start - 1].content.length;
    if (remaining < cost && start < messages.length - 1) break;
    remaining -= cost;
    start--;
  }
  if (!start) return { messages, dialogue };
  const topics = messages
    .slice(0, start)
    .flatMap((m) => (m.role === 'assistant' && m.verified && m.explainedTopic ? [m.explainedTopic] : []));
  const work = { ...dialogue.work };
  const history = new Set([...(work.summary?.split(', ') ?? []), ...topics]);
  work.summary = [...history].slice(-12).join(', ').slice(-600);
  return { messages: messages.slice(start), dialogue: { ...dialogue, work } };
}
