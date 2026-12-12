/**
 * How much moves on screen. Calm mode (plan §12.3, ADR-025): no shake, flash, confetti, zoom
 * punches, slow motion, pulsing or bobbing, gift name cards off (the scene kit shows no gift moments
 * in calm mode either), far fewer particles, and every change slower. A viewer whose system asks for
 * reduced motion gets no shake, flash, pulsing or slow motion either, but keeps the cards.
 */
export interface Motion {
  /** Multiplies screen shake (0: none). */
  shake: number;
  /** Multiplies flashes (0: none). */
  flash: number;
  /** Multiplies camera zoom punches above 1 (0: the camera never punches in). */
  zoom: number;
  slowMo: boolean;
  /** Multiplies how many particles a burst has. */
  particles: number;
  confetti: boolean;
  /** Beat pulses, glowing auras that breathe. */
  pulse: boolean;
  /** Crowds bobbing, idle wobbles. */
  bob: boolean;
  /** Gift name cards. */
  giftCards: boolean;
  /** Multiplies easing times: above 1 is slower. */
  ease: number;
}

export const FULL_MOTION: Readonly<Motion> = {
  shake: 1,
  flash: 1,
  zoom: 1,
  slowMo: true,
  particles: 1,
  confetti: true,
  pulse: true,
  bob: true,
  giftCards: true,
  ease: 1,
};

export const CALM_MOTION: Readonly<Motion> = {
  shake: 0,
  flash: 0,
  zoom: 0,
  slowMo: false,
  particles: 0.15,
  confetti: false,
  pulse: false,
  bob: false,
  giftCards: false,
  ease: 2.5,
};

export const REDUCED_MOTION: Readonly<Motion> = {
  shake: 0,
  flash: 0,
  zoom: 0.4,
  slowMo: false,
  particles: 0.5,
  confetti: true,
  pulse: false,
  bob: false,
  giftCards: true,
  ease: 1.6,
};

export function motionFor(o: { calm: boolean; reducedMotion?: boolean }): Readonly<Motion> {
  if (o.calm) return CALM_MOTION;
  return o.reducedMotion ? REDUCED_MOTION : FULL_MOTION;
}

/** A zoom punch as the motion allows it: 1 + (zoom - 1) × motion.zoom. */
export const allowedZoom = (zoom: number, m: Motion) => 1 + Math.max(0, zoom - 1) * m.zoom;

/** A particle count as the motion allows it (0 stays 0, anything else at least 1 unless cut). */
export const allowedParticles = (count: number, m: Motion) =>
  count <= 0 || m.particles <= 0 ? 0 : Math.max(1, Math.round(count * m.particles));
