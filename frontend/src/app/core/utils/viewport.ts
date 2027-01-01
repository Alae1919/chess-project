// The breakpoints of the mobile layout, for the few decisions made in code.
// Keep in step with shared/styles/_mq.scss.

/** A phone or an upright tablet, or a window too short for panels: the compact game screen */
export const COMPACT_QUERY =
  '(max-width: 768px), (max-width: 1100px) and (orientation: portrait), (max-height: 500px) and (orientation: landscape)';

/** A phone held upright: the bottom tab bar and bottom sheets */
export const PHONE_QUERY = '(max-width: 768px)';

/** On its side: the board goes left, the rest beside it (the width no longer matters, only the height) */
export const SIDEWAYS_QUERY = '(max-height: 500px) and (orientation: landscape)';

/** A small window: the game's two side panels share one column, so the board gets the rest */
export const ONE_COLUMN_QUERY = '(max-width: 1180px)';

/** The studio layout: the photo behind three columns, with the launch bar on the table (see HomePage) */
export const STUDIO_QUERY = '(min-width: 1181px)';

export function isStudioViewport(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(STUDIO_QUERY).matches;
}

export function isPhoneViewport(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches;
}

export function isCompactViewport(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(COMPACT_QUERY).matches;
}

export function isSidewaysViewport(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(SIDEWAYS_QUERY).matches;
}

/** The game's panels share one column (never on the compact screen, which has none) */
export function isOneColumnViewport(): boolean {
  return !isCompactViewport() && typeof window !== 'undefined' && !!window.matchMedia?.(ONE_COLUMN_QUERY).matches;
}

/** A short buzz on phones that have one; silently nothing elsewhere. */
export function vibrate(pattern: number | number[]): void {
  try { navigator.vibrate?.(pattern); } catch { /* not allowed here */ }
}
