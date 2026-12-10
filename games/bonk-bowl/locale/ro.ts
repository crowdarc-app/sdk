import type { SceneSpec } from '@platform/scene-kit';

/**
 * Bonk Bowl's stage words in Romanian, for a page whose language is Romanian. The chat commands
 * (JOIN, BONK, RED, BLUE) stay as they are: viewers type them and the game reads them in English.
 * Big Bonker is the boss's name and stays a name. Placeholders are the English lines' own, so both
 * fill from the same effect.
 */

/** What each gift action is called (gifts.ts `GIFT_ACTIONS`, and `Thank you` for thanks only). */
const GIFT_ACTIONS_RO: Readonly<Record<string, string>> = {
  Shield: 'Scut',
  Grow: 'Creștere',
  'Power dash': 'Țâșnire în forță',
  Shockwave: 'Undă de șoc',
  'Two helpers': 'Doi ajutori',
  'Thank you': 'Mulțumire',
};

/** A gift action's label in Romanian; any other text unchanged (a creator's own caption). */
export function giftActionRo(text: string): string {
  return GIFT_ACTIONS_RO[text] ?? text;
}

/** A count in Romanian words: `1 lovitură`, `3 lovituri`, `20 de lovituri`, `1.500 de lovituri`. */
export function countRo(n: number, one: string, many: string): string {
  if (n === 1) return `1 ${one}`;
  const tail = Math.abs(Math.round(n)) % 100;
  const de = n !== 0 && (tail === 0 || tail >= 20) ? 'de ' : '';
  return `${Math.round(n).toLocaleString('ro-RO')} ${de}${many}`;
}

/**
 * The feed, by effect. The gift lines name the power in their own words: `payload.say` is
 * English, so no Romanian line uses it.
 */
export const FEED_RO: Readonly<Record<string, string>> = {
  'bonk-bowl.dropped_in': '{actor} intră în ring',
  'bonk-bowl.waiting': '{actor} așteaptă un loc în ring',
  'bonk-bowl.bonked': '{actor} a fost scos din ring!',
  'bonk-bowl.shielded': '{actor} trimite {giftName}: scut activ!',
  'bonk-bowl.grew': '{actor} trimite {giftName} și crește uriaș!',
  'bonk-bowl.power_dash': '{actor} trimite {giftName}: țâșnire în forță!',
  'bonk-bowl.shockwave': '{actor} trimite {giftName}: undă de șoc!',
  'bonk-bowl.summoned': '{actor} trimite {giftName}: intră doi ajutori!',
  'bonk-bowl.cheered': 'Mulțumim, {actor}, pentru {giftName}!',
  'bonk-bowl.ring_closed': 'Ringul se strânge: câștigă ultimul rămas!',
  'bonk-bowl.boss_entered': 'A venit Big Bonker! Toată lumea la atac!',
  'bonk-bowl.boss_down': '{actor} dă lovitura finală: boss-ul a căzut!',
  'bonk-bowl.round_won': '{actor} e ultimul rămas în ring!',
  'bonk-bowl.team_won': 'Echipa {team} câștigă runda!',
  'bonk-bowl.boss_won': 'Big Bonker câștigă de data asta',
  'bonk-bowl.no_winner': 'Nu a mai rămas nimeni în ring',
};

/** How-to-play steps, by the English `does`; `sayRo` only for words that are not commands. */
const STEPS_RO: Readonly<Record<string, { doesRo: string; sayRo?: string }>> = {
  'type it or send a like to enter the ring': {
    doesRo: 'Scrie-l sau trimite o apreciere ca să intri în ring.',
  },
  'type it to make your fighter dash at a rival': {
    doesRo: 'Scrie-l ca luptătorul tău să se repeadă la un rival.',
  },
  'it shrinks: the last one standing wins': {
    sayRo: 'Rămâi în ring',
    doesRo: 'Ringul se strânge: câștigă ultimul rămas.',
  },
  'heal with likes and use the powers in the gift guide': {
    sayRo: 'Apreciere sau cadou',
    doesRo: 'Aprecierile te vindecă, cadourile îți dau puteri.',
  },
  'choose your team, or like to join the smaller side': {
    doesRo: 'Alege echipa sau dă o apreciere ca să intri la cea mică.',
  },
};

