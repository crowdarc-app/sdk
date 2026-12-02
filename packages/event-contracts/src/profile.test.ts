import { describe, expect, it } from 'vitest';
import { GameEffectSchema } from './effects.ts';
import {
  ActorProfileSchema,
  avatarProxyUrl,
  DISPLAY_NAME_MAX,
  isProxiedAvatarUrl,
  isSafeDisplayName,
  sanitizeDisplayName,
} from './profile.ts';

describe('sanitizeDisplayName', () => {
  it('keeps an ordinary name', () => {
    expect(sanitizeDisplayName('zer0day')).toBe('zer0day');
    expect(sanitizeDisplayName('Ștefan_Ionescu')).toBe('Ștefan_Ionescu');
  });

  it('strips control characters and collapses whitespace', () => {
    expect(sanitizeDisplayName('  ni\u0000ll\u0007 byte\n\t ')).toBe('nill byte');
  });

  it('removes invisible and bidi-spoofing characters', () => {
    // right-to-left override, zero-width space, word joiner, BOM
    expect(sanitizeDisplayName('‮admin​⁠﻿')).toBe('admin');
  });

  it('keeps the zero-width joiner so emoji sequences survive', () => {
    const family = '👨‍👩‍👧';
    expect(sanitizeDisplayName(family)).toBe(family);
  });

  it('truncates by code point, never in the middle of a surrogate pair', () => {
    const long = '😀'.repeat(50);
    const out = sanitizeDisplayName(long);
    expect(Array.from(out)).toHaveLength(DISPLAY_NAME_MAX);
    expect(out).toBe('😀'.repeat(DISPLAY_NAME_MAX));
  });

  it('falls back to a neutral name when nothing printable is left', () => {
    expect(sanitizeDisplayName('​‮ ', 'tiktok-user-12345')).toBe('player-2345');
    expect(sanitizeDisplayName('')).toBe('player-anon');
  });

  it('is idempotent and always produces a name the contract accepts', () => {
    for (const raw of ['x', 'a b  c', '‮foo', '😀'.repeat(40), '   ', 'ÀÉÎ́']) {
      const once = sanitizeDisplayName(raw, 'seed-9999');
      expect(sanitizeDisplayName(once, 'seed-9999')).toBe(once);
      expect(isSafeDisplayName(once)).toBe(true);
    }
  });
});

describe('ActorProfileSchema', () => {
  const base = { actorId: 'tiktok:42', provider: 'tiktok', displayName: 'zer0day' } as const;

  it('accepts a generated or https avatar, or none', () => {
    expect(ActorProfileSchema.safeParse(base).success).toBe(true);
    expect(
      ActorProfileSchema.safeParse({ ...base, avatar: { kind: 'generated', seed: 'tiktok:42' } })
        .success,
    ).toBe(true);
    expect(
      ActorProfileSchema.safeParse({
        ...base,
        avatar: { kind: 'url', url: 'https://cdn.example/a.png' },
      }).success,
    ).toBe(true);
  });

  it('accepts the avatar proxy path, and only with a well-formed key', () => {
    const url = avatarProxyUrl('AbCdEfGhIjKlMnOpQrSt_-');
    expect(url).toBe('/api/v1/avatars/AbCdEfGhIjKlMnOpQrSt_-');
    expect(isProxiedAvatarUrl(url)).toBe(true);
    expect(ActorProfileSchema.safeParse({ ...base, avatar: { kind: 'url', url } }).success).toBe(
      true,
    );
    expect(() => avatarProxyUrl('../../etc/passwd')).toThrow();
  });

  it('rejects non-https avatar urls, including javascript:, data: and other paths', () => {
    for (const url of [
      'http://cdn.example/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '/api/v1/avatars/short',
      '/api/v1/avatars/AbCdEfGhIjKlMnOpQrSt_-/x',
      '/api/v1/avatars/AbCdEfGhIjKlMnOpQrSt%2F',
      '//evil.example/api/v1/avatars/AbCdEfGhIjKlMnOpQrSt_-',
      '/api/v1/sessions/AbCdEfGhIjKlMnOpQrSt_-',
    ]) {
      expect(ActorProfileSchema.safeParse({ ...base, avatar: { kind: 'url', url } }).success).toBe(
        false,
      );
    }
  });

  it('rejects unsanitised display names', () => {
    for (const displayName of ['', ' padded ', '‮evil', 'x'.repeat(21), 'a\u0000b']) {
      expect(ActorProfileSchema.safeParse({ ...base, displayName }).success).toBe(false);
    }
  });

  it('rejects unknown keys (no stray personal data)', () => {
    expect(ActorProfileSchema.safeParse({ ...base, email: 'a@b.c' }).success).toBe(false);
  });
});

describe('GameEffectSchema (profile and gift fields)', () => {
  const actor = { actorId: 'tiktok:42', provider: 'tiktok', displayName: 'zer0day' } as const;

  it('accepts a gift strike carrying who, how and how much', () => {
    const result = GameEffectSchema.safeParse({
      type: 'cyberworld.attack',
      sourceId: 'na-east',
      targetId: 'europe-west',
      teamId: 'blue',
      actor,
      via: 'gift',
      amount: 60,
      giftTier: 4,
      giftName: 'Galaxy',
    });
    expect(result.success).toBe(true);
  });

  it('rejects an out-of-range tier, a negative amount and an unknown source', () => {
    const e = { type: 'cyberworld.attack', targetId: 'x' };
    expect(GameEffectSchema.safeParse({ ...e, giftTier: 6 }).success).toBe(false);
    expect(GameEffectSchema.safeParse({ ...e, giftTier: 0 }).success).toBe(false);
    expect(GameEffectSchema.safeParse({ ...e, amount: -1 }).success).toBe(false);
    expect(GameEffectSchema.safeParse({ ...e, via: 'carrier-pigeon' }).success).toBe(false);
  });
});
