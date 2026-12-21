# Rules a game must follow

Every game is reviewed against these rules before it reaches creators. They protect three things:
the match (one correct result for everyone), the viewers (fair play, no pressure to pay, no
gambling), and the creator's account (TikTok can take gifts away from a LIVE, or the LIVE itself,
for some of the patterns below).

**Must** means review refuses the game. **Should** means review asks why not.

They come from the platform's decisions and from TikTok's rules as researched in
docs/research/tiktok-policy-matrix.md (summaries, not legal
advice; TikTok's own pages decide).

**Contents:** [1 Run as the platform runs it](#1-run-as-the-platform-runs-it) ·
[2 Fair to every viewer](#2-fair-to-every-viewer) ·
[3 Gifts](#3-gifts-may-strengthen-a-move-never-decide-the-match) ·
[4 No gambling](#4-no-gambling-no-loot-boxes) · [5 No pressure](#5-no-pressure-to-gift) ·
[6 Moderation](#6-moderation-players-are-ids-names-belong-to-the-platform) ·
[7 Calm mode](#7-calm-mode) · [8 Content](#8-content) · [Checklist](#checklist)

## 1. Run as the platform runs it

- **Must be deterministic.** Time is `ctx.now`, chance is `ctx.rng`. No `Date.now()`, `new Date()`,
  `Math.random()`, network, files, timers, environment variables or module-level state that
  changes. The same input must give the same output on any machine: the server restores matches,
  tests replay them, and review audits them that way.
- **Must not mutate its input.** `reduceAction` and `tick` return new objects for what changed
  and keep references to what did not. Never write to `ctx.state`.
- **Must keep the state plain JSON**: objects, arrays, strings, finite numbers, booleans, `null`.
  No classes, `Map`, `Set`, `Date`, `undefined` values, functions or cycles.
- **Must keep the state bounded.** It grows at most with the number of players in a round, and
  per-round data resets with the round. A session may see tens of thousands of viewers.
- For [viewer progress](api-reference.md#viewer-progress), validate the save version, shape and
  limits before using it. Keep raw saves out of public state, effects, scores and refusal messages.
- **Must refuse, not throw.** A player's mistake is a `RejectReason` with a short message. An
  exception is a bug in the game; the server may interrupt the match over it.
- **Must check its input.** Actions and payloads are untrusted, even the ones your `mapEvent`
  built. Parse them (zod) before any rule; `mapEvent` returns `[]` for anything it does not
  understand.
- **Must give stable action ids**: derived from the provider's event id
  (`provider:externalEventId`, else `eventId`), so a redelivered event is applied once.
- **Must emit valid effects** (`GameEffectSchema`): a namespaced `type`, `amount` 0–1,000,000, no
  unknown keys. Clients drop a message with one invalid effect.
- **Must declare an honest manifest**: only the inputs it uses, only the renderers and modes it
  really supports, `permissions: []`.
- **Must use erasable TypeScript**: no `enum`, `namespace` or constructor parameter
  properties; packages run on Node with type stripping.
- **Should** return the same state object from `tick` when nothing changed, and keep private
  bookkeeping out of `publicState`.

## 2. Fair to every viewer

- **Must offer one way to play.** Chat, the website and the app map to the same actions under the
  same rules. No input gets a rule of its own, apart from the bounded gift bonus below.
- **Must not reward spam.** Give each player a cooldown per kind of move (the starter: one pull per
  1.5 s). The gateway defaults to five packets back to back, then 1.5 per second. A host
  can set a separate limit for likes. Enforce your own gameplay limits even when one packet
  carries several taps.
- **Should balance teams.** A viewer who does not pick a team joins the smaller one; a smaller team
  gets a capped bonus (the starter: up to 2x; CyberWorld: an underdog bonus that grows with the gap).
  A big team must not win by size alone.
- **Must keep chance small and fair.** Random rolls are fine when everyone gets the same dice (a
  pull of 1–3) and no roll decides a match on its own. Chance must never be bought (section 4).
- **Should let a late viewer matter**: short rounds, or comebacks the rules make possible.
- **Should be explainable on stream** in a sentence per rule, with fixed numbers ("a top gift pulls
  8"). The stream's gift guide says what each gift does in the match, from the creator's rules.

## 3. Gifts may strengthen a move, never decide the match

A gift on TikTok costs the viewer real money. A game may let a gift make a move stronger, and
must make sure that is all it does.

- **Must be fully playable without gifts.** Every action is available for free. A match can be
  won, and is usually won, without a single gift. Gifts are a switch in your config
  (`gifts.enabled`); the game must play correctly with it off, and a test must prove it.
- **Must let the creator choose which gift does what, from bounded actions**. Declare
  what a gift can do as gift actions in a `gifts` setting, each with a fixed effect or an `amount`
  with a small maximum (the starter: a pull of 1–8, a surge or an anchor of 3–10 s), and default
  rules that play like your game always did (the starter: 1–99 coins pull 4, 100–999 pull 6,
  1,000+ pull 8; a 15,000-coin gift pulls like a 1,000-coin one). Resolve each gift with
  `resolveGift`; never decide by coins in code, never "more coins, more power" without limit, and
  do not multiply by `repeatCount` or by coins. A creator's rules pick WHICH bounded effect a gift
  has; they never raise a cap.
- **Must cap gift strength per player, and should per team, per window of time.** Beyond the cap a
  gift is cosmetic: thanked on screen, nothing more (the starter: one counted gift per player per
  10 s; CyberWorld: rolling per-player and per-team damage budgets). One viewer with a big budget
  must not be able to beat a few active free players: write that test.
- **Should keep a gift to a handful of free moves.** The starter's top gift is about four pulls;
  CyberWorld's tiers are 2–6 times a comment hit, and its adaptive pace scales gifts down on busy
  maps like every other hit.
- **Must never rank by spend.** Leaderboards rank what players did (applied after caps), never
  coins or gift counts. If gift-made progress is shown, show it honestly as a share.
- **Must not lock anything behind gifts**: no gift-only moves, teams, roles, skins that change play,
  or "send a gift to continue / to save your team / to unlock".
- **Must not make gifts a currency.** No balances, no carrying gift value to later rounds or
  matches, no buying items with gifts, nothing exchangeable outside the match. TikTok's virtual
  items may not be used to activate goods or services from a third party.
- **Must act once per gift streak**: only on the final event (`streakEnd: true`).
  A host may [delay the first delivery](../events.md#gift) until the next round. Never replay a
  gift that already affected a previous round or bank unused strength for later.

## 4. No gambling, no loot boxes

TikTok does not allow gambling or gambling-like activity on any LIVE, and counts mystery boxes as
gambling-like even when no money is involved. A creator can lose the LIVE, or their account, over
it.

- **Must not sell chance.** No gift, and nothing else of value, may buy a random outcome: no
  mystery boxes, crates, spins, wheels, card packs, random prizes, "gift for a chance to …",
  random multipliers on a gift's strength.
- **Must not take bets.** No wagering gifts, points or anything else on a result, no odds, no
  payouts, no "double or nothing".
- **Must not award prizes of real value**, and nothing in the game may be cashed out or traded.
- Gameplay randomness for everyone (section 2) is fine: it is not bought and wins nothing of value.

## 5. No pressure to gift

TikTok treats content that "mechanically and repeatedly solicits" gifts as gift baiting: a warning,
then a LIVE without gifts, then gifts taken away from the account for good.

- **Must not ask for gifts.** No on-screen prompts, countdowns or timers tied to gifting, no "last
  chance", no "N gifts to win", no gift goals, no copy that begs or guilts.
- **Must not be "pick a side, send gifts" and nothing else.** A match where the only meaningful
  input is gifting is exactly the pattern TikTok forbids; the free moves must be the game.
- **Should reward playing, not paying, with visibility.** The most visible honour (CyberWorld's
  conqueror flag on a captured region) should go to a free action.
- **Must need the crowd.** A game must not play itself: no automated players on a real LIVE
  (the simulator is for tests and rehearsals), no loops that run without viewers.

## 6. Moderation: players are ids, names belong to the platform

A creator can hide a player (everyone else sees "hidden player" with a neutral avatar, everywhere,
at once), block them (their events are refused), and the platform filters display names
(a blocked name becomes `player-xxxx`). All of that only works if the game never holds names.

- **Must refer to players by `actorId` only**, in state, actions and effects. Never copy
  `event.actor` (display name, avatar) into an action, the state or an effect payload. Put the
  `actorId` on an effect and the platform attaches the right profile on the way out.
- **Must not show what viewers type.** No echoing chat text, team names or messages typed by
  viewers onto the screens: it would bypass the word filter and hiding. (A game that needs
  viewer-written text needs a moderated platform feature first; ask.)
- **Must not show actor ids** on screen either; they are pseudonymous keys, not names.
- **Must collect no personal data**: no asking for names, ages, contacts or accounts.
- Renderers render names as text, never as HTML.

## 7. Calm mode

A creator can switch on calm mode at any time (`session.settings { calm: true }`), for example
when a stream gets too loud or a moment needs quiet.

- **Renderers must cut the big effects while it is on**: no screen shake, no gift banners or
  fanfares, fewer arcs and floating numbers, sound turned down. They must react to the change at
  once, not on the next round.
- **The game must play on unchanged.** Calm mode is presentation only; your module never sees it,
  and no rule may depend on it.
- **Effects must carry enough to be shown small**: their `type`, `amount`, `via`, `giftName`, so a
  renderer can choose a quiet version. Never put presentation ("show a banner") into the state.
- **The state alone must tell the story.** A screen that shows no effects at all (calm mode, a slow
  phone, a viewer who joined a second ago) must still show who is winning and why.

## 8. Content

- **Must be fiction.** No real-world conflicts, wars, protests, unrest or polarising themes
  (TikTok does not monetise them), no real people, parties or flags as sides. A cyber theme stays
  fictional: no real attacks, tools or instructions.
- **Must suit a general audience**, minors included: no sexual content, gore, hate, or drugs, in
  art, sound and text.
- **Must not put QR codes or links to other platforms on screen.**
- **Should keep every on-screen word plain and short**: viewers read it on a phone, on a stream.

## Checklist

For catalog titles, also complete the [game review checklist](game-completion.md).

Copy this into your review request. Every box must be ticked.

- [ ] No `Date.now()`, `new Date()`, `Math.random()`, I/O or changing module state in the game module.
- [ ] `reduceAction` and `tick` never mutate their input (a test deep-freezes the state).
- [ ] The state is plain JSON, bounded, and resets per round where it should.
- [ ] Every refusal is a `RejectReason` with a short message; nothing throws for a player's mistake.
- [ ] Actions and payloads are parsed before any rule; unknown input gives `[]` or a refusal.
- [ ] Action ids come from the provider's event id; a redelivered event counts once (tested).
- [ ] Every effect passes `GameEffectSchema` (tested on a full simulated match).
- [ ] The manifest declares only what the game uses and its renderer supports; `permissions: []`.
- [ ] Chat, website and app map to the same actions under the same rules.
- [ ] Each kind of move has a per-player cooldown; spam does not win.
- [ ] Teams are balanced (newcomers to the smaller team, a capped bonus, or both).
- [ ] The game is fully playable and winnable with gifts switched off (tested).
- [ ] Gift strength is a fixed tier table, capped per player (and team) per window (tested).
- [ ] One heavy gifter loses to a few active free players (tested).
- [ ] Nothing is ranked by spend; nothing is locked behind a gift; gifts are not a currency.
- [ ] No random outcome can be bought; no bets; no prizes of real value.
- [ ] No gift prompts, countdowns or goals; the free moves are the game.
- [ ] Players are `actorId`s only: no names, avatars or typed text in state, actions or effects.
- [ ] The renderer honours calm mode; the state alone shows who is winning.
- [ ] The theme is fiction and suits a general audience; no QR codes or outside links.
