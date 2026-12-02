import type { StatePatchOp } from './protocol.ts';

/**
 * Structural diff and patch for authoritative state (plan §6.4–6.5, `state.delta`).
 *
 * State must be plain JSON: objects, arrays, strings, finite numbers, booleans, null. `undefined`
 * counts as "absent". The reducer contract (new objects for changed branches, shared references for
 * unchanged ones) lets `diffState` skip whole subtrees by reference, so a delta costs what changed,
 * not the size of the state.
 */
const escapeKey = (key: string) => key.replace(/~/g, '~0').replace(/\//g, '~1');
const unescapeKey = (segment: string) => segment.replace(/~1/g, '/').replace(/~0/g, '~');

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function diffInto(prev: unknown, next: unknown, path: string, ops: StatePatchOp[]): void {
  if (Object.is(prev, next)) return;
  if (isObject(prev) && isObject(next)) {
    for (const key of Object.keys(prev)) {
      if (prev[key] !== undefined && next[key] === undefined) {
        ops.push({ op: 'remove', path: `${path}/${escapeKey(key)}` });
      }
    }
    for (const key of Object.keys(next)) {
      const value = next[key];
      if (value === undefined) continue;
      const child = `${path}/${escapeKey(key)}`;
      if (prev[key] === undefined) ops.push({ op: 'add', path: child, value });
      else diffInto(prev[key], value, child, ops);
    }
    return;
  }
  if (Array.isArray(prev) && Array.isArray(next) && prev.length === next.length) {
    for (let i = 0; i < next.length; i++) diffInto(prev[i], next[i], `${path}/${i}`, ops);
    return;
  }
  // A primitive changed, a type changed, or an array changed length: replace that value.
  ops.push({ op: 'replace', path, value: next });
}

/**
 * Operations that turn `prev` into `next`. Both roots must be objects (a root type change cannot be
 * expressed as a JSON Pointer patch; send a snapshot instead).
 */
export function diffState(prev: unknown, next: unknown): StatePatchOp[] {
  if (!isObject(prev) || !isObject(next))
    throw new TypeError('diffState: both roots must be objects');
  const ops: StatePatchOp[] = [];
  diffInto(prev, next, '', ops);
  return ops;
}

function copyContainer(value: unknown, path: string): Obj | unknown[] {
  if (Array.isArray(value)) return value.slice();
  if (isObject(value)) return { ...value };
  throw new Error(`applyPatch: ${path} is not a container`);
}

/**
 * Apply operations without mutating `doc`: every container on a changed path is copied, everything
 * else is shared. Throws on a path whose parent does not exist (the client should then resync).
 */
export function applyPatch<T>(doc: T, ops: readonly StatePatchOp[]): T {
  let root: unknown = doc;
  for (const op of ops) {
    const segments = op.path.split('/').slice(1).map(unescapeKey);
    if (segments.length === 0) throw new Error('applyPatch: the root cannot be patched');
    const nextRoot = copyContainer(root, '/');
    let parent: Obj | unknown[] = nextRoot;
    for (let i = 0; i < segments.length - 1; i++) {
      const key = segments[i] as string;
      const child = Array.isArray(parent) ? parent[Number(key)] : parent[key];
      if (child === undefined) throw new Error(`applyPatch: missing parent at ${op.path}`);
      const copy = copyContainer(child, op.path);
      if (Array.isArray(parent)) parent[Number(key)] = copy;
      else parent[key] = copy;
      parent = copy;
    }
    const last = segments[segments.length - 1] as string;
    if (op.op === 'remove') {
      if (Array.isArray(parent)) parent.splice(Number(last), 1);
      else delete parent[last];
    } else if (Array.isArray(parent)) {
      if (last === '-') parent.push(op.value);
      else parent[Number(last)] = op.value;
    } else {
      parent[last] = op.value;
    }
    root = nextRoot;
  }
  return root as T;
}
