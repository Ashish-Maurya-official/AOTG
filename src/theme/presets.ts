import lightTheme, { type AppTheme, type ThemeColors } from './lightTheme';
import darkTheme from './darkTheme';
import { GRADIENTS, RADII, SHADOWS, SPACING } from './tokens';
import { typography } from './typography';

/**
 * Extensible theme preset registry.
 * Add future theme presets here (each providing paired `light` and `dark` AppTheme palettes)
 * without changing component styling consumers.
 */
export type ThemePresetId = 'liquid_glass';

export interface ThemePresetDefinition {
  id: ThemePresetId;
  label: string;
  description: string;
  previewSwatches: readonly [string, string, string];
  light: AppTheme;
  dark: AppTheme;
}

export const DEFAULT_THEME_PRESET: ThemePresetId = 'liquid_glass';
export const DEFAULT_GLASS_INTENSITY = 1;
export const MIN_GLASS_INTENSITY = 0;
export const MAX_GLASS_INTENSITY = 2;

export const DEFAULT_GLASS_TRANSPARENCY = 1;
export const MIN_GLASS_TRANSPARENCY = 0;
export const MAX_GLASS_TRANSPARENCY = 2;

export const THEME_PRESETS: Record<ThemePresetId, ThemePresetDefinition> = {
  liquid_glass: {
    id: 'liquid_glass',
    label: 'Liquid Glass',
    description: 'Frosted monochrome layers with subtle specular highlights and hairline borders.',
    previewSwatches: ['#090A0D', '#FFFFFF', '#A1A1AA'],
    light: lightTheme,
    dark: darkTheme,
  },
};

export const THEME_PRESET_LIST: readonly ThemePresetDefinition[] = Object.values(THEME_PRESETS);

export function isValidThemePresetId(raw: unknown): raw is ThemePresetId {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(THEME_PRESETS, raw);
}

function clampNormalizedFactor(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const rounded = Math.round(value * 100) / 100;
  return Math.max(min, Math.min(max, rounded));
}

export function clampGlassIntensity(value: unknown): number {
  return clampNormalizedFactor(
    value,
    DEFAULT_GLASS_INTENSITY,
    MIN_GLASS_INTENSITY,
    MAX_GLASS_INTENSITY,
  );
}

export function clampGlassTransparency(value: unknown): number {
  return clampNormalizedFactor(
    value,
    DEFAULT_GLASS_TRANSPARENCY,
    MIN_GLASS_TRANSPARENCY,
    MAX_GLASS_TRANSPARENCY,
  );
}

function parseRgba(color: string): [number, number, number, number] | null {
  const match = color.match(
    /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*([0-9]*\.?[0-9]+)\s*\)$/i,
  );
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
}

function formatRgba(r: number, g: number, b: number, alpha: number): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  const ca = Math.max(0, Math.min(1, Math.round(alpha * 1000) / 1000));
  return `rgba(${cr}, ${cg}, ${cb}, ${ca})`;
}

function scaleRgbaAlpha(color: string, factor: number, minAlpha = 0, maxAlpha = 0.99): string {
  const parsed = parseRgba(color);
  if (!parsed) return color;
  const [r, g, b, baseA] = parsed;
  const nextA = Math.max(minAlpha, Math.min(maxAlpha, Math.round(baseA * factor * 1000) / 1000));
  return formatRgba(r, g, b, nextA);
}

function lerpOverlayAlpha(color: string, opacityWhenFlat: number, opacityWhenMax: number, intensity: number): string {
  const parsed = parseRgba(color);
  if (!parsed) return color;
  const [r, g, b, baseA] = parsed;
  let nextA = baseA;
  if (intensity < 1) {
    nextA = opacityWhenFlat + (baseA - opacityWhenFlat) * intensity;
  } else if (intensity > 1) {
    const t = intensity - 1;
    nextA = baseA + (opacityWhenMax - baseA) * t;
  }
  return formatRgba(r, g, b, nextA);
}

