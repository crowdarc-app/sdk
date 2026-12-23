import { fileURLToPath } from 'node:url';
import { glbSummary } from '../pack.ts';
import { checkPacks } from './index.ts';

/**
 * `pnpm --filter @platform/arcade-kit check-packs [folder]`: check every pack under `packs/` (or
 * the folder given) and say what is wrong, one line per problem.
 */
const root = process.argv[2] ?? fileURLToPath(new URL('../../packs/', import.meta.url));
const results = checkPacks(root);
let bad = 0;
if (results.length === 0) console.log(`No packs in ${root}`);
for (const r of results) {
  // Every model, checked or not: what an artist tunes against the budgets.
  const models = () => {
    for (const [key, g] of Object.entries(r.models ?? {}))
      console.log(`       model ${key}: ${glbSummary(g)}`);
  };
  if (r.problems.length === 0) {
    const p = r.pack;
    console.log(
      `ok   ${r.id}: ${Object.keys(p?.images ?? {}).length} images, ` +
        `${Object.keys(p?.backgrounds ?? {}).length} backgrounds, ` +
        `${Object.keys(p?.maps ?? {}).length} maps, ` +
        `${Object.keys(p?.sounds ?? {}).length} sounds, ` +
        `${Object.keys(p?.models ?? {}).length} models`,
    );
    models();
    continue;
  }
  bad += 1;
  console.log(`FAIL ${r.id}`);
  for (const p of r.problems) console.log(`     ${p.at}: ${p.message}`);
  models();
}
process.exitCode = bad > 0 ? 1 : 0;
