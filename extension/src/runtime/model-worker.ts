import { CreateMLCEngine, prebuiltAppConfig } from '@mlc-ai/web-llm';
import { clearModelCache } from './model-cache.ts';
import { createModelRuntime } from './model-runtime.ts';
import { webLlmProgress } from './model-progress.ts';
import { generatePanelCall } from '../llm/panel-adapter.ts';

const MODEL = 'Qwen3.5-4B-q4f16_1-MLC';
const REVISION = '44b42469f9e192814bfd90440e3b377d89ba7a13';
const record = prebuiltAppConfig.model_list.find((item) => item.model_id === MODEL);
if (!record) throw new Error('Модель отсутствует в конфигурации WebLLM.');
const appConfig = {
  model_list: [
    {
      ...record,
      model: `${record.model}/resolve/${REVISION}/`,
      model_lib: new URL('qwen.wasm', self.location.href).href,
    },
  ],
};

const runtime = createModelRuntime({
  publish: (state) => self.postMessage({ state }),
  load: async (progress) => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter?.features.has('shader-f16')) throw Object.assign(new Error('WebGPU недоступен'), { code: 'WEBGPU' });
    const engine = await CreateMLCEngine(MODEL, {
      appConfig,
      initProgressCallback: (item) => progress(webLlmProgress(item)),
    });
    const generate = (
      prompt: Parameters<typeof generatePanelCall>[1],
      options: Parameters<typeof generatePanelCall>[2],
    ) =>
      generatePanelCall(engine, prompt, options, {
        progress(stage) {
          if (options.progressId)
            self.postMessage({ target: 'answer-progress', progressId: options.progressId, stage });
        },
      });
    generate.dispose = () => engine.unload();
    return generate;
  },
  // Удаляется только модель Qwen этого расширения, старые кэши LFM не затрагиваются.
  clearFiles: () => clearModelCache(caches, appConfig.model_list[0]),
});

self.onmessage = async ({
  data: { id, action, prompt, options, retry },
}: MessageEvent<import('./state').WorkerRequest>) => {
  try {
    let result: typeof runtime.state | Awaited<ReturnType<typeof runtime.generate>>;
    if (action === 'prepare') {
      void runtime.prepare(retry);
      result = runtime.state;
    } else if (action === 'state') result = runtime.state;
    else if (action === 'generate') result = await runtime.generate(prompt, options);
    else if (action === 'clear') {
      await runtime.clear();
      result = runtime.state;
    } else throw new Error('Неизвестное действие модели.');
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: (error instanceof Error && error.message) || 'Модель недоступна.' });
  }
};
