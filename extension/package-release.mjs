// Run from the repository root. Only this allowlist is shipped.
import { createHash } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';

const build = Bun.spawnSync(['bun', 'run', 'build'], { cwd: 'extension', stdout: 'inherit', stderr: 'inherit' });
if (build.exitCode !== 0) throw new Error('Extension build failed');

const chunks = (await readdir('extension/dist/chunks'))
  .filter((name) => /^[a-zA-Z0-9_-]+\.js$/.test(name))
  .sort()
  .map((name) => `chunks/${name}`);

const files = [
  ...[
    'manifest.json',
    'background.js',
    'panel.html',
    'panel.css',
    'bundle.js',
    'runtime.html',
    'runtime.js',
    'model-bundle.js',
    'qwen.wasm',
    'logo.png',
    ...chunks,
  ].map((name) => [`extension/dist/${name}`, `mayachok/${name}`]),
  ['docs/release-install.md', 'mayachok/INSTALL.md'],
  ['docs/release-notices.md', 'mayachok/THIRD-PARTY-NOTICES.md'],
  ['extension/node_modules/@mlc-ai/web-llm/LICENSE', 'mayachok/licenses/Apache-2.0.txt'],
  ['extension/node_modules/loglevel/LICENSE-MIT', 'mayachok/licenses/loglevel-MIT.txt'],
];

// Check the imports of every entry and shared chunk against the release allowlist.
const included = new Set(files.map(([, target]) => target));
const scanner = new Bun.Transpiler({ loader: 'js' });
for (const [source, target] of files) {
  if (!target.endsWith('.js')) continue;
  for (const { path } of scanner.scanImports(await Bun.file(source).text())) {
    const dependency = new URL(path, 'file:///' + target).pathname.slice(1);
    if (!included.has(dependency)) throw new Error(`Missing dependency: ${target} → ${path}`);
  }
}

// ZIP32, stored entries, fixed DOS timestamp (1980-01-01) and UTF-8 filenames.
// Stable metadata and allowlisted inputs make identical builds byte-for-byte identical.
const local = [],
  central = [];
let offset = 0;
for (const [source, target] of files) {
  const data = Buffer.from(await Bun.file(source).arrayBuffer());
  const name = Buffer.from(target, 'utf8');
  if (data.length > 0xffffffff || offset + data.length > 0xffffffff) throw new Error('ZIP32 size limit exceeded');
  const crc = Bun.hash.crc32(data);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x800, 6);
  header.writeUInt16LE(0x21, 12);
  header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(name.length, 26);
  local.push(header, name, data);
  const record = Buffer.alloc(46);
  record.writeUInt32LE(0x02014b50, 0);
  record.writeUInt16LE(20, 4);
  record.writeUInt16LE(20, 6);
  record.writeUInt16LE(0x800, 8);
  record.writeUInt16LE(0x21, 14);
  record.writeUInt32LE(crc, 16);
  record.writeUInt32LE(data.length, 20);
  record.writeUInt32LE(data.length, 24);
  record.writeUInt16LE(name.length, 28);
  record.writeUInt32LE(offset, 42);
  central.push(record, name);
  offset += header.length + name.length + data.length;
}
const directory = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(directory.length, 12);
end.writeUInt32LE(offset, 16);
const archive = Buffer.concat([...local, directory, end]);
await mkdir('artifacts', { recursive: true });
await Bun.write('artifacts/mayachok.zip', archive);
const digest = createHash('sha256').update(archive).digest('hex');
await Bun.write('artifacts/mayachok.zip.sha256', `${digest}  mayachok.zip\n`);
console.log(`artifacts/mayachok.zip: ${archive.length} bytes, SHA-256 ${digest}`);