function adjustFloatingGlass(
  color: string,
  isDark: boolean,
  intensity: number,
  transparency: number,
  opaqueAlpha: number,
  clearAlpha: number,
): string {
  const sized = lerpOverlayAlpha(color, opaqueAlpha, clearAlpha, transparency);
  const parsed = parseRgba(sized);
  if (!parsed) return sized;
  let [r, g, b, a] = parsed;
  if (isDark) {
    // Frosted shifts dark floating surfaces from crisp obsidian slate -> luminous frosted mist
    if (intensity < 1) {
      const k = 1 - intensity;
      r = r + (14 - r) * k;
      g = g + (15 - g) * k;
      b = b + (19 - b) * k;
    } else if (intensity > 1) {
      const k = intensity - 1;
      r = r + (72 - r) * k;
      g = g + (76 - g) * k;
      b = b + (90 - b) * k;
      a = Math.min(0.98, a + 0.08 * k);
    }
  } else if (intensity !== 1) {
    a = Math.max(0.08, Math.min(0.99, a + (intensity - 1) * 0.06));
  }
  return formatRgba(r, g, b, a);
}

function adjustDarkCardSurface(
  color: string,
  intensity: number,
  transparency: number,
  maxAlpha: number,
  solidTargetAlpha: number,
): string {
  const parsed = parseRgba(color);
  if (!parsed) return color;
  const [, , , baseA] = parsed;
  const frostScale = 0.25 + intensity * 0.85;
  if (transparency < 1) {
    const solidMix = 1 - transparency;
    const frostAlpha = Math.min(maxAlpha, baseA * frostScale);
    const nextA = frostAlpha + (solidTargetAlpha - frostAlpha) * solidMix;
    const r = 255 + (20 - 255) * solidMix;
    const g = 255 + (22 - 255) * solidMix;
    const b = 255 + (28 - 255) * solidMix;
    return formatRgba(r, g, b, nextA);
  }
  const clearFade = 1 - (transparency - 1) * 0.68;
  const nextA = Math.max(0.01, Math.min(maxAlpha, baseA * frostScale * clearFade));
  return formatRgba(255, 255, 255, nextA);
}

/**
 * Scales frosted surface haze, specular sheen, borders, and glass transparency
 * around `[0, 2]` multipliers (`1.0` for both returns `baseTheme` as-is).
 */
export function applyGlassIntensity(
  baseTheme: AppTheme,
  rawIntensity: number,
  rawTransparency: number = DEFAULT_GLASS_TRANSPARENCY,
): AppTheme {
  const intensity = clampGlassIntensity(rawIntensity);
  const transparency = clampGlassTransparency(rawTransparency);
  if (
    Math.abs(intensity - 1) < 0.005 &&
    Math.abs(transparency - 1) < 0.005 &&
    baseTheme.glassIntensity === 1 &&
    baseTheme.glassTransparency === 1
  ) {
    return baseTheme;
  }

  const isDark = baseTheme.mode === 'dark';
  const pillFillScale =
    (0.32 + intensity * 0.82) *
    (transparency <= 1 ? 1 + (1 - transparency) * 0.75 : 1 - (transparency - 1) * 0.65);
  const borderScale = 0.40 + intensity * 0.65;
  const sheenScale = intensity;
  const fadeFactor = transparency <= 1 ? 1 : Math.max(0.18, 1 - (transparency - 1) * 0.78);
  const c = baseTheme.colors;

  const nextColors = {
    ...c,
    card: isDark
      ? adjustDarkCardSurface(c.card, intensity, transparency, 0.16, 0.92)
      : lerpOverlayAlpha(c.card, 0.99, 0.18, transparency),
    surface: isDark
      ? adjustDarkCardSurface(c.surface, intensity, transparency, 0.16, 0.92)
      : lerpOverlayAlpha(c.surface, 0.99, 0.18, transparency),
    surfaceActive: isDark
      ? adjustDarkCardSurface(c.surfaceActive, intensity, transparency, 0.24, 0.95)
      : lerpOverlayAlpha(c.surfaceActive, 1, 0.28, transparency),
    surfaceSubtle: scaleRgbaAlpha(c.surfaceSubtle, pillFillScale, 0.01, 0.22),
    surfacePill: scaleRgbaAlpha(c.surfacePill, pillFillScale, 0.014, 0.28),
    headerGlass: adjustFloatingGlass(
      c.headerGlass,
      isDark,
      intensity,
      transparency,
      isDark ? 0.98 : 0.99,
      isDark ? 0.10 : 0.14,
    ),
    sheet: lerpOverlayAlpha(c.sheet, 0.995, isDark ? 0.52 : 0.58, transparency),
    dialog: lerpOverlayAlpha(c.dialog, 0.995, isDark ? 0.54 : 0.60, transparency),
    scrim: lerpOverlayAlpha(c.scrim, isDark ? 0.86 : 0.60, isDark ? 0.22 : 0.12, transparency),
    scrimSheet: lerpOverlayAlpha(
      c.scrimSheet,
      isDark ? 0.82 : 0.56,
      isDark ? 0.20 : 0.12,
      transparency,
    ),
    border: scaleRgbaAlpha(c.border, borderScale, 0.04, 0.34),
    borderStrong: scaleRgbaAlpha(c.borderStrong, borderScale, 0.08, 0.48),
    borderActive: scaleRgbaAlpha(c.borderActive, borderScale, 0.15, 0.64),
    sheenTop: [
      scaleRgbaAlpha(c.sheenTop[0], sheenScale, 0, isDark ? 0.34 : 0.99),
      c.sheenTop[1],
    ] as const,
    ambientTop: [
      scaleRgbaAlpha(c.ambientTop[0], sheenScale, 0, isDark ? 0.20 : 0.11),
      c.ambientTop[1],
    ] as const,
    fadeCanvasStops:
      fadeFactor === 1
        ? c.fadeCanvasStops
        : ([
            scaleRgbaAlpha(c.fadeCanvasStops[0], fadeFactor, 0, 0.99),
            scaleRgbaAlpha(c.fadeCanvasStops[1], fadeFactor, 0, 0.99),
            scaleRgbaAlpha(c.fadeCanvasStops[2], fadeFactor, 0, 0.99),
            c.fadeCanvasStops[3],
          ] as const),
  };

  return {
    ...baseTheme,
    glassIntensity: intensity,
    glassTransparency: transparency,
    colors: nextColors,
  };
}

