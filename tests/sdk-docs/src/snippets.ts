import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Code samples in docs/sdk are never typed by hand: each one is a marker naming a real file (and
 * optionally a `// #region name` in it) followed by a fenced block holding that code.
 *
 *     <!-- snippet: games/starter/src/game.ts#validate -->
 *     ```ts
 *     ...the region, exactly...
 *     ```
 *
 * The files are compiled by `pnpm typecheck` and most are run by `pnpm test`, so a sample in the
 * docs compiles because it is the compiled code. `docs.test.ts` fails when a block and its file
 * differ; `pnpm docs:sdk` rewrites the blocks from the files.
 */
export interface Block {
  /** 1-based line of the opening fence. */
  line: number;
  lang: string;
  /** `path[#region]` from the marker on the line above, or `null` when there is none. */
  ref: string | null;
  /** The text between the fences, without a trailing newline. */
  content: string;
  /** Line indexes (0-based) of the opening and closing fence. */
  open: number;
  close: number;
}

const MARKER = /^<!--\s*snippet:\s*(\S+)\s*-->\s*$/;
const FENCE = /^(`{3,}|~{3,})([\w-]*)\s*$/;
const REGION = /^\s*\/\/ #(end)?region(?:\s+(\S+))?\s*$/;

export function findBlocks(markdown: string): Block[] {
  const lines = markdown.split('\n');
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i] ?? '');
    if (!open) continue;
    const fence = open[1] ?? '```';
    let close = i + 1;
    while (close < lines.length && (lines[close] ?? '').trim() !== fence) close++;
    if (close >= lines.length) throw new Error(`unclosed code fence at line ${i + 1}`);
    const marker = MARKER.exec(lines[i - 1] ?? '');
    blocks.push({
      line: i + 1,
      lang: open[2] ?? '',
      ref: marker?.[1] ?? null,
      content: lines.slice(i + 1, close).join('\n'),
      open: i,
      close,
    });
    i = close;
  }
  return blocks;
}

/** Remove the common leading indentation of the non-empty lines. */
function dedent(lines: string[]): string[] {
  const indents = lines.filter((l) => l.trim() !== '').map((l) => /^ */.exec(l)?.[0].length ?? 0);
  const cut = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(cut));
}

/** The region `name` of `source` (or all of it), with every region marker line removed. */
export function extract(source: string, name: string | null, label = 'source'): string {
  let lines = source.replace(/\n$/, '').split('\n');
  if (name !== null) {
    const starts = lines.flatMap((l, i) => {
      const m = REGION.exec(l);
      return m && !m[1] && m[2] === name ? [i] : [];
    });
    if (starts.length !== 1) {
      throw new Error(`${label}: expected one "// #region ${name}", found ${starts.length}`);
    }
    const start = starts[0] as number;
    const end = lines.findIndex((l, i) => {
      const m = REGION.exec(l);
      return i > start && m?.[1] === 'end' && m[2] === name;
    });
    if (end < 0) throw new Error(`${label}: "// #region ${name}" has no "// #endregion ${name}"`);
    lines = lines.slice(start + 1, end);
  }
  return dedent(lines.filter((l) => !REGION.test(l))).join('\n');
}

/** Resolve `path[#region]` (relative to the repository root) to the code it names. */
export function resolve(root: string, ref: string): string {
  const [path = '', region = null] = ref.split('#');
  const file = join(root, path);
  if (!existsSync(file)) throw new Error(`snippet ${ref}: no file ${path}`);
  return extract(readFileSync(file, 'utf8'), region, path);
}

/** The markdown with every marked block replaced by the code it names. */
export function sync(markdown: string, root: string): string {
  const lines = markdown.split('\n');
  const blocks = findBlocks(markdown).filter((b) => b.ref !== null);
  for (const b of [...blocks].reverse()) {
    const code = resolve(root, b.ref as string).split('\n');
    lines.splice(b.open + 1, b.close - b.open - 1, ...code);
  }
  return lines.join('\n');
}

/** GitHub's heading anchors: lower case, punctuation dropped, spaces to dashes, repeats numbered. */
export function anchors(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (FENCE.test(line)) inFence = !inFence;
    const heading = !inFence && /^#{1,6}\s+(.*)$/.exec(line);
    if (!heading) continue;
    const base = (heading[1] ?? '')
      .replace(/`/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n === 0 ? base : `${base}-${n}`);
  }
  return out;
}
