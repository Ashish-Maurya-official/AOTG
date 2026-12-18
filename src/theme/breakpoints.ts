export const TABLET_MIN_WIDTH = 768;

/**
 * Returns true when the given viewport width meets or exceeds the tablet breakpoint.
 */
export function isTabletWidth(width: number): boolean {
  return Number.isFinite(width) && width >= TABLET_MIN_WIDTH;
}
