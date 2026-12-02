import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { anchors, findBlocks, resolve } from './snippets.ts';

/**
 * docs/sdk cannot drift from the code:
 *
 * - every TypeScript sample is a marked snippet of a real file that `pnpm typecheck` compiles
 *   (and that a test runs), and the block shows that file's code exactly (`pnpm docs:sdk` fixes it);
 * - every relative link and `#anchor` resolves;
 * - the API reference names every public export of the SDK packages, so a new export cannot ship
 *   undocumented.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const docsDir = join(root, 'docs/sdk');
const docs = readdirSync(docsDir)
  .filter((f) => f.endsWith('.md'))
  .sort()
  .map((name) => ({
    name,
    path: join(docsDir, name),
    text: readFileSync(join(docsDir, name), 'utf8'),
  }));

const TS = new Set(['ts', 'typescript', 'tsx']);

describe('docs/sdk code samples', () => {
  it('exist', () => {
    expect(docs.map((d) => d.name)).toEqual(
      expect.arrayContaining([
        'README.md',
        'overview.md',
        'first-game.md',
        'api-reference.md',
        'testing.md',
        'rules.md',
        'proposals.md',
      ]),
    );
  });

  it('are all real code: every TypeScript block is a snippet of a compiled file', () => {
    const typedByHand = docs.flatMap((d) =>
      findBlocks(d.text)
        .filter((b) => TS.has(b.lang) && b.ref === null)
        .map((b) => `${d.name}:${b.line}`),
    );
    expect(typedByHand, 'add <!-- snippet: path#region --> above these blocks').toEqual([]);
  });

  for (const d of docs) {
    it(`${d.name}: every snippet shows its file exactly (run \`pnpm docs:sdk\` to refresh)`, () => {
      for (const b of findBlocks(d.text)) {
        if (b.ref === null) continue;
        expect(b.content, `${d.name}:${b.line} <- ${b.ref}`).toBe(resolve(root, b.ref));
      }
    });
  }
});

describe('docs/sdk links', () => {
  const withoutCode = (md: string) => md.replace(/^(`{3,}|~{3,})[\s\S]*?^\1\s*$/gm, '');
  const anchorsOf = new Map<string, Set<string>>();
  const anchorsFor = (path: string) => {
    let set = anchorsOf.get(path);
    if (!set) {
      set = anchors(readFileSync(path, 'utf8'));
      anchorsOf.set(path, set);
    }
    return set;
  };

  for (const d of docs) {
    it(`${d.name}: every relative link and anchor resolves`, () => {
      const broken: string[] = [];
      for (const m of withoutCode(d.text).matchAll(/\]\(([^)\s]+)\)/g)) {
        const href = m[1] ?? '';
        if (/^[a-z]+:/i.test(href)) continue; // https:, mailto:
        const [path = '', anchor] = href.split('#');
        const target = path === '' ? d.path : normalize(join(dirname(d.path), path));
        if (!existsSync(target)) {
          broken.push(`${href} (no ${relative(root, target)})`);
        } else if (anchor && target.endsWith('.md') && !anchorsFor(target).has(anchor)) {
          broken.push(`${href} (no heading #${anchor})`);
        }
      }
      expect(broken).toEqual([]);
    });
  }
});

describe('the API reference', () => {
  const reference = docs.find((d) => d.name === 'api-reference.md')?.text ?? '';

  /** The names a package's index.ts makes public. */
  function exportsOf(pkg: string): string[] {
    const src = join(root, 'packages', pkg, 'src');
    const declared = (file: string) =>
      [
        ...readFileSync(join(src, file), 'utf8').matchAll(
          /^export (?:declare )?(?:const|function|class|interface|type|abstract class) ([A-Za-z_]\w*)/gm,
        ),
      ].map((m) => m[1] as string);
    const names: string[] = [];
    const index = readFileSync(join(src, 'index.ts'), 'utf8');
    for (const m of index.matchAll(/^export \* from '\.\/([\w-]+\.ts)';/gm)) {
      names.push(...declared(m[1] as string));
    }
    for (const m of index.matchAll(/^export \{([^}]*)\} from '\.\/[\w-]+\.ts';/gm)) {
      for (const part of (m[1] as string).split(',')) {
        const name = part.trim().replace(/^type\s+/, '');
        if (name) names.push(name);
      }
    }
    return names;
  }

  for (const pkg of ['game-sdk', 'game-runtime', 'simulator', 'event-gateway', 'event-contracts']) {
    it(`names every export of @platform/${pkg}`, () => {
      const names = exportsOf(pkg);
      expect(names.length).toBeGreaterThan(0);
      const missing = names.filter((n) => !reference.includes(`\`${n}\``));
      expect(missing, 'document these in docs/sdk/api-reference.md').toEqual([]);
    });
  }
});
