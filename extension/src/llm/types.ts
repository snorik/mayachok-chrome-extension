import type { Holding } from '../dialogue/preferences';
import type { ReviewGenerator } from '../application/context';
export interface CompletionRequest {
  messages: { role: 'user' | 'assistant' | 'system'; content: string }[];
  temperature: number;
  max_tokens: number;
  response_format?: { type: 'json_object'; schema: string };
  extra_body?: { enable_thinking: boolean };
}
export interface Engine {
  chat: {
    completions: {
      create(
        input: CompletionRequest,
      ): Promise<{ choices: { finish_reason: string | null; message: { content: string | null } }[] }>;
    };
  };
}
export interface Schema {
  anyOf?: Schema[];
  type?: string | string[];
  description?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: unknown[];
  additionalProperties?: boolean;
}
export interface Tool {
  function: { name: string; description?: string; parameters: Schema };
}
export interface ToolArguments extends Record<string, unknown> {
  query?: string;
  holdings?: (Holding & { amount_unknown?: boolean; replace_query?: string; remove?: boolean })[];
  actions?: string[];
}
export type Review = Parameters<ReviewGenerator>[1]['review'];
