import { CreateMLCEngine, prebuiltAppConfig, deleteModelAllInfoInCache } from '@mlc-ai/web-llm';
import { createModelRuntime } from './model-runtime.mjs';
import { generatePanelCall } from '../experiments/webllm-mv3/panel-adapter.mjs';

const MODEL = 'Qwen3.5-4B-q4f16_1-MLC';
const REVISION = '44b42469f9e192814bfd90440e3b377d89ba7a13';
const record = prebuiltAppConfig.model_list.find(item => item.model_id === MODEL);
if (!record) throw new Error('Модель отсутствует в конфигурации WebLLM.');
const appConfig = { model_list: [{ ...record, model: `${record.model}/resolve/${REVISION}/`, model_lib: new URL('qwen.wasm', self.location.href).href }] };

const runtime = createModelRuntime({
  publish: state => self.postMessage({ state }),
  load: async progress => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter?.features.has('shader-f16')) throw Object.assign(new Error('WebGPU недоступен'), { code:'WEBGPU' });
    const engine = await CreateMLCEngine(MODEL, {
      appConfig,
      initProgressCallback: item => progress({ stage:'prepare', percent:Number.isFinite(item?.progress) && item.progress >= 0 && item.progress <= 1 ? Math.round(item.progress * 100) : null }),
    });
    const generate = (prompt, options) => generatePanelCall(engine, prompt, options);
    generate.dispose = () => engine.unload();
    return generate;
  },
  // Удаляется только модель Qwen этого расширения, старые кэши LFM не затрагиваются.
  clearFiles: () => deleteModelAllInfoInCache(MODEL, appConfig),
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
  } catch (error) { self.postMessage({ id, error:error?.message || 'Модель недоступна.' }); }
};
