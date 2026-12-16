import { makeFund } from '../fixtures/fund';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { parseSelection } from '../../src/tools/select-funds.ts';

test('select-funds', async () => {
  const candidates = [{ id: 1 }, { id: 2 }, { id: 3 }].map(makeFund);
  const p = (key: string, value: string | number) => `<parameter=${key}>${value}</parameter>`;
  const wrap = (value: string) => `<tool_call><function=select_funds>${value}</function></tool_call>`;
  assert.deepEqual(
    parseSelection(wrap(p('first', 2) + p('second', 1)), candidates).map((x) => x.id),
    [2, 1],
  );
  for (const x of [
    wrap(p('first', 4)),
    wrap(p('first', 1) + p('second', 1)),
    wrap(p('first', 1) + p('third', 2)),
    wrap(p('first', 1) + p('first', 2)),
    wrap(p('first', 1)) + ' extra',
    wrap(p('first', '1.5')),
  ])
    assert.throws(() => parseSelection(x, candidates));
});
