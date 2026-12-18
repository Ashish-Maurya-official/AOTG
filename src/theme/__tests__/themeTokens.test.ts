import lightTheme from '../lightTheme';
import darkTheme from '../darkTheme';
import {
  DEFAULT_GLASS_INTENSITY,
  DEFAULT_GLASS_TRANSPARENCY,
  DEFAULT_THEME_PRESET,
  THEME_PRESETS,
  THEME_PRESET_LIST,
  applyGlassIntensity,
  clampGlassIntensity,
  clampGlassTransparency,
  resolveAppTheme,
  resolveThemePreset,
} from '../presets';
import { FONT_SIZES, FONT_WEIGHTS, LINE_HEIGHTS, TEXT_VARIANTS } from '../typography';

describe('theme tokens, presets & glass intensity', () => {
  it('defines parity keys between lightTheme and darkTheme on unified monochrome canvases', () => {
    expect(darkTheme.colors.canvas).toBe('#090A0D');
    expect(darkTheme.colors.background).toBe('#090A0D');
    expect(lightTheme.colors.canvas).toBe('#F6F6F8');
    expect(lightTheme.colors.background).toBe('#F6F6F8');

    expect(Object.keys(darkTheme.colors).sort()).toEqual(Object.keys(lightTheme.colors).sort());
    expect(Object.keys(darkTheme.colors.syntax).sort()).toEqual(
      Object.keys(lightTheme.colors.syntax).sort(),
    );
    expect(Object.keys(darkTheme.colors.diff).sort()).toEqual(
      Object.keys(lightTheme.colors.diff).sort(),
    );
  });

  it('provides normalized integer font sizes and string weights', () => {
    for (const size of Object.values(FONT_SIZES)) {
      expect(Number.isInteger(size)).toBe(true);
    }
    for (const height of Object.values(LINE_HEIGHTS)) {
      expect(Number.isInteger(height)).toBe(true);
    }
    expect(Object.values(FONT_WEIGHTS)).toEqual(['400', '500', '600', '700', '800']);
    expect(TEXT_VARIANTS.body.fontSize).toBe(FONT_SIZES.body);
    expect(TEXT_VARIANTS.markdownBody.fontSize).toBe(FONT_SIZES.bodyLg);
  });

  it('registers Liquid Glass as the default extensible preset', () => {
    expect(DEFAULT_THEME_PRESET).toBe('liquid_glass');
    expect(THEME_PRESETS.liquid_glass.label).toBe('Liquid Glass');
    expect(THEME_PRESET_LIST.length).toBeGreaterThanOrEqual(1);
    expect(resolveThemePreset('non_existent', 'dark')).toBe(darkTheme);
    expect(resolveThemePreset('liquid_glass', 'light', DEFAULT_GLASS_INTENSITY, DEFAULT_GLASS_TRANSPARENCY)).toBe(lightTheme);
  });

  it('clamps and scales frosted intensity and transparency independently', () => {
    expect(clampGlassIntensity('bad')).toBe(1);
    expect(clampGlassIntensity(-2)).toBe(0);
    expect(clampGlassIntensity(5)).toBe(2);
    expect(clampGlassTransparency('bad')).toBe(1);
    expect(clampGlassTransparency(-1)).toBe(0);
    expect(clampGlassTransparency(4)).toBe(2);

    expect(applyGlassIntensity(darkTheme, 1, 1)).toBe(darkTheme);

    const flatDark = applyGlassIntensity(darkTheme, 0, 1);
    const ultraFrostedDark = applyGlassIntensity(darkTheme, 2, 1);
    expect(flatDark.glassIntensity).toBe(0);
    expect(flatDark.glassTransparency).toBe(1);
    expect(ultraFrostedDark.glassIntensity).toBe(2);
    expect(flatDark.colors.sheenTop[0]).toBe('rgba(255, 255, 255, 0)');
    expect(ultraFrostedDark.colors.sheenTop[0]).not.toBe(darkTheme.colors.sheenTop[0]);
    expect(flatDark.colors.border).not.toBe(ultraFrostedDark.colors.border);
    expect(flatDark.colors.headerGlass).not.toBe(ultraFrostedDark.colors.headerGlass);

    const opaqueDark = applyGlassIntensity(darkTheme, 1, 0);
    const clearDark = applyGlassIntensity(darkTheme, 1, 2);
    expect(opaqueDark.glassTransparency).toBe(0);
    expect(clearDark.glassTransparency).toBe(2);
    expect(opaqueDark.colors.headerGlass).not.toBe(clearDark.colors.headerGlass);
    expect(opaqueDark.colors.card).not.toBe(clearDark.colors.card);
    expect(opaqueDark.colors.sheet).not.toBe(clearDark.colors.sheet);
    expect(opaqueDark.colors.scrim).not.toBe(clearDark.colors.scrim);
    expect(opaqueDark.colors.fadeCanvasStops[0]).not.toBe(clearDark.colors.fadeCanvasStops[0]);

    const opaqueLight = applyGlassIntensity(lightTheme, 1, 0);
    const clearLight = applyGlassIntensity(lightTheme, 1, 2);
    expect(opaqueLight.colors.card).not.toBe(clearLight.colors.card);
    expect(opaqueLight.colors.headerGlass).not.toBe(clearLight.colors.headerGlass);
    expect(opaqueLight.colors.sheet).not.toBe(clearLight.colors.sheet);
  });

  it('backfills legacy 8-key Jest theme mocks safely via resolveAppTheme', () => {
    const legacyMock = {
      mode: 'dark' as const,
      colors: {
        primary: '#10A37F',
        background: '#16171B',
        card: '#22242B',
        text: '#ECECEC',
        secondaryText: '#9E9E9E',
        border: '#2F323C',
        error: '#FF453A',
        success: '#32D74B',
      },
    };
    const resolved = resolveAppTheme(legacyMock as unknown as Partial<typeof darkTheme>);
    expect(resolved.isDark).toBe(true);
    expect(resolved.colors.background).toBe('#16171B');
    expect(resolved.colors.sheet).toBe(darkTheme.colors.sheet);
    expect(resolved.colors.syntax.keyword).toBe(darkTheme.colors.syntax.keyword);
    expect(resolved.typography.sizes.body).toBe(14);
    expect(resolved.radii.pill).toBe(999);
  });
});
