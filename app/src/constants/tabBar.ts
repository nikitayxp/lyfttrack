/**
 * YouTube / Material-style bottom nav: compact icon+label row (~56),
 * plus real safe-area inset only (no fake empty strip under labels).
 *
 * On web, the root shell is sized to the visible viewport — not padded inside this bar.
 */
export const TAB_ICON_SIZE = 24;
/** Material bottom navigation content row (matches YouTube-like density). */
export const TAB_BAR_ROW_HEIGHT = 56;
export const TAB_BAR_TOP_PADDING = 0;
export const MINIMIZED_WORKOUT_BAR_HEIGHT = 64;
export const MINIMIZED_WORKOUT_BAR_GAP = 10;

export function getTabBarBottomPadding(isWeb: boolean, safeAreaBottom: number): number {
  if (isWeb) {
    return 0;
  }

  return Math.max(0, safeAreaBottom);
}

export function getTabBarHeight(isWeb: boolean, safeAreaBottom: number): number {
  return TAB_BAR_ROW_HEIGHT + getTabBarBottomPadding(isWeb, safeAreaBottom);
}

export function getBottomNavigationInset(isWeb: boolean, hasActiveWorkout: boolean, nativeTabInset?: number): number {
  const tabBarHeight = isWeb || nativeTabInset !== undefined ? getTabBarHeight(isWeb, nativeTabInset ?? 0) : 0;
  const workoutBarHeight = hasActiveWorkout ? MINIMIZED_WORKOUT_BAR_HEIGHT + MINIMIZED_WORKOUT_BAR_GAP : 0;
  return tabBarHeight + workoutBarHeight;
}
