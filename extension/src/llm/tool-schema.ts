import type { Schema } from './types';
export function normalizeToolSchema(schema: Schema | undefined): Schema {
  if (!schema || typeof schema !== 'object') throw new Error('Неизвестная схема инструмента.');
  const result = { ...schema };
  if (Array.isArray(result.type)) result.type = result.type.find((type) => type !== 'null');
  if (result.type === 'object') {
    result.additionalProperties = false;
    result.required ||= [];
    result.properties = Object.fromEntries(
      Object.entries(result.properties || {}).map(([key, value]) => [key, normalizeToolSchema(value)]),
    );
  } else if (result.type === 'array') result.items = normalizeToolSchema(result.items);
  return result;
}
