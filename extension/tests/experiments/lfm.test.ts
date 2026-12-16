import { test } from 'vitest';
import assert from 'node:assert/strict';
import { runTestTool } from '../../../experiments/lfm3-mv3/tool-call.mjs';

test('lfm', async () => {
  const valid =
    '<tool_call>\n<function=get_fund_price>\n<parameter=ticker>\nLQDT\n</parameter>\n</function>\n</tool_call>';
  assert.deepEqual(runTestTool(valid), { ticker: 'LQDT', price: 123.45, source: 'тестовые данные' });
  for (const input of [
    '',
    valid + valid,
    valid.replace('get_fund_price', 'delete_all'),
    valid.replace('LQDT', 'UNKNOWN'),
    valid + ' extra',
  ]) {
    assert.throws(() => runTestTool(input));
  }
});
