// Bundle + minify src/ into dist/ with content-hashed names. Fails if lab or tool files leak in.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, readdirSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true }); mkdirSync('dist/assets', { recursive: true });
const r = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'esm', write: false, target: 'es2020',
  alias: { 'three/addons/BufferGeometryUtils.js': './node_modules/three/examples/jsm/utils/BufferGeometryUtils.js' } });
const js = r.outputFiles[0].contents, h = createHash('sha256').update(js).digest('hex').slice(0, 10);
writeFileSync(`dist/assets/main.${h}.js`, js);
let html = readFileSync('index.html', 'utf8')
  .replace(/<script type="importmap">[\s\S]*?<\/script>\n?/, '')
  .replace('<script type="module" src="./src/main.js"></script>', `<script type="module" src="./assets/main.${h}.js"></script>`);
writeFileSync('dist/index.html', html);
cpSync('data/world.json', 'dist/data/world.json');
for (const f of readdirSync('dist', { recursive: true })) if (/labs|tools|osm\.json/.test(String(f))) { console.error('leaked:', f); process.exit(1); }
console.log(`dist/ ready: main.${h}.js ${(js.length / 1024).toFixed(0)} KB`);
