import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { build } from '../experiments/webllm-mv3/node_modules/esbuild/lib/main.js';

const source = '../experiments/webllm-mv3/qwen.wasm';
const wasmUrl = 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3.5-4B-q4f16_1_cs1k-webgpu.wasm';
const expected = '678b0de0a58403011036d32eae82c8b81a10a87f6abb9622ee97db45df96464b';
let wasm;
try { wasm = await readFile(source); }
catch (error) {
  if (error?.code !== 'ENOENT') throw error;
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`Не удалось получить WASM: HTTP ${response.status}`);
  wasm = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(wasm).digest('hex') !== expected) throw new Error('Контрольная сумма WASM не совпадает.');
  await writeFile(source, wasm);
}
if (createHash('sha256').update(wasm).digest('hex') !== expected) throw new Error('Контрольная сумма WASM не совпадает.');
await build({ entryPoints:['panel.js'], bundle:true, format:'esm', platform:'browser', outfile:'bundle.js' });
await build({ entryPoints:['model-worker.js'], bundle:true, format:'esm', platform:'browser', outfile:'model-bundle.js', nodePaths:['../experiments/webllm-mv3/node_modules'] });
await copyFile(source, 'qwen.wasm');
console.log('Собрана панель с локальным WebLLM и проверенным WASM Qwen.');
