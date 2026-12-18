import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  ReactNode,
} from 'react';
import { useColorScheme } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';

import lightTheme, { type AppTheme } from './lightTheme';
import {
  DEFAULT_GLASS_INTENSITY,
  DEFAULT_GLASS_TRANSPARENCY,
  DEFAULT_THEME_PRESET,
  resolveThemePreset,
} from './presets';
import { RootState } from '../store/store';
import {
  loadPersistedGlassIntensity,
  loadPersistedGlassTransparency,
  loadPersistedLocale,
  loadPersistedTheme,
  loadPersistedThemePreset,
  setAppLocale,
  setGlassIntensity,
  setGlassTransparency,
  setTheme,
  setThemePreset,
} from '../store/slices/themeSlice';

export type ThemeType = AppTheme;

export const ThemeContext = createContext<ThemeType>(lightTheme);

interface ThemeProviderProps {
  children: ReactNode;
}

export const ThemeProvider = ({ children }: ThemeProviderProps) => {
  const dispatch = useDispatch();
  const systemTheme = useColorScheme();
  const themeMode = useSelector(
    (state: RootState) => state.theme.themeMode
  );
  const themePreset = useSelector(
    (state: RootState) => state.theme.themePreset ?? DEFAULT_THEME_PRESET
  );
  const glassIntensity = useSelector(
    (state: RootState) => state.theme.glassIntensity ?? DEFAULT_GLASS_INTENSITY
  );
  const glassTransparency = useSelector(
    (state: RootState) => state.theme.glassTransparency ?? DEFAULT_GLASS_TRANSPARENCY
  );

  useEffect(() => {
    let cancelled = false;
    loadPersistedTheme().then((persisted) => {
      if (!cancelled && persisted) {
        dispatch(setTheme(persisted));
      }
    });
    loadPersistedLocale().then((persistedLoc) => {
      if (!cancelled && persistedLoc) {
        dispatch(setAppLocale(persistedLoc));
      }
    });
    loadPersistedThemePreset().then((persistedPreset) => {
      if (!cancelled && persistedPreset) {
        dispatch(setThemePreset(persistedPreset));
      }
    });
    loadPersistedGlassIntensity().then((persistedGlass) => {
      if (!cancelled && persistedGlass !== null) {
        dispatch(setGlassIntensity(persistedGlass));
      }
    });
    loadPersistedGlassTransparency().then((persistedTransparency) => {
      if (!cancelled && persistedTransparency !== null) {
        dispatch(setGlassTransparency(persistedTransparency));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [dispatch]);

  const theme = useMemo(() => {
    const resolvedMode: 'light' | 'dark' =
      themeMode === 'dark'
        ? 'dark'
        : themeMode === 'light'
          ? 'light'
          : systemTheme === 'dark'
            ? 'dark'
            : 'light';
    return resolveThemePreset(themePreset, resolvedMode, glassIntensity, glassTransparency);
  }, [themeMode, systemTheme, themePreset, glassIntensity, glassTransparency]);

  return (
    <ThemeContext.Provider value={theme}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
