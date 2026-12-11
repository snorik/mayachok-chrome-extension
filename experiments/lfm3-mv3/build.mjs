import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { build } from 'esbuild';

await build({ entryPoints: ['test.js'], bundle: true, format: 'esm', platform: 'browser', outfile: 'bundle.js' });
const source = 'node_modules/onnxruntime-web/dist';
await mkdir('ort', { recursive: true });
const files = (await readdir(source)).filter((file) => /^ort-wasm-simd-threaded(?:\.(?:asyncify|jsep|jspi))?\.(?:mjs|wasm)$/.test(file));
if (files.length !== 8) throw new Error(`Ожидалось 8 файлов ONNX Runtime, найдено ${files.length}`);
await Promise.all(files.map((file) => copyFile(`${source}/${file}`, `ort/${file}`)));
console.log(`Собран стенд; файлов ONNX Runtime: ${files.length}`);
