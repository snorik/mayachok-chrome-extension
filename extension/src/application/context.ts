import type { Preferences } from '../dialogue/preferences';
import type { FundReference } from '../domain/fund';
export interface ChatMessage {
  role: 'assistant' | 'user';
  content: string;
  transient?: boolean;
  excludedIds?: number[];
  asked?: string | null;
  confirmAmount?: boolean;
  offerExamples?: boolean;
  verified?: boolean;
  explainedTopic?: string;
  links?: string[];
  funds?: FundReference[];
  fundDescriptions?: string[];
  persistentContent?: string | null;
}

export interface Conditional {
  params: Record<string, number>;
  question: string;
}

type Prompt = { role: string; content: string }[];

export interface ToolGenerator {
  (
    prompt: Prompt,
    options: {
      tools: { function: { name: string } }[];
      max_new_tokens: number;
      do_sample: boolean;
      tokenizer_encode_kwargs: { enable_thinking: boolean };
    },
  ): Promise<
    {
      generated_text: { content: string }[];
      intent?: 'selection';
      conversational?: boolean;
      clarifications?: string[];
    }[]
  >;
}
export interface ReviewGenerator {
  (
    prompt: Prompt,
    options: {
      review: {
        recovery?: boolean;
        question: string;
        turns: string[][];
        pending: string | null;
        count: number;
        available: { fee: boolean; annual: boolean }[];
      };
    },
  ): Promise<{ action: string; question?: string }>;
}

export interface QuestionContext {
  observations?: import('./conversation-context').Observation[];
  dialogue?: import('../dialogue/state').Dialogue;
  question: string;
  messages: ChatMessage[];
  preferences: Preferences;
  suggestionFunds: FundReference[];
  siteUrl: string | null;
  conditional: Conditional | null;
  confirmed: boolean;
  pendingBefore: string | null;
  researchFollowup: boolean;
  pendingFundResearch: string | null;
  generator: ToolGenerator & ReviewGenerator;
  onVerified?: (chunk: string) => void;
  observe?: (scope: string, action: unknown) => void;
  setWork: (label: string) => void;
  requireSite: () => Promise<void>;
}
