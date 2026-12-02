import { z } from 'zod';
import { EventProviderSchema, IdSchema } from './common.ts';
import { neutralName } from './name-filter.ts';

/** Longest display name we will ever render, in Unicode code points. */
export const DISPLAY_NAME_MAX = 20;

/**
 * Characters that must never reach a screen: control characters, line/paragraph separators, and the
 * invisible formatting characters used to spoof or reorder text (zero-width spaces, bidi overrides
 * and isolates, word joiner, BOM). The zero-width joiner (U+200D) is kept so emoji sequences survive.
 */
const UNSAFE_CHARS = /[\p{Cc}\p{Zl}\p{Zp}​‌‎‏‪-‮⁠-⁤⁦-⁩﻿]/gu;

const codePoints = (s: string) => Array.from(s).length;

/**
 * Normalise a provider-supplied nickname into something safe to show on a stream (plan §12.2).
 * Names are ALWAYS rendered as text (never as HTML), but they still need to be bounded, free of
 * invisible/spoofing characters, and non-empty.
 */
export function sanitizeDisplayName(raw: string, fallbackSeed = 'anon'): string {
  const clipped = sanitizeText(raw, DISPLAY_NAME_MAX);
  return clipped.length > 0 ? clipped : neutralName(fallbackSeed);
}

/**
 * Any short text people type that others will read (a name, a moderation note): invisible and
 * spoofing characters removed, whitespace collapsed, at most `max` code points. May be empty.
 */
export function sanitizeText(raw: string, max: number): string {
  const cleaned = raw.normalize('NFC').replace(UNSAFE_CHARS, '').replace(/\s+/gu, ' ').trim();
  return Array.from(cleaned).slice(0, max).join('').trim();
}

export function isSafeDisplayName(name: string): boolean {
  return (
    name.length > 0 &&
    codePoints(name) <= DISPLAY_NAME_MAX &&
    name === name.trim() &&
    !new RegExp(UNSAFE_CHARS.source, 'u').test(name)
  );
}

/**
 * Where pages load a viewer's profile picture: the API's avatar proxy on our own origin (ADR-030
 * §7). The key is opaque (22 base64url characters, 128 bits) and maps, on the server only, to a
 * photo link that arrived with the connector's events for one match.
 */
export const AVATAR_PROXY_PATH = '/api/v1/avatars/';
export const AvatarKeySchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/, 'an avatar key');
const PROXIED_AVATAR = /^\/api\/v1\/avatars\/[A-Za-z0-9_-]{22}$/;

/** The proxy URL of an avatar key (a same-origin path). */
export function avatarProxyUrl(key: string): string {
  return `${AVATAR_PROXY_PATH}${AvatarKeySchema.parse(key)}`;
}

/** Whether a `url` avatar is a link to our own avatar proxy (not a third-party image). */
export function isProxiedAvatarUrl(url: string): boolean {
  return PROXIED_AVATAR.test(url);
}

/**
 * How a player looks on the map. `generated` is derived deterministically from the seed (an
 * identicon), so no personal image is ever fetched or shown by default. `url` is for opt-in
 * profile pictures (plan §10.3, §12.2): the connector sends the provider's https link, and the API
 * replaces it with its own avatar proxy path (`/api/v1/avatars/<key>`) before anything else sees
 * it, so pages only ever load pictures from our origin.
 */
export const AvatarSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('generated'), seed: z.string().min(1).max(64) }),
  z.strictObject({
    kind: z.literal('url'),
    url: z
      .string()
      .max(300)
      .refine(
        (u) => u.startsWith('https://') || isProxiedAvatarUrl(u),
        'avatar url must be https or the avatar proxy',
      ),
  }),
]);
export type Avatar = z.infer<typeof AvatarSchema>;

/** A player as shown to others: pseudonymous id, a safe name, and an avatar. No real identity. */
export const ActorProfileSchema = z.strictObject({
  actorId: IdSchema,
  provider: EventProviderSchema,
  displayName: z.string().refine(isSafeDisplayName, 'unsafe or over-long display name'),
  avatar: AvatarSchema.optional(),
});
export type ActorProfile = z.infer<typeof ActorProfileSchema>;

/** What a hidden player is shown as (plan §12.1): the same stand-in for everyone a creator hid. */
export const HIDDEN_DISPLAY_NAME = 'hidden player';

/**
 * The anonymous stand-in for an actor a creator hid. The pseudonymous id stays (so scores and
 * "this is you" still work); the name and avatar are replaced by one shared for all hidden players.
 */
export function hiddenProfile(actor: Pick<ActorProfile, 'actorId' | 'provider'>): ActorProfile {
  return {
    actorId: actor.actorId,
    provider: actor.provider,
    displayName: HIDDEN_DISPLAY_NAME,
    avatar: { kind: 'generated', seed: 'hidden' },
  };
}
