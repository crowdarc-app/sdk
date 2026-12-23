import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { glbInfo, looksLikeMp3, webpInfo } from '../files.ts';
import {
  type GlbInfo,
  PACK_LIMITS,
  type Pack,
  type PackFileInfo,
  type PackProblem,
  packFileProblems,
  parsePack,
} from '../pack.ts';

/**
 * Checking pack folders on disk (Node only): `pack.json` against the format, and every file
 * against `pack.json`. The art session runs `pnpm --filter @platform/arcade-kit check-packs`; the
 * kit's tests run it over `packs/` so a pack that breaks the format fails the build.
 */

export interface PackDirResult {
  id: string;
  dir: string;
  pack: Pack | null;
  problems: PackProblem[];
  /** What each model file is (by model key), for the report. */
  models?: Record<string, GlbInfo>;
}

const head = (path: string, n = 64) => {
  const buf = readFileSync(path);
  return new Uint8Array(buf.buffer, buf.byteOffset, Math.min(n, buf.length));
};

/** One pack folder: `<root>/<id>/pack.json` and its files. */
export function checkPackDir(dir: string, id: string): PackDirResult {
  const jsonPath = join(dir, 'pack.json');
  let raw: unknown;
  try {
    const text = readFileSync(jsonPath, 'utf8');
    if (text.length > PACK_LIMITS.jsonBytes)
      return {
        id,
        dir,
        pack: null,
        problems: [{ at: 'pack.json', message: `at most ${PACK_LIMITS.jsonBytes} bytes` }],
      };
    raw = JSON.parse(text);
  } catch (err) {
    return {
      id,
      dir,
      pack: null,
      problems: [
        {
          at: 'pack.json',
          message: err instanceof SyntaxError ? `not valid JSON: ${err.message}` : 'missing',
        },
      ],
    };
  }
  const parsed = parsePack(raw, id);
  if (!parsed.ok) return { id, dir, pack: null, problems: parsed.problems };

  const files = new Map<string, PackFileInfo>();
  const extra: PackProblem[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'pack.json' || name.startsWith('.')) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (!st.isFile()) {
      extra.push({ at: name, message: 'packs have no folders inside' });
      continue;
    }
    if (name.endsWith('.webp')) files.set(name, { bytes: st.size, webp: webpInfo(head(path)) });
    else if (name.endsWith('.mp3'))
      files.set(name, { bytes: st.size, mp3: looksLikeMp3(head(path)) });
    else if (name.endsWith('.glb')) {
      // A model is read whole (at most a few MB): its JSON and its embedded images (ADR-041).
      const buf = readFileSync(path);
      files.set(name, {
        bytes: st.size,
        glb: glbInfo(new Uint8Array(buf.buffer, buf.byteOffset, buf.length)),
      });
    } else if (!/\.(md|txt)$/.test(name))
      extra.push({
        at: name,
        message: 'only .webp, .mp3, .glb, pack.json (and notes in .md) belong here',
      });
  }
  // A licensed model names its source, author and licence in the pack's README (ADR-041).
  const licensed = [
    ...Object.values(parsed.pack.models).map((m) => ({ ...m, group: 'models' })),
    ...Object.values(parsed.pack.maps ?? {}).map((m) => ({ ...m, group: 'maps' })),
  ].filter((m) => m.rights === 'licensed');
  if (licensed.length > 0) {
    let readme = '';
    try {
      readme = readFileSync(join(dir, 'README.md'), 'utf8');
    } catch {
      // No README: every licensed model is reported below.
    }
    for (const m of licensed)
      if (!readme.includes(m.file))
        extra.push({
          at: `${m.group}.${m.key}`,
          message: `is licensed: README.md must name ${m.file} with its source, author and licence`,
        });
  }
  const used = new Set([
    ...Object.values(parsed.pack.images).map((i) => i.file),
    ...Object.values(parsed.pack.maps ?? {}).map((m) => m.file),
    ...Object.values(parsed.pack.backgrounds).map((b) => b.file),
    ...Object.values(parsed.pack.sounds).map((s) => s.file),
    ...Object.values(parsed.pack.models).map((m) => m.file),
  ]);
  for (const name of files.keys())
    if (!used.has(name)) extra.push({ at: name, message: 'not named in pack.json (unused file)' });
  const models: Record<string, GlbInfo> = {};
  for (const m of Object.values(parsed.pack.models)) {
    const g = files.get(m.file)?.glb;
    if (g && typeof g !== 'string') models[m.key] = g;
  }
  return {
    id,
    dir,
    pack: parsed.pack,
    problems: [...packFileProblems(parsed.pack, files), ...extra],
    models,
  };
}

/** Every pack under `root` (each sub-folder is one pack). A missing root has no packs. */
export function checkPacks(root: string): PackDirResult[] {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  return names
    .filter((n) => !n.startsWith('.') && statSync(join(root, n)).isDirectory())
    .sort()
    .map((id) =>
      /^[a-z0-9-]{1,48}$/.test(id)
        ? checkPackDir(join(root, id), id)
        : {
            id,
            dir: join(root, id),
            pack: null,
            problems: [{ at: id, message: 'pack folders use only a-z, 0-9 and -' }],
          },
    );
}
