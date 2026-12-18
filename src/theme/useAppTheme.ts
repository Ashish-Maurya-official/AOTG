import { useMemo } from 'react';
import { useTheme } from './ThemeProvider';
import { resolveAppTheme, type ResolvedAppTheme } from './presets';

export { resolveAppTheme, type ResolvedAppTheme };

/**
 * Safe drop-in hook over `useTheme()` guaranteeing complete design tokens
 * even when component unit tests mock `useTheme` with a legacy partial palette.
 */
export function useAppTheme(): ResolvedAppTheme {
  const rawTheme = useTheme();
  return useMemo(() => resolveAppTheme(rawTheme), [rawTheme]);
}
