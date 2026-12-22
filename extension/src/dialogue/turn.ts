import type { Field } from './preferences';
export type ConversationSubject = 'greeting' | 'identity' | 'capabilities' | 'conversation' | 'clarification';
export type Turn =
  | { kind: 'conversation'; subject: ConversationSubject }
  | import('./subject').ReadTurn
  | { kind: 'lesson'; topic: string; format: 'simple' | 'example' | 'text' }
  | {
      kind: 'chat';
      answer: string;
      clarifyComparison?: boolean;
      compareCount?: 2 | 3;
    }
  | ({ kind: 'examples' } & import('../application/research-agent').Research)
  | { kind: 'units'; field: 'risk' | 'horizon'; value: number; answer: string }
  | {
      kind: 'selection';
      count?: number;
      needsQuestion?: boolean;
      ask?: { field: Field | null; answer: string; retry?: boolean };
    }
  | {
      kind: 'fundChoice';
      frame?: import('./subject').AnswerFrame;
      fund?: import('../domain/fund').FundReference;
      question: string;
    }
  | {
      kind: 'route';
      mode?: string;
      tool?: string;
      count?: number;
      query?: string;
      page?: boolean;
      topics?: import('./subject').Subject[];
      simple?: boolean;
      direction?: 'min' | 'max';
    };
