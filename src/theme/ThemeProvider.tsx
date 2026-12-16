import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  ReactNode,
} from 'react';
import { useColorScheme } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';

import lightTheme from './lightTheme';
import darkTheme from './darkTheme';
import { RootState } from '../store/store';
import {
  loadPersistedLocale,
  loadPersistedTheme,
  setAppLocale,
  setTheme,
} from '../store/slices/themeSlice';

export type ThemeType = typeof lightTheme;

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
    return () => {
      cancelled = true;
    };
  }, [dispatch]);

  const theme = useMemo(() => {
    switch (themeMode) {
      case 'light':
        return lightTheme;

      case 'dark':
        return darkTheme;

      case 'system':
      default:
        return systemTheme === 'dark' ? darkTheme : lightTheme;
    }
  }, [themeMode, systemTheme]);

  return (
    <ThemeContext.Provider value={theme}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
