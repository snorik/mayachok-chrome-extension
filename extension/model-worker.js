import { env, pipeline } from '@huggingface/transformers';
import { createModelRuntime, trackProgress } from './model-runtime.mjs';

env.backends.onnx.wasm.wasmPaths = new URL('ort/', self.location.href).href;
env.backends.onnx.wasm.numThreads = 1;
const MODEL = 'onnx-community/LFM3-1.7B-ONNX';
const runtime = createModelRuntime({
  publish: (state) => self.postMessage({ state }),
  load: async (progress) => {
    const adapter = await navigator.gpu?.requestAdapter();
    const supported = adapter?.features.has('shader-f16');
    if (!supported) throw Object.assign(new Error('WebGPU недоступен'), { code: 'WEBGPU' });
    return pipeline('text-generation', MODEL, {
      device: 'webgpu', dtype: 'q4f16',
      progress_callback: trackProgress(progress),
    });
  },
  clearFiles: async () => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        if (request.url.includes(`/${MODEL}/`)) await cache.delete(request);
      }
    }
  },
});
self.onmessage = async ({ data: { id, action, prompt, options, retry } }) => {
  try {
    let result;
    if (action === 'prepare') { void runtime.prepare(retry); result = runtime.state; }
    else if (action === 'state') result = runtime.state;
    else if (action === 'generate') result = await runtime.generate(prompt, options);
    else if (action === 'clear') { await runtime.clear(); result = runtime.state; }
    else throw new Error('Неизвестное действие модели.');
    self.postMessage({ id, result });
  } catch (error) { self.postMessage({ id, error: error?.message || 'Модель недоступна.' }); }
};
