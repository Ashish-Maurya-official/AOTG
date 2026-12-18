import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@reduxjs/toolkit', () => ({
    createSlice: jest.fn(({ name, initialState, reducers }) => {
        const actionNames = Object.keys(reducers);
        const actions: Record<string, any> = {};
        for (const key of actionNames) {
            actions[key] = (payload?: any) => ({ type: `${name}/${key}`, payload });
        }
        return {
            name,
            initialState,
            actions,
            reducer: (state = initialState, action: any) => {
                const actionKey = typeof action?.type === 'string' && action.type.startsWith(`${name}/`)
                    ? action.type.slice(name.length + 1)
                    : '';
                const entry = reducers[actionKey];
                if (entry) {
                    const handler = typeof entry === 'function' ? entry : entry.reducer;
                    handler(state, action);
                }
                return state;
            },
        };
    }),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
    getItem: jest.fn(),
    setItem: jest.fn(),
}));

import themeReducer, {
    setTheme,
    toggleTheme,
    setThemePreset,
    setGlassIntensity,
    setGlassTransparency,
    loadPersistedTheme,
    loadPersistedThemePreset,
    loadPersistedGlassIntensity,
    loadPersistedGlassTransparency,
    THEME_STORAGE_KEY,
    THEME_PRESET_STORAGE_KEY,
    GLASS_INTENSITY_STORAGE_KEY,
    GLASS_TRANSPARENCY_STORAGE_KEY,
} from '../themeSlice';

describe('themeSlice', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('sets theme mode and triggers persistence', () => {
        const state = themeReducer({ themeMode: 'system' }, setTheme('dark'));
        expect(state.themeMode).toBe('dark');
        expect(AsyncStorage.setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, 'dark');
    });

    it('toggles theme mode from light to dark and triggers persistence', () => {
        const state = themeReducer({ themeMode: 'light' }, toggleTheme());
        expect(state.themeMode).toBe('dark');
        expect(AsyncStorage.setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, 'dark');
    });

    it('toggles theme mode from dark to light and triggers persistence', () => {
        const state = themeReducer({ themeMode: 'dark' }, toggleTheme());
        expect(state.themeMode).toBe('light');
        expect(AsyncStorage.setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, 'light');
    });

    it('toggles theme with explicit target mode and triggers persistence', () => {
        const state = themeReducer({ themeMode: 'system' }, toggleTheme('dark'));
        expect(state.themeMode).toBe('dark');
        expect(AsyncStorage.setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, 'dark');
    });

    it('loads persisted theme mode when valid', async () => {
        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('dark');
        const mode = await loadPersistedTheme();
        expect(mode).toBe('dark');
    });

    it('returns null when persisted theme is absent or corrupted', async () => {
        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce(null);
        const mode = await loadPersistedTheme();
        expect(mode).toBeNull();
    });

    it('persists and clamps theme preset and glassmorphism intensity', async () => {
        const presetState = themeReducer({ themeMode: 'system' }, setThemePreset('liquid_glass'));
        expect(presetState.themePreset).toBe('liquid_glass');
        expect(AsyncStorage.setItem).toHaveBeenCalledWith(THEME_PRESET_STORAGE_KEY, 'liquid_glass');

        const clampedHigh = themeReducer({ themeMode: 'dark' }, setGlassIntensity(4.5));
        expect(clampedHigh.glassIntensity).toBe(2);
        expect(AsyncStorage.setItem).toHaveBeenCalledWith(GLASS_INTENSITY_STORAGE_KEY, '2');

        const clampedLow = themeReducer({ themeMode: 'dark' }, setGlassIntensity(-1));
        expect(clampedLow.glassIntensity).toBe(0);

        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('liquid_glass');
        expect(await loadPersistedThemePreset()).toBe('liquid_glass');

        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('unknown_preset');
        expect(await loadPersistedThemePreset()).toBeNull();

        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('1.5');
        expect(await loadPersistedGlassIntensity()).toBe(1.5);

        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('not-a-number');
        expect(await loadPersistedGlassIntensity()).toBeNull();

        const transHigh = themeReducer({ themeMode: 'dark' }, setGlassTransparency(3.2));
        expect(transHigh.glassTransparency).toBe(2);
        expect(AsyncStorage.setItem).toHaveBeenCalledWith(GLASS_TRANSPARENCY_STORAGE_KEY, '2');

        const transLow = themeReducer({ themeMode: 'dark' }, setGlassTransparency(-0.5));
        expect(transLow.glassTransparency).toBe(0);

        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('1.25');
        expect(await loadPersistedGlassTransparency()).toBe(1.25);

        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('bad-value');
        expect(await loadPersistedGlassTransparency()).toBeNull();
    });
});
