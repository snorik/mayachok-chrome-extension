import type { Field } from './preferences';
export type Turn =
  | import('./subject').ReadTurn
  | { kind: 'lesson'; topic: string; format: 'simple' | 'example' | 'text' }
  | { kind: 'chat'; answer: string; intro?: boolean; clarifyComparison?: boolean; compareCount?: 2 | 3 }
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
