// Run from the repository root. Only this allowlist is shipped.
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';

const build = Bun.spawnSync(['bun', 'build.mjs'], { cwd: 'extension', stdout: 'inherit', stderr: 'inherit' });
if (build.exitCode !== 0) throw new Error('Extension build failed');

const files = [
  ...['manifest.json', 'background.js', 'site-context.mjs', 'panel.html', 'panel.css', 'bundle.js', 'runtime.html', 'runtime.js', 'model-bundle.js', 'qwen.wasm', 'logo.png'].map(name => [`extension/${name}`, `mayachok/${name}`]),
  ['docs/release-install.md', 'mayachok/INSTALL.md'],
  ['docs/release-notices.md', 'mayachok/THIRD-PARTY-NOTICES.md'],
  ['experiments/webllm-mv3/node_modules/@mlc-ai/web-llm/LICENSE', 'mayachok/licenses/Apache-2.0.txt'],
  ['experiments/webllm-mv3/node_modules/loglevel/LICENSE-MIT', 'mayachok/licenses/loglevel-MIT.txt'],
];

// The unbundled service worker must never refer to a module omitted from the ZIP.
const included = new Set(files.map(([, target]) => target));
const background = await Bun.file('extension/background.js').text();
for (const match of background.matchAll(/\bfrom\s+['"]\.\/([^'"]+)['"]/g)) {
  if (!included.has(`mayachok/${match[1]}`)) throw new Error(`Missing service worker dependency: ${match[1]}`);
}

// ZIP32, stored entries, fixed DOS timestamp (1980-01-01) and UTF-8 filenames.
// Stable metadata and allowlisted inputs make identical builds byte-for-byte identical.
const local = [], central = [];
let offset = 0;
for (const [source, target] of files) {
  const data = Buffer.from(await Bun.file(source).arrayBuffer());
  const name = Buffer.from(target, 'utf8');
  if (data.length > 0xffffffff || offset + data.length > 0xffffffff) throw new Error('ZIP32 size limit exceeded');
  const crc = Bun.hash.crc32(data);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6);
  header.writeUInt16LE(0x21, 12); header.writeUInt32LE(crc, 14); header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26);
  local.push(header, name, data);
  const record = Buffer.alloc(46);
  record.writeUInt32LE(0x02014b50, 0); record.writeUInt16LE(20, 4); record.writeUInt16LE(20, 6);
  record.writeUInt16LE(0x800, 8); record.writeUInt16LE(0x21, 14); record.writeUInt32LE(crc, 16);
  record.writeUInt32LE(data.length, 20); record.writeUInt32LE(data.length, 24); record.writeUInt16LE(name.length, 28);
  record.writeUInt32LE(offset, 42); central.push(record, name);
  offset += header.length + name.length + data.length;
}
const directory = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
const archive = Buffer.concat([...local, directory, end]);
await mkdir('artifacts', { recursive: true });
await Bun.write('artifacts/mayachok.zip', archive);
const digest = createHash('sha256').update(archive).digest('hex');
await Bun.write('artifacts/mayachok.zip.sha256', `${digest}  mayachok.zip\n`);
console.log(`artifacts/mayachok.zip: ${archive.length} bytes, SHA-256 ${digest}`);
