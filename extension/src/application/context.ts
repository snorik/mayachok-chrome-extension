import type { Preferences } from '../dialogue/preferences';
import type { Fund } from '../domain/fund';
export interface ChatMessage {
  role: 'assistant' | 'user';
  content: string;
  transient?: boolean;
  excludedIds?: number[];
  asked?: string;
  confirmAmount?: boolean;
  offerExamples?: boolean;
  verified?: boolean;
  links?: string[];
  funds?: Fund[];
  fundDescriptions?: string[];
  persistentContent?: string | null;
}

export interface Conditional {
  params: Record<string, number>;
  question: string;
}

type Prompt = { role: string; content: string }[];

interface ModelGenerator {
  (
    prompt: Prompt,
    options: {
      tools: { function: { name: string } }[];
      max_new_tokens: number;
      do_sample: boolean;
      tokenizer_encode_kwargs: { enable_thinking: boolean };
    },
  ): Promise<{ generated_text: { content: string }[]; conversational?: boolean; clarifications?: string[] }[]>;
  (
    prompt: Prompt,
    options: {
      review: {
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
  question: string;
  messages: ChatMessage[];
  preferences: Preferences;
  suggestionFunds: Fund[];
  siteUrl: string | null;
  conditional: Conditional | null;
  confirmed: boolean;
  pendingBefore: string | null;
  researchFollowup: boolean;
  pendingFundResearch: string | null;
  generator: ModelGenerator;
  setWork: (label: string) => void;
  requireSite: () => Promise<void>;
}
