import { CreateMLCEngine, prebuiltAppConfig } from '@mlc-ai/web-llm';
import { requestStructuredCall } from './tool-adapter.mjs';
const gemma = new URLSearchParams(location.search).get('model') === 'gemma';
const id = gemma ? 'gemma-4-E2B-it-q4f16_1-MLC' : 'Qwen3.5-4B-q4f16_1-MLC';
const revision = gemma ? '633df598b7a473759367855273c63912c9e2bc9a' : '44b42469f9e192814bfd90440e3b377d89ba7a13';
const record = prebuiltAppConfig.model_list.find(item => item.model_id === id);
const log = document.querySelector('#log');
window.results = { events: [], record };
function report(event, data) { window.results.events.push({event, data, time: performance.now()}); log.textContent = JSON.stringify(window.results, null, 2); }
window.probeCall = (tool, question) => requestStructuredCall(window.engine, tool, question);
window.runTest = async () => {
  const start = performance.now();
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    report('gpu', { available: !!adapter, features: adapter ? [...adapter.features] : [] });
    const appConfig = { model_list: [{ ...record, model: `${record.model}/resolve/${revision}/`, model_lib: chrome.runtime.getURL(gemma ? 'gemma.wasm' : 'qwen.wasm') }] };
    const engine = await CreateMLCEngine(id, { appConfig, initProgressCallback: p => report('progress', p) });
    window.engine = engine;
    report('ready', { ms: performance.now() - start });
    const t = performance.now();
    const answer = await engine.chat.completions.create({ messages: [{role:'user', content:'Объясни по-русски, что такое просадка, в двух предложениях.'}], max_tokens: 160, temperature: 0 });
    report('answer', { ms: performance.now() - t, answer });
    const tool = {type:'function',function:{name:'find_fund',description:'Найти фонд по тикеру',parameters:{type:'object',properties:{ticker:{type:'string'}},required:['ticker'],additionalProperties:false}}};
    const t2 = performance.now();
    const call = await requestStructuredCall(engine, tool, 'Найди фонд с тикером LQDT.');
    report('structured-call', { ms: performance.now() - t2, call });
  } catch (error) { report('error', { message: String(error), stack: error.stack }); }
};
