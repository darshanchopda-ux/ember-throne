// Ember Throne server: serves the game (three.js from node_modules via an import map) and the AI endpoints.
// AI keys live only here and are never sent to the browser or logged.
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { rateLimit } from './server/limits.js';
import { createApi } from './server/api.js';
import { mountAnalytics } from './server/analytics.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(path.join(ROOT, '.env'));

/** CSP hashes for the inline <script type="importmap"> blocks in index.html (no 'unsafe-inline'). */
function inlineScriptHashes(html) {
  const out = [];
  const re = /<script type="importmap">([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) out.push(`'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
  return out.join(' ');
}

export function createApp(options = {}) {
  const app = express();
  const api = createApi(options);
  app.locals.api = api;
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const hashes = inlineScriptHashes(indexHtml);

  if (process.env.EMBER_TRUST_PROXY === '1' || process.env.VERCEL) app.set('trust proxy', 1); // behind Vercel's proxy, rate-limit by the real client IP
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      // 'wasm-unsafe-eval' lets the meshopt decoder compile its WebAssembly (it does not allow JavaScript eval)
      `script-src 'self' 'wasm-unsafe-eval' ${hashes}`,
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "connect-src 'self' blob:", // textures embedded in the .glb dragon are read from blob: URLs
      "worker-src 'self' blob:",
      "media-src 'self' blob: data:",
      "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
    ].join('; '));
    next();
  });

  app.use('/api', rateLimit({ windowMs: 60_000, max: 120 }));
  app.use('/api', express.json({ limit: '48kb' }));
  api.mount(app);
  mountAnalytics(app);
  app.use('/api', (err, req, res, next) => {
    if (err) return res.status(err.status === 413 ? 413 : 400).json({ error: 'bad_request' });
    next();
  });

  // three.js straight from node_modules: only the ES module build and the addons are exposed.
  const three = path.join(ROOT, 'node_modules', 'three');
  app.use('/vendor/three/build', express.static(path.join(three, 'build'), { immutable: true, maxAge: '7d' }));
  app.use('/vendor/three/examples/jsm', express.static(path.join(three, 'examples', 'jsm'), { immutable: true, maxAge: '7d' }));
  // rendering add-ons, served straight from node_modules like three itself
  const mod = (p) => path.join(ROOT, 'node_modules', p);
  app.use('/vendor/n8ao', express.static(mod('n8ao/dist'), { immutable: true, maxAge: '7d' }));
  app.use('/vendor/postprocessing', express.static(mod('postprocessing/build'), { immutable: true, maxAge: '7d' }));
  app.use('/vendor/ez-tree', express.static(mod('@dgreenheck/ez-tree/build'), { immutable: true, maxAge: '7d' }));
  app.use(express.static(path.join(ROOT, 'public')));
  return app;
}

function loadDotEnv(file) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (!m || line.trim().startsWith('#')) continue;
      if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* no .env */ }
}

// Vercel (zero-config Express) imports this module and uses its default export as the request handler.
// express.static is ignored there: `npm run build` (scripts/vendor.mjs) copies three.js and the rendering
// add-ons into public/vendor, which Vercel's CDN serves with everything else in public/.
const app = createApp();
export default app;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => {
    const s = app.locals.api.status();
    console.log(`Ember Throne on http://localhost:${port}  (${s.ai ? `AI: ${s.provider} / ${s.model}` : 'offline mode: no AI configured'})`);
  });
}
