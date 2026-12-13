import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';

const base = 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/';
const libraries = [
  ['Qwen3.5-4B-q4f16_1_cs1k-webgpu.wasm', 'qwen.wasm', '678b0de0a58403011036d32eae82c8b81a10a87f6abb9622ee97db45df96464b'],
  ['gemma-4-E2B-it-q4f16_1_cs512-webgpu.wasm', 'gemma.wasm', '6e9cdce823ca2872184146c9b650f0dcfcd3fb114d79c2e34afa4c20f73ce4d2'],
];
for (const [source, target, expected] of libraries) {
  const response = await fetch(base + source);
  if (!response.ok) throw new Error(`WASM: HTTP ${response.status}`);
  const wasm = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(wasm).digest('hex') !== expected) throw new Error('Контрольная сумма WASM не совпадает');
  await writeFile(new URL(`./${target}`, import.meta.url), wasm);
}
await build({ entryPoints: [new URL('./test.js', import.meta.url).pathname], outfile: new URL('./bundle.js', import.meta.url).pathname, bundle: true, platform: 'browser', format: 'esm' });
