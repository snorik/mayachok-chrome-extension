import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { build } from '../experiments/lfm3-mv3/node_modules/esbuild/lib/main.js';

await build({ entryPoints: ['panel.js'], bundle: true, format: 'esm', platform: 'browser', outfile: 'bundle.js', nodePaths: ['../experiments/lfm3-mv3/node_modules'] });
await build({ entryPoints: ['model-worker.js'], bundle: true, format: 'esm', platform: 'browser', outfile: 'model-bundle.js', nodePaths: ['../experiments/lfm3-mv3/node_modules'] });
const source = '../experiments/lfm3-mv3/node_modules/onnxruntime-web/dist';
await mkdir('ort', { recursive: true });
const files = (await readdir(source)).filter((file) => /^ort-wasm-simd-threaded(?:\.(?:asyncify|jsep|jspi))?\.(?:mjs|wasm)$/.test(file));
if (files.length !== 8) throw new Error(`Ожидалось 8 файлов ONNX Runtime, найдено ${files.length}`);
await Promise.all(files.map((file) => copyFile(`${source}/${file}`, `ort/${file}`)));
console.log(`Собрана панель; файлов ONNX Runtime: ${files.length}`);
