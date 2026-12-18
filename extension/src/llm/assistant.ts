import type { CompletionRequest, Engine } from './types';

export const assistantRole =
  'Ты Маячок, дружелюбный и внимательный помощник ФинМаяка по фондам. Учитывай ход разговора, понимай поправки и опечатки по смыслу. В диалоге обращайся на «вы», говори просто и по делу, без назидания и повторных приветствий. Не придумывай факты и не давай инвестиционных рекомендаций.';

export async function complete(engine: Engine, input: CompletionRequest) {
  const messages = [...input.messages];
  const first = messages[0];
  if (first?.role === 'system') messages[0] = { role: 'system', content: assistantRole + '\n' + first.content };
  else messages.unshift({ role: 'system', content: assistantRole });
  const result = await engine.chat.completions.create({ ...input, messages, extra_body: { enable_thinking: false } });
  // WebLLM добавляет пустой префикс даже при отключённом рассуждении.
  // Снимаем только этот префикс. Любой другой текст перед JSON остаётся ошибкой.
  return {
    ...result,
    choices: result.choices.map((choice) => ({
      ...choice,
      message: {
        ...choice.message,
        content: choice.message.content?.replace(/^\s*<think>\s*<\/think>\s*/u, '') ?? null,
      },
    })),
  };
}
