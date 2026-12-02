/**
 * Rewrite every marked code block in docs/sdk from the file it names:
 *
 *   pnpm docs:sdk
 *
 * Run it after changing the starter game, an example or a signature file; `pnpm test` fails
 * until the docs show the code as it is.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sync } from '../src/snippets.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const dir = join(root, 'docs/sdk');
for (const name of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
  const path = join(dir, name);
  const before = readFileSync(path, 'utf8');
  const after = sync(before, root);
  if (after !== before) {
    writeFileSync(path, after);
    console.log(`updated docs/sdk/${name}`);
  }
}
