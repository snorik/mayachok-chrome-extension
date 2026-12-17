import { defineConfig } from 'vite';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const expected = '678b0de0a58403011036d32eae82c8b81a10a87f6abb9622ee97db45df96464b';
const wasmUrl =
  'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base/Qwen3.5-4B-q4f16_1_cs1k-webgpu.wasm';

async function modelLibrary() {
  const path = 'qwen.wasm';
  const cached = await readFile(path).catch((error: unknown) => {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
    return null;
  });
  let wasm = cached;
  if (!wasm) {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error(`Не удалось получить WASM: HTTP ${response.status}`);
    wasm = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(wasm).digest('hex') !== expected) {
    throw new Error('Контрольная сумма WASM не совпадает.');
  }
  if (!cached) await writeFile(path, wasm);
  return wasm;
}

export default defineConfig({
  publicDir: false,
  plugins: [
    {
      name: 'webllm-windows-adapter',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/@mlc-ai/web-llm/lib/index.js')) return;
        // Chrome on Windows ignores this hint and logs a warning on every load (crbug.com/369219127).
        const call = 'navigator.gpu.requestAdapter({ powerPreference })';
        if (!code.includes(call)) this.error('Review the WebLLM adapter workaround after updating WebLLM.');
        return {
          code: code.replace(
            call,
            '(navigator.userAgent.includes("Windows NT") ? navigator.gpu.requestAdapter() : ' + call + ')',
          ),
          map: null,
        };
      },
    },
    {
      name: 'extension-assets',
      apply: 'build',
      async buildStart() {
        for (const fileName of ['manifest.json', 'panel.html', 'panel.css', 'runtime.html', 'logo.png']) {
          this.addWatchFile(fileName);
          this.emitFile({ type: 'asset', fileName, source: await readFile(fileName) });
        }
        this.emitFile({ type: 'asset', fileName: 'qwen.wasm', source: await modelLibrary() });
      },
    },
  ],
  build: {
    target: 'chrome116',
    rollupOptions: {
      input: {
        background: 'src/browser/background.ts',
        runtime: 'src/runtime/runtime.ts',
        bundle: 'src/panel/panel.ts',
        'model-bundle': 'src/runtime/model-worker.ts',
      },
      output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' },
    },
  },
});
