// Copies the browser modules the game imports (see the import map in public/index.html) from node_modules into
// public/vendor, for hosts that only serve static files from public/ (Vercel). Local `npm start` does not need it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NM = path.join(ROOT, 'node_modules');
const OUT = path.join(ROOT, 'public', 'vendor');

const copies = [
  ['three/build/three.module.js', 'three/build/three.module.js'],
  ['three/build/three.core.js', 'three/build/three.core.js'],
  ['three/examples/jsm', 'three/examples/jsm'],
  ['n8ao/dist/N8AO.js', 'n8ao/N8AO.js'],
  ['postprocessing/build/index.js', 'postprocessing/index.js'],
  ['@dgreenheck/ez-tree/build/ez-tree.es.js', 'ez-tree/ez-tree.es.js'],
];

fs.rmSync(OUT, { recursive: true, force: true });
let bytes = 0;
for (const [from, to] of copies) {
  const src = path.join(NM, from);
  const dst = path.join(OUT, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
  const walk = (p) => (fs.statSync(p).isDirectory() ? fs.readdirSync(p).reduce((s, f) => s + walk(path.join(p, f)), 0) : fs.statSync(p).size);
  bytes += walk(dst);
}
console.log(`vendor: copied ${copies.length} entries (${(bytes / 1e6).toFixed(1)} MB) into public/vendor`);