const LABELS_RO: Readonly<Record<string, string>> = {
  'Last one standing wins': 'Câștigă ultimul rămas în ring',
  Standing: 'În ring',
  'Bonked out': 'Eliminați',
  Waiting: 'În așteptare',
  'Boss health': 'Viața boss-ului',
  'Ring size': 'Mărimea ringului',
  'Tap to drop in, then to dash': 'Apasă ca să intri, apoi ca să ataci',
};
const label = (text: string) => LABELS_RO[text] ?? text;

const steps = (howToPlay: SceneSpec['howToPlay']): SceneSpec['howToPlay'] => ({
  ...howToPlay,
  steps: howToPlay.steps.map((s) => ({ ...s, ...STEPS_RO[s.does] })),
});

type GiftMoment = Exclude<NonNullable<NonNullable<SceneSpec['moments']>['gift']>, false>;
/** The English card's second line is the game's own English words (`payload.say`): dropped. */
function giftMomentRo({ sub: _english, ...moment }: GiftMoment): GiftMoment {
  return { ...moment, title: '{actor} trimite {giftName}' };
}

/** A Romanian copy of Bonk Bowl's scene: the same layout and bindings, Romanian words. */
export function romanianScene(scene: SceneSpec): SceneSpec {
  return {
    ...scene,
    // `{winner}` and `{team}` are the team's name.
    teams: {
      red: { label: 'Roșu', tone: scene.teams?.red.tone ?? 'coral' },
      blue: { label: 'Albastru', tone: scene.teams?.blue.tone ?? 'cobalt' },
    },
    stage: scene.stage.map((widget) => {
      const named = widget.label ? { ...widget, label: label(widget.label) } : widget;
      return named.type === 'counter'
        ? { ...named, items: named.items.map((item) => ({ ...item, label: label(item.label) })) }
        : named;
    }),
    howToPlay: steps(scene.howToPlay),
    ...(scene.giftGuide && {
      giftGuide: {
        ...scene.giftGuide,
        title: 'Puterile cadourilor',
        note: 'Contează un cadou de spectator la fiecare 8 secunde',
        rows: scene.giftGuide.rows.map((r, i) => ({
          ...r,
          gift: ['Cadouri mici', 'Cadouri medii', 'Cadouri mari'][i] ?? r.gift,
          does:
            (
              {
                'Grow or power dash': 'Creștere sau țâșnire',
                'Shockwave or helpers': 'Undă de șoc sau ajutori',
              } as Record<string, string>
            )[r.does] ?? giftActionRo(r.does),
        })),
      },
    }),
    ...(scene.feed && { feed: { ...scene.feed, linesRo: { ...FEED_RO } } }),
    ...(scene.leaderboard && { leaderboard: { title: 'Cele mai multe lovituri' } }),
    ...(scene.moments && {
      moments: {
        ...scene.moments,
        roundWon: {
          title: 'Echipa {winner} câștigă!',
          sub: 'Runda {round}',
          draw: 'Rundă încheiată!',
        },
        ...(scene.moments.gift && { gift: giftMomentRo(scene.moments.gift) }),
      },
    }),
    ...(scene.controls && {
      controls: {
        ...scene.controls,
        buttons: scene.controls.buttons.map((b) => ({
          ...b,
          ...(b.hint && { hint: label(b.hint) }),
        })),
      },
    }),
    ...(scene.teamPlay && {
      teamPlay: {
        ...scene.teamPlay,
        howToPlay: steps(scene.teamPlay.howToPlay),
        roundWon: {
          title: 'Echipa {winner} câștigă!',
          draw: 'Rundă încheiată',
          sub: 'Runda {round}',
        },
      },
    }),
  };
}

/** A team's win on the winner card: the crowd's own word for the team (`Roșii câștigă!`). */
export function teamWinsRo(label: string): string {
  const crew: Record<string, string> = {
    Red: 'Roșii',
    Roșu: 'Roșii',
    Blue: 'Albaștrii',
    Albastru: 'Albaștrii',
  };
  return `${crew[label] ?? `Echipa ${label}`} câștigă!`;
}
