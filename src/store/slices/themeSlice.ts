import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { type AppLocale, isValidAppLocale } from '../../i18n';

export const THEME_STORAGE_KEY = '@aotg/theme_mode';
export const LOCALE_STORAGE_KEY = '@aotg/app_locale';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface ThemeState {
  themeMode: ThemeMode;
  locale?: AppLocale;
}

const initialState: ThemeState = {
  themeMode: 'system',
  locale: 'en',
};

/**
 * Load persisted theme mode from AsyncStorage.
 */
export async function loadPersistedTheme(): Promise<ThemeMode | null> {
  try {
    const raw = await AsyncStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Persist theme mode preference to AsyncStorage.
 */
export async function savePersistedTheme(mode: ThemeMode): Promise<void> {
  try {
    await AsyncStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {}
}

export async function loadPersistedLocale(): Promise<AppLocale | null> {
  try {
    const raw = await AsyncStorage.getItem(LOCALE_STORAGE_KEY);
    return isValidAppLocale(raw) ? raw : null;
  } catch {
    return null;
  }
}

export async function savePersistedLocale(locale: AppLocale): Promise<void> {
  try {
    await AsyncStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {}
}

const themeSlice = createSlice({
  name: 'theme',
  initialState,
  reducers: {
    setTheme: (state, action: PayloadAction<ThemeMode>) => {
      state.themeMode = action.payload;
      savePersistedTheme(action.payload);
    },

    setAppLocale: (state, action: PayloadAction<AppLocale>) => {
      const next = isValidAppLocale(action.payload) ? action.payload : 'en';
      state.locale = next;
      savePersistedLocale(next);
    },

    toggleTheme: {
      reducer: (state, action: PayloadAction<ThemeMode | undefined>) => {
        let newMode: ThemeMode;
        if (action.payload) {
          newMode = action.payload;
        } else {
          newMode = state.themeMode === 'light' ? 'dark' : 'light';
        }
        state.themeMode = newMode;
        savePersistedTheme(newMode);
      },
      prepare: (targetMode?: ThemeMode) => ({ payload: targetMode }),
    },
  },
});

export const { setTheme, setAppLocale, toggleTheme } = themeSlice.actions;

export default themeSlice.reducer;