export function resolveThemePreset(
  presetId: unknown,
  mode: 'light' | 'dark',
  glassIntensity: number = DEFAULT_GLASS_INTENSITY,
  glassTransparency: number = DEFAULT_GLASS_TRANSPARENCY,
): AppTheme {
  const safeId: ThemePresetId = isValidThemePresetId(presetId) ? presetId : DEFAULT_THEME_PRESET;
  const preset = THEME_PRESETS[safeId];
  const base = mode === 'dark' ? preset.dark : preset.light;
  return applyGlassIntensity(base, glassIntensity, glassTransparency);
}

export interface ResolvedAppTheme extends AppTheme {
  isDark: boolean;
}

/**
 * Normalizes a full `AppTheme` or minimal partial `{ mode, colors }` mock object
 * into a complete theme containing unified monochrome surfaces, typography, radii,
 * spacing, shadows, and gradients.
 */
export function resolveAppTheme(rawTheme: Partial<AppTheme> | null | undefined): ResolvedAppTheme {
  const mode: 'light' | 'dark' = rawTheme?.mode === 'dark' ? 'dark' : 'light';
  const isDark = mode === 'dark';
  const base = isDark ? darkTheme : lightTheme;

  if (
    rawTheme &&
    rawTheme.typography &&
    rawTheme.radii &&
    rawTheme.spacing &&
    rawTheme.colors &&
    typeof (rawTheme.colors as Partial<ThemeColors>).sheet === 'string'
  ) {
    return {
      ...(rawTheme as AppTheme),
      isDark,
    };
  }

  return {
    mode,
    presetId: rawTheme?.presetId ?? DEFAULT_THEME_PRESET,
    glassIntensity: rawTheme?.glassIntensity ?? DEFAULT_GLASS_INTENSITY,
    glassTransparency: rawTheme?.glassTransparency ?? DEFAULT_GLASS_TRANSPARENCY,
    colors: {
      ...base.colors,
      ...(rawTheme?.colors ?? {}),
      syntax: {
        ...base.colors.syntax,
        ...(rawTheme?.colors?.syntax ?? {}),
      },
      diff: {
        ...base.colors.diff,
        ...(rawTheme?.colors?.diff ?? {}),
      },
    },
    typography: rawTheme?.typography ?? typography,
    radii: rawTheme?.radii ?? RADII,
    spacing: rawTheme?.spacing ?? SPACING,
    shadows: rawTheme?.shadows ?? SHADOWS,
    gradients: rawTheme?.gradients ?? GRADIENTS,
    isDark,
  };
}
