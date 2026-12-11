import { env, pipeline } from '@huggingface/transformers';
import { runTestTool } from './tool-call.mjs';

env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('ort/');
env.backends.onnx.wasm.numThreads = 1;
const $ = (selector) => document.querySelector(selector);
const log = (message) => { $('#log').textContent += `${message}\n`; };
const status = (message) => { $('#status').textContent = message; };
const bytes = (value) => `${(value / 1024 / 1024).toFixed(1)} МБ`;
const bar = $('#progress');

$('#start').addEventListener('click', async () => {
  $('#start').disabled = true;
  $('#log').textContent = '';
  $('#detail').textContent = '';
  bar.hidden = true;
  status('Проверяем WebGPU…');
  const start = performance.now();
  let lastEvent = start;
  const timer = setInterval(() => {
    const now = performance.now();
    $('#timer').textContent = `Прошло: ${Math.floor((now - start) / 1000)} с. Последнее изменение: ${Math.floor((now - lastEvent) / 1000)} с назад.`;
  }, 1000);
  let generator;
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU недоступен');
    log(`WebGPU доступен; shader-f16: ${adapter.features.has('shader-f16')}`);
    status('Подготавливаем загрузку файлов модели…');
    generator = await pipeline('text-generation', 'onnx-community/LFM3-1.7B-ONNX', {
      device: 'webgpu', dtype: 'q4f16',
      progress_callback: (item) => {
        if (item.status === 'initiate' || item.status === 'download') {
          lastEvent = performance.now();
          log(`${item.status === 'initiate' ? 'Запрошен' : 'Загружается'}: ${item.file}`);
          status('Загружаем файлы модели…');
          $('#detail').textContent = `Файл: ${item.file}. Ожидаем данные.`;
          bar.hidden = false;
          bar.removeAttribute('value');
        }
        if (item.status === 'done') { lastEvent = performance.now(); log(`Загружен: ${item.file}`); }
        if (item.status === 'progress') {
          lastEvent = performance.now();
          status('Загружаем файлы модели…');
          bar.hidden = false;
          const known = Number.isFinite(item.total) && item.total > 0;
          if (known) { bar.max = item.total; bar.value = Math.min(item.loaded || 0, item.total); }
          else bar.removeAttribute('value');
          $('#detail').textContent = `Файл: ${item.file} · ${bytes(item.loaded || 0)}${known ? ` из ${bytes(item.total)} (${Math.min(100, item.loaded / item.total * 100).toFixed(1)}%)` : ' · размер неизвестен'}`;
        }
      },
    });
    lastEvent = performance.now();
    bar.hidden = true;
    $('#detail').textContent = '';
    log(`Модель готова за ${((performance.now() - start) / 1000).toFixed(1)} с`);
    status('Модель загружена. Проверяем ответ на русском…');
    const generationStart = performance.now();
    const result = await generator([{ role: 'user', content: 'Объясни в одном предложении по-русски, что такое инвестиционный фонд.' }], { max_new_tokens: 128, do_sample: false, tokenizer_encode_kwargs: { enable_thinking: false } });
    log(`Ответ на русском за ${((performance.now() - generationStart) / 1000).toFixed(1)} с`);
    log(JSON.stringify(result, null, 2));
    status('Проверяем вызов инструмента…');
    const toolStart = performance.now();
    const toolResult = await generator([{ role: 'user', content: 'Узнай цену фонда LQDT с помощью доступного инструмента.' }], {
      tools: [{ type: 'function', function: { name: 'get_fund_price', description: 'Возвращает цену фонда по его тикеру.', parameters: { type: 'object', properties: { ticker: { type: 'string', description: 'Тикер фонда' } }, required: ['ticker'] } } }],
      max_new_tokens: 128, do_sample: false, tokenizer_encode_kwargs: { enable_thinking: false },
    });
    log(`Проверка инструмента за ${((performance.now() - toolStart) / 1000).toFixed(1)} с`);
    log(JSON.stringify(toolResult, null, 2));
    const toolText = toolResult?.[0]?.generated_text?.at(-1)?.content;
    log(`Разбор и выполнение на фиктивных данных: ${JSON.stringify(runTestTool(toolText))}`);
    status('Проверка завершена. Откройте подробности, чтобы увидеть результаты.');
    $('details').open = true;
  } catch (error) {
    bar.hidden = true;
    status('Проверка не удалась. Скопируйте ошибку из подробностей.');
    log(`Ошибка: ${error?.stack || error}`);
    $('details').open = true;
  } finally {
    clearInterval(timer);
    if (generator) await generator.dispose();
    $('#start').disabled = false;
  }
});
