import { tools } from '../tools/registry';
import { lessonTopics } from '../tools/education-tool';
import { subjects } from './subject';
import { GROUPS } from '../domain/groups';
import type { Schema } from '../llm/types';
import { isRecord } from '../validation';
import { replyFields } from './context-reply';
import { goalOptions } from './profile-events';
export const objectives = ['list', 'compare', 'explain', 'details', 'calculate', 'overlap'] as const;
const priorities = ['goal', 'amount', 'currency', 'horizon', 'risk', 'liquidity'] as const;
const label = (...values: string[]): Schema => ({ type: 'string', enum: values });

// WebLLM кеширует скомпилированные грамматики. Числа из диалога не должны
// создавать новую грамматику на каждом ходу.
const number: Schema = { type: 'number' };
const fields = {
  ...replyFields,
  nextTool: label(...tools.map((t) => t.function.name)),
  reserve: number,
  reserve_quote: { type: 'string' },
  confirm_field: label('amount', 'horizon_months', 'currency'),
  reference: label('new', 'page', 'focus', 'previous_focus', 'list', 'previous_list', 'comparison', 'named'),
  metric: label(...subjects, 'inherit'),
  secondary_metric: label(...subjects),
  direction: label('min', 'max'),
  group: label(...Object.keys(GROUPS)),
  position: { type: 'integer' },
  second_position: { type: 'integer' },
  first_query: { type: 'string' },
  second_query: { type: 'string' },
  third_query: { type: 'string' },
  experience: label('beginner', 'experienced'),
  detail: label('brief', 'full'),
  amount: number,
  target: number,
  monthly: number,
  goal: label(...Object.keys(goalOptions)),
  currency: label('RUB', 'CNY', 'USD', 'EUR'),
  horizon_months: number,
  risk_loss_percent: number,
  risk_loss_amount: number,
  risk: label('low', 'moderate', 'high', 'no'),
  goal_quote: { type: 'string' },
  topic: label(...lessonTopics, 'previous'),
  liquidity: label('anytime', 'by_date', 'flexible'),
  operation: label('half'),
  count: { type: 'integer' },
} satisfies Record<string, Schema>;

