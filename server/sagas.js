// Bundled, hand-written sagas (data/sagas/*.json): the offline story and the fallback for every AI failure.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSaga } from './schema.js';
// Static imports, so a serverless bundler (Vercel) ships the sagas with the function; a directory scan alone
// would be invisible to its file tracing.
import ashenCrown from '../data/sagas/01-ashen-crown.json' with { type: 'json' };
import drownedBells from '../data/sagas/02-drowned-bells.json' with { type: 'json' };
import winterRose from '../data/sagas/03-winter-rose.json' with { type: 'json' };

const BUNDLED = [['01-ashen-crown.json', ashenCrown], ['02-drowned-bells.json', drownedBells], ['03-winter-rose.json', winterRose]];

export const SAGA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'sagas');

/** Load and validate every bundled saga; invalid files are skipped with a warning (never crash the server). */
export function loadBundledSagas(dir = SAGA_DIR) {
  let entries = [];
  if (dir === SAGA_DIR) {
    entries = BUNDLED.map(([f, raw]) => [f, () => structuredClone(raw)]);
  } else {
    try {
      entries = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
        .map((f) => [f, () => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))]);
    } catch {
      return [];
    }
  }
  const out = [];
  for (const [f, read] of entries) {
    try {
      const raw = read();
      const v = validateSaga(raw, { requireBetrayals: true });
      if (!v.ok) {
        console.warn(`[ember] bundled saga ${f} is invalid: ${v.errors.slice(0, 3).join(' | ')}`);
        continue;
      }
      out.push(v.saga);
    } catch (err) {
      console.warn(`[ember] bundled saga ${f} could not be read: ${err && err.name}`);
    }
  }
  return out;
}
