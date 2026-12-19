/** Shared settings for the signature intro (read by the layout boot script and the loader). */

/** When true the intro plays once per tab session; when false it plays on every full page load. */
export const INTRO_ONCE_PER_SESSION = false;

export const INTRO_SESSION_KEY = 'sig-intro-seen';

/** Shortest the whole intro runs, from when the scene opens. A click always skips it. */
export const INTRO_MIN_VISIBLE_MS = 2900;

/** Pause after the ink settles before the type falls away. */
export const INTRO_HOLD_AFTER_INK_MS = 400;

/** Hard ceiling, so a browser that never fires the animation events still releases the page. */
export const INTRO_MAX_WAIT_MS = 5000;

/** How long the exit runs: the type falls away while the overlay clears. */
export const INTRO_EXIT_MS = 1000;
