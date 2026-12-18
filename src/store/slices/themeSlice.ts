import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { type AppLocale, isValidAppLocale } from '../../i18n';
import {
  DEFAULT_GLASS_INTENSITY,
  DEFAULT_GLASS_TRANSPARENCY,
  DEFAULT_THEME_PRESET,
  type ThemePresetId,
  clampGlassIntensity,
  clampGlassTransparency,
  isValidThemePresetId,
} from '../../theme/presets';

export const THEME_STORAGE_KEY = '@aotg/theme_mode';
export const LOCALE_STORAGE_KEY = '@aotg/app_locale';
export const THEME_PRESET_STORAGE_KEY = '@aotg/theme_preset';
export const GLASS_INTENSITY_STORAGE_KEY = '@aotg/glass_intensity';
export const GLASS_TRANSPARENCY_STORAGE_KEY = '@aotg/glass_transparency';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface ThemeState {
  themeMode: ThemeMode;
  locale?: AppLocale;
  themePreset?: ThemePresetId;
  glassIntensity?: number;
  glassTransparency?: number;
}

const initialState: ThemeState = {
  themeMode: 'system',
  locale: 'en',
  themePreset: DEFAULT_THEME_PRESET,
  glassIntensity: DEFAULT_GLASS_INTENSITY,
  glassTransparency: DEFAULT_GLASS_TRANSPARENCY,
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

/**
 * Load persisted theme preset ID (defaults cleanly if missing/invalid).
 */
export async function loadPersistedThemePreset(): Promise<ThemePresetId | null> {
  try {
    const raw = await AsyncStorage.getItem(THEME_PRESET_STORAGE_KEY);
    return isValidThemePresetId(raw) ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Persist selected theme preset ID to AsyncStorage.
 */
export async function savePersistedThemePreset(preset: ThemePresetId): Promise<void> {
  try {
    await AsyncStorage.setItem(THEME_PRESET_STORAGE_KEY, preset);
  } catch {}
}

/**
 * Load persisted glassmorphism intensity multiplier (`0`..`2`).
 */
export async function loadPersistedGlassIntensity(): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(GLASS_INTENSITY_STORAGE_KEY);
    if (raw == null) {
      return null;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampGlassIntensity(parsed) : null;
  } catch {
    return null;
  }
}

/**
 * Persist glassmorphism intensity multiplier to AsyncStorage.
 */
export async function savePersistedGlassIntensity(intensity: number): Promise<void> {
  try {
    await AsyncStorage.setItem(GLASS_INTENSITY_STORAGE_KEY, String(clampGlassIntensity(intensity)));
  } catch {}
}

/**
 * Load persisted glass transparency multiplier (`0`..`2`).
 */
export async function loadPersistedGlassTransparency(): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(GLASS_TRANSPARENCY_STORAGE_KEY);
    if (raw == null) {
      return null;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampGlassTransparency(parsed) : null;
  } catch {
    return null;
  }
}

/**
 * Persist glass transparency multiplier to AsyncStorage.
 */
export async function savePersistedGlassTransparency(transparency: number): Promise<void> {
  try {
    await AsyncStorage.setItem(
      GLASS_TRANSPARENCY_STORAGE_KEY,
      String(clampGlassTransparency(transparency)),
    );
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

    setThemePreset: (state, action: PayloadAction<ThemePresetId>) => {
      const next = isValidThemePresetId(action.payload) ? action.payload : DEFAULT_THEME_PRESET;
      state.themePreset = next;
      savePersistedThemePreset(next);
    },

    setGlassIntensity: (state, action: PayloadAction<number>) => {
      const next = clampGlassIntensity(action.payload);
      state.glassIntensity = next;
      savePersistedGlassIntensity(next);
    },

    setGlassTransparency: (state, action: PayloadAction<number>) => {
      const next = clampGlassTransparency(action.payload);
      state.glassTransparency = next;
      savePersistedGlassTransparency(next);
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

export const {
  setTheme,
  setAppLocale,
  setThemePreset,
  setGlassIntensity,
  setGlassTransparency,
  toggleTheme,
} = themeSlice.actions;

export default themeSlice.reducer;
