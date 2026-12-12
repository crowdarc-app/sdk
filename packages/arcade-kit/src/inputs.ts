import type {
  ActorProfile,
  CommandWord,
  GiftGuideRow,
  LeaderboardEntry,
  SessionStatus,
} from '@platform/event-contracts';
import type { FeedLine, Moment, RoundView } from '@platform/scene-kit';

/** What a module sees every frame: the same inputs a scene game gets. */
export interface ArcadeInputs {
  /** The selected local player in a practice demo. Absent in broadcasts and replays. */
  practiceActorId?: string;
  /** The game's public state (the replica), or null before the first state. */
  state: Readonly<Record<string, unknown>> | null;
  status: SessionStatus | null;
  /** Engine time now (pauses with the match), or null before the first state. */
  engineNow: number | null;
  /** Includes profiles received before the arcade module mounted. */
  profileOf?: (id: string) => ActorProfile | undefined;
  /** Sample the session or replay clock between state updates, including while paused. */
  readEngineNow?: () => number | null;
  calm: boolean;
  /** The round, read through the scene's round paths. */
  round: RoundView | null;
  /** Whether the stage is showing a lobby or how-to-play card over the arena. */
  coachVisible?: boolean;
  /** The feed lines on screen now (the scene kit draws them; here for modules that react). */
  lines: readonly FeedLine[];
  /** The scene kit's latest moment (a round won, a gift), or null. */
  moment: Moment | null;
  /** The match's round leaderboard, when the game keeps one. */
  board: readonly LeaderboardEntry[] | null;
  /** Whether gifts count in this match (the scene's `giftGuide.when`). */
  giftsOn: boolean;
  /**
   * Whether full panels may show now: a gift legend, a leaderboard or standings with several rows.
   * False while a round is played (scene-kit `panelsShown`): they show only before the start and
   * between rounds, so they never cover the play. A one-line leader in the HUD is not a panel.
   */
  panelsShown: boolean;
  /**
   * What gifts do in this match, from the creator's gift rules (ADR-034); null for a game without
   * them. Draw the legend with `legendRows(ctx.scene, inputs.giftGuide)`, never fixed rows.
   */
  giftGuide: readonly GiftGuideRow[] | null;
  /** The host camera's window, design px, for a module that lays itself out around it. */
  camera?: { x: number; y: number; w: number; h: number } | null;
  /**
   * The stage's language (`session.settings.language`): the game's "Language on screen" setting,
   * or the creator's account language when it is "Same as my account". A module that writes its own
   * words on screen writes them in it. It is not the gift announcer's voice language. The game's own
   * state never holds it: the setting stays the platform's. Undefined or null where the page does
   * not know it (draw in English).
   */
  language?: 'ro' | 'en' | null;
  /**
   * The chat commands whose word is not the game's own (`session.settings.commands`): a module
   * that writes a command on screen passes the text through `renameCommandWords(text, commands)`.
   */
  commands?: readonly CommandWord[] | null;
}

/**
 * The free part of the frame, design px: between the scene kit's header and feed above and its
 * commands below, inside the surface's side margins. Measured from the page's layout.
 */
export interface Room {
  top: number;
  bottom: number;
  left: number;
  right: number;
}
