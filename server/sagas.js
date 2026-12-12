// Bundled, hand-written sagas (data/sagas/*.json): the offline story and the fallback for every AI failure.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSaga } from './schema.js';

export const SAGA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'sagas');

/** Load and validate every bundled saga; invalid files are skipped with a warning (never crash the server). */
export function loadBundledSagas(dir = SAGA_DIR) {
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const f of files) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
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