// После выбора задачи принимаем только её действия и поля.
function branch<T extends string>(intent: T[], replies: string[], keys: (keyof typeof fields)[]) {
  const schema: Schema = {
    type: 'object',
    properties: {
      intent: label(...intent),
      reply: label(...replies),
      ...Object.fromEntries(keys.map((key) => [key, fields[key]])),
    },
    required: ['intent', 'reply'],
    additionalProperties: false,
  };
  return { intent, schema };
}
const branches = [
  branch(
    ['invoke'],
    tools.map((t) => t.function.name),
    ['nextTool'],
  ),
  branch(
    ['savings'],
    ['savings', 'start_savings', 'resume_savings', 'forget_savings'],
    ['amount', 'target', 'monthly', 'horizon_months', 'currency', 'reserve', 'reserve_quote'],
  ),
  branch(
    ['selection'],
    [
      'message',
      'accept',
      'decline',
      'quantity',
      'unit',
      'open_horizon',
      'compare_examples',
      'resume',
      'defer',
      'unknown',
      'example',
      'examples',
      'show_examples',
      'risk_help',
      'skip_risk',
      ...priorities.map((key) => 'ask_' + key),
    ],
    [
      'confirm_field',
      'value',
      'unit',
      'scale',
      'goal',
      'goal_quote',
      'amount',
      'currency',
      'horizon_months',
      'risk_loss_percent',
      'risk_loss_amount',
      'risk',
      'liquidity',
      'operation',
      'count',
      'group',
    ],
  ),
  branch(
    ['tools'],
    [
      'message',
      ...objectives,
      'simplify',
      'holdings',
      'risk_question',
      'clarify_result',
      'compare_examples',
      'example',
      'ambiguous',
      'all_funds',
      'early_exit',
      'supplement',
      'anonymous',
      'show_examples',
      'plan',
      'help',
      'risk_help',
      'skip_risk',
      'replace',
      'alternative',
      'study',
      'combined',
    ],
    [
      'reference',
      'metric',
      'secondary_metric',
      'direction',
      'group',
      'position',
      'second_position',
      'first_query',
      'second_query',
      'third_query',
      'count',
    ],
  ),
  branch(['lesson'], ['explain', 'simplify', 'example'], ['topic']),
  branch(['settings'], ['settings'], ['detail', 'experience']),
  branch(['confirm'], ['accept', 'decline'], []),
  branch(['intro', 'summary', 'chat', 'clarify', 'calculation', 'period'], ['message'], []),
];
const actions = branches.flatMap((b) =>
  b.intent.flatMap((intent) => b.schema.properties!.reply.enum!.map((reply) => intent + '.' + reply)),
);
const labels: Record<string, string> = {
  'selection.message': 'invest',
  'selection.examples': 'personal_examples',
  'tools.list': 'list_funds',
  'tools.compare': 'compare',
  'tools.details': 'details',
  'tools.holdings': 'holdings',
  'lesson.explain': 'explain',
  'lesson.simplify': 'simplify',
  'savings.savings': 'savings',
  'tools.clarify_result': 'refine',
  'clarify.message': 'clarify',
  'summary.message': 'summary',
};
const families: Record<string, string[]> = {
  invoke: actions.filter((a) => a.startsWith('invoke.')),
  profile: actions.filter((a) => a.startsWith('selection.') && !labels[a]),
  research: actions.filter(
    (a) =>
      a.startsWith('tools.') &&
      !labels[a] &&
      !['tools.message', 'tools.calculate', 'tools.explain', 'tools.simplify'].includes(a),
  ),
  other: actions.filter((a) => !labels[a] && !['tools', 'selection', 'invoke'].includes(a.split('.')[0])),
};
export function choicesFor(family: string) {
  return Object.hasOwn(families, family) ? families[family] : undefined;
}
export const turnSchema: Schema = {
  type: 'object',
  properties: { action: label(...Object.values(labels), ...Object.keys(families)) },
  required: ['action'],
  additionalProperties: false,
};
export function actionArguments(action: string) {
  action = Object.keys(labels).find((key) => labels[key] === action) ?? action;
  if (!actions.includes(action)) return;
  const [intent, reply] = action.split('.');
  const branch = branches.find((b) => b.intent.some((key) => key === intent))!;
  const properties = { ...branch.schema.properties };
  delete properties.intent;
  delete properties.reply;
  const keys: Record<string, string[]> = {
    'selection.message': [
      'amount',
      'currency',
      'horizon_months',
      'risk',
      'goal',
      'goal_quote',
      'liquidity',
      'operation',
      'risk_loss_percent',
      'risk_loss_amount',
    ],
    'selection.quantity': ['value', 'unit', 'scale', 'currency'],
    'selection.unit': ['unit'],
    'selection.accept': ['confirm_field'],
    'selection.decline': ['confirm_field'],
    'selection.examples': ['count'],
    'selection.compare_examples': ['count', 'group'],
    'tools.list': ['group', 'count'],
    'tools.compare_examples': ['group', 'count'],
    'tools.details': ['reference', 'position', 'metric', 'secondary_metric', 'first_query'],
    'tools.holdings': ['reference', 'position', 'first_query'],
    'tools.compare': [
      'reference',
      'position',
      'second_position',
      'metric',
      'direction',
      'group',
      'count',
      'first_query',
      'second_query',
    ],
    'tools.overlap': ['reference', 'position', 'second_position', 'first_query', 'second_query', 'group', 'count'],
    'tools.clarify_result': ['reference', 'metric', 'direction'],
    'tools.alternative': ['first_query'],
    'tools.replace': ['first_query', 'position'],
    'lesson.explain': ['topic'],
    'lesson.example': ['topic'],
    'savings.savings': Object.keys(properties),
    'savings.start_savings': Object.keys(properties),
    'settings.settings': Object.keys(properties),
  };
  const selected = intent === 'invoke' ? ['nextTool'] : (keys[action] ?? []);
  return {
    intent,
    reply,
    schema: {
      type: 'object',
      required: [] as string[],
      properties: Object.fromEntries(selected.map((k) => [k, properties[k]])),
      additionalProperties: false,
    },
  };
}
export class InvalidInterpretation extends Error {}
export type Objective = (typeof objectives)[number];
export type Meaning = Record<string, unknown> & {
  intent: (typeof branches)[number]['intent'][number];
  objective?: Objective;
};
export function decodeMeaning(raw: unknown): Meaning {
  if (!isRecord(raw) || !Object.hasOwn(raw, 'intent') || !Object.hasOwn(raw, 'reply'))
    throw new InvalidInterpretation();
  const allowed = branches.find((b) => b.intent.some((i) => i === raw.intent))?.schema.properties;
  if (!allowed) throw new InvalidInterpretation();
  for (const [key, value] of Object.entries(raw)) {
    if (
      raw.intent === 'tools' &&
      key === 'group_quote' &&
      typeof value === 'string' &&
      value.trim() &&
      value.length <= 150
    )
      continue;
    if (!Object.hasOwn(allowed, key)) throw new InvalidInterpretation();
    const field = allowed[key];
    if (
      field.enum
        ? !field.enum.includes(value)
        : field.type === 'string'
          ? typeof value !== 'string' || !value.trim() || value.length > 150
          : typeof value !== 'number' ||
            !Number.isFinite(value) ||
            (field.type === 'integer' && !Number.isSafeInteger(value))
    )
      throw new InvalidInterpretation();
  }
  const meaning = raw as Meaning;
  const objective = objectives.find((name) => name === raw.reply);
  const focus = priorities.find((name) => 'ask_' + name === raw.reply);
  return { ...meaning, objective, focus };
}
