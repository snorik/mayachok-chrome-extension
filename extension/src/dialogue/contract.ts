import type { Schema } from '../llm/types';
import { isRecord } from '../validation';
import { replyFields } from './context-reply';
import { goalOptions } from './profile-events';
export const objectives = ['list', 'compare', 'explain', 'details', 'calculate', 'overlap'] as const;
const priorities = ['goal', 'amount', 'currency', 'horizon', 'risk', 'liquidity'] as const;
const intents = [
  'intro',
  'chat',
  'selection',
  'tools',
  'clarify',
  'confirm',
  'calculation',
  'period',
  'summary',
] as const;
const label = (...values: string[]): Schema => ({ type: 'string', enum: values });

// WebLLM кеширует скомпилированные грамматики. Числа из диалога не должны
// создавать новую грамматику на каждом ходу.
const number: Schema = { type: 'number' };
export const turnSchema: Schema = {
  type: 'object',
  properties: {
    intent: label(...intents),
    ...replyFields,
    reply: label(...(replyFields.reply.enum as string[]), ...objectives, ...priorities.map((key) => 'ask_' + key)),
    target: number,
    monthly: number,
    goal: label(...Object.keys(goalOptions)),
    amount: number,
    currency: label('RUB', 'CNY', 'USD', 'EUR'),
    horizon_months: number,
    risk_loss_percent: number,
    risk_loss_amount: number,
    risk: label('no'),
    liquidity: label('anytime', 'by_date', 'flexible'),
    operation: label('half'),
    count: { type: 'integer' },
  },
  required: ['intent', 'reply'],
  additionalProperties: false,
};

export const confirmationSchema: Schema = {
  ...turnSchema,
  properties: { ...turnSchema.properties, confirm_field: label('amount', 'horizon_months', 'currency') },
};

export class InvalidInterpretation extends Error {}
export type Objective = (typeof objectives)[number];
export type Meaning = Record<string, unknown> & { intent: (typeof intents)[number]; objective?: Objective };
export function decodeMeaning(raw: unknown): Meaning {
  if (!isRecord(raw) || !Object.hasOwn(raw, 'intent')) throw new InvalidInterpretation();
  for (const [key, value] of Object.entries(raw)) {
    const fields = confirmationSchema.properties!;
    if (!Object.hasOwn(fields, key)) throw new InvalidInterpretation();
    const field = fields[key];
    if (
      field.enum
        ? !field.enum.includes(value)
        : typeof value !== 'number' ||
          !Number.isFinite(value) ||
          (field.type === 'integer' && !Number.isSafeInteger(value))
    )
      throw new InvalidInterpretation();
  }
  const meaning = raw as Meaning;
  if (typeof raw.reply !== 'string') return meaning;
  const objective = objectives.find((name) => name === raw.reply);
  const focus = priorities.find((name) => 'ask_' + name === raw.reply);
  return { ...meaning, objective, focus };
}
