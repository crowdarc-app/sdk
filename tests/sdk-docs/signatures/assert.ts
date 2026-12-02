/**
 * Compile-time checks that the signatures shown in docs/sdk/api-reference.md are the real ones.
 * Each signature file declares the documented shape and then asserts it against the export; if a
 * package changes a type, `pnpm typecheck` fails here until the doc changes too.
 */

/** True only when A and B are the same type (not merely assignable to each other). */
export type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** Same keys, and each assignable to the other. For zod-inferred types, whose spelling differs. */
export type Same<A, B> =
  Equal<keyof A, keyof B> extends true
    ? [A] extends [B]
      ? [B] extends [A]
        ? true
        : false
      : false
    : false;

/** Same public members (classes: private members never appear in `keyof`). */
export type SameMembers<A, B> =
  Equal<keyof A, keyof B> extends true
    ? { [K in keyof A & keyof B]: Equal<A[K], B[K]> }[keyof A & keyof B] extends true
      ? true
      : false
    : false;

export type Expect<T extends true> = T;
