import * as THREE from 'three';

export interface EnvironmentModeColors {
  fogHex: string;
  woodHex: string;
  fogHaze: number; // 0..1 atmospheric distance fog intensity
}

export interface EnvironmentLabConfig {
  light: EnvironmentModeColors;
  dark: EnvironmentModeColors;
}

export const ENV_LAB_STORAGE_KEY = 'books_v3_env_lab_v1';

export const DEFAULT_ENV_LAB_CONFIG: EnvironmentLabConfig = {
  light: {
    fogHex: '#e3d8c7',
    woodHex: '#c2a07d',
    fogHaze: 0.18
  },
  dark: {
    fogHex: '#0e0b09',
    woodHex: '#6e5039',
    fogHaze: 0.14
  }
};

export interface EnvironmentColorPreset {
  label: string;
  hex: string;
}

export const LIGHT_FOG_PRESETS: readonly EnvironmentColorPreset[] = [
  { label: 'Oatmeal', hex: '#e3d8c7' },
  { label: 'Warm Ivory', hex: '#efe8dc' },
  { label: 'Alabaster', hex: '#f6f2eb' },
  { label: 'Soft Linen', hex: '#e8e0d5' },
  { label: 'Morning Mist', hex: '#dfe4e6' },
  { label: 'Sage Fog', hex: '#dde3dc' },
  { label: 'Warm Sand', hex: '#dccab4' },
  { label: 'Blush Chalk', hex: '#ece1da' }
];

export const DARK_FOG_PRESETS: readonly EnvironmentColorPreset[] = [
  { label: 'Obsidian', hex: '#0e0b09' },
  { label: 'Espresso', hex: '#18120e' },
  { label: 'Midnight', hex: '#0d1117' },
  { label: 'Pine Night', hex: '#0c1310' },
  { label: 'Warm Peat', hex: '#1c1612' },
  { label: 'Charcoal', hex: '#151515' }
];

export const LIGHT_WOOD_PRESETS: readonly EnvironmentColorPreset[] = [
  { label: 'Honey Oak', hex: '#c2a07d' },
  { label: 'Nordic Birch', hex: '#dfc9ad' },
  { label: 'Bleached Ash', hex: '#e3d8c8' },
  { label: 'Golden Teak', hex: '#b5885c' },
  { label: 'Warm Cherry', hex: '#ad7250' },
  { label: 'Natural Walnut', hex: '#8c684c' },
  { label: 'Cream Lacquer', hex: '#ebe3d6' },
  { label: 'Sage Timber', hex: '#9eab99' }
];

export const DARK_WOOD_PRESETS: readonly EnvironmentColorPreset[] = [
  { label: 'Roasted Walnut', hex: '#6e5039' },
  { label: 'Mahogany', hex: '#613a2a' },
  { label: 'Smoked Oak', hex: '#574639' },
  { label: 'Warm Cedar', hex: '#875e40' },
  { label: 'Ebony Stain', hex: '#382e28' },
  { label: 'Amber Teak', hex: '#7d5b3a' }
];

export function normalizeHexColor(input: string, fallback: string): string {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = cleaned[0];
    const g = cleaned[1];
    const b = cleaned[2];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback.toLowerCase();
}

export function loadEnvironmentLabConfig(): EnvironmentLabConfig {
  if (typeof window === 'undefined') {
    return structuredCloneConfig(DEFAULT_ENV_LAB_CONFIG);
  }
  try {
    const raw = localStorage.getItem(ENV_LAB_STORAGE_KEY);
    if (!raw) return structuredCloneConfig(DEFAULT_ENV_LAB_CONFIG);
    const parsed = JSON.parse(raw) as Partial<EnvironmentLabConfig> | null;
    if (!parsed || typeof parsed !== 'object') {
      return structuredCloneConfig(DEFAULT_ENV_LAB_CONFIG);
    }
    return {
      light: {
        fogHex: normalizeHexColor(
          String(parsed.light?.fogHex || ''),
          DEFAULT_ENV_LAB_CONFIG.light.fogHex
        ),
        woodHex: normalizeHexColor(
          String(parsed.light?.woodHex || ''),
          DEFAULT_ENV_LAB_CONFIG.light.woodHex
        ),
        fogHaze: clampUnit(
          typeof parsed.light?.fogHaze === 'number'
            ? parsed.light.fogHaze
            : DEFAULT_ENV_LAB_CONFIG.light.fogHaze
        )
      },
      dark: {
        fogHex: normalizeHexColor(
          String(parsed.dark?.fogHex || ''),
          DEFAULT_ENV_LAB_CONFIG.dark.fogHex
        ),
        woodHex: normalizeHexColor(
          String(parsed.dark?.woodHex || ''),
          DEFAULT_ENV_LAB_CONFIG.dark.woodHex
        ),
        fogHaze: clampUnit(
          typeof parsed.dark?.fogHaze === 'number'
            ? parsed.dark.fogHaze
            : DEFAULT_ENV_LAB_CONFIG.dark.fogHaze
        )
      }
    };
  } catch {
    return structuredCloneConfig(DEFAULT_ENV_LAB_CONFIG);
  }
}

export function saveEnvironmentLabConfig(cfg: EnvironmentLabConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(ENV_LAB_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore quota errors
  }
}

function clampUnit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

function structuredCloneConfig(cfg: EnvironmentLabConfig): EnvironmentLabConfig {
  return {
    light: { ...cfg.light },
    dark: { ...cfg.dark }
  };
}

export interface HslTriplet {
  h: number; // 0..360
  s: number; // 0..100
  l: number; // 0..100
}

const TMP_HSL_COLOR = new THREE.Color();
const TMP_HSL_OUT = { h: 0, s: 0, l: 0 };

export function hexToHslTriplet(hex: string): HslTriplet {
  TMP_HSL_COLOR.set(normalizeHexColor(hex, '#c2a07d'));
  TMP_HSL_COLOR.getHSL(TMP_HSL_OUT, THREE.SRGBColorSpace);
  return {
    h: Math.round(TMP_HSL_OUT.h * 360),
    s: Math.round(TMP_HSL_OUT.s * 100),
    l: Math.round(TMP_HSL_OUT.l * 100)
  };
}

export function hslTripletToHex(hsl: HslTriplet): string {
  const hNorm = (((hsl.h % 360) + 360) % 360) / 360;
  const sNorm = clampUnit(hsl.s / 100);
  const lNorm = clampUnit(hsl.l / 100);
  TMP_HSL_COLOR.setHSL(hNorm, sNorm, lNorm, THREE.SRGBColorSpace);
  return `#${TMP_HSL_COLOR.getHexString()}`;
}

export interface LiveEnvironmentPalette {
  version: number;
  lightFogHex: string;
  darkFogHex: string;
  lightFog: THREE.Color;
  darkFog: THREE.Color;
  lightCurtain: THREE.Color;
  darkCurtain: THREE.Color;
  lightWood: THREE.Color;
  darkWood: THREE.Color;
  lightBack: THREE.Color;
  darkBack: THREE.Color;
  lightTrim: THREE.Color;
  darkTrim: THREE.Color;
  lightFogHaze: number;
  darkFogHaze: number;
}

function deriveWoodSubTones(
  baseWoodHex: string,
  mode: 'light' | 'dark',
  outWood: THREE.Color,
  outBack: THREE.Color,
  outTrim: THREE.Color
): void {
  outWood.set(baseWoodHex);
  const hsl = { h: 0, s: 0, l: 0 };
  outWood.getHSL(hsl, THREE.SRGBColorSpace);

  if (mode === 'light') {
    outBack.setHSL(
      hsl.h,
      clampUnit(hsl.s * 0.86),
      clampUnit(hsl.l * 0.868),
      THREE.SRGBColorSpace
    );
    outTrim.setHSL(
      hsl.h,
      clampUnit(hsl.s * 0.76),
      clampUnit(hsl.l * 0.76),
      THREE.SRGBColorSpace
    );
  } else {
    outBack.setHSL(
      hsl.h,
      clampUnit(hsl.s * 1.02),
      clampUnit(hsl.l * 0.668),
      THREE.SRGBColorSpace
    );
    outTrim.setHSL(
      hsl.h,
      clampUnit(hsl.s * 0.9),
      clampUnit(Math.min(0.88, hsl.l * 1.29)),
      THREE.SRGBColorSpace
    );
  }
}

function deriveCurtainTone(fogHex: string, mode: 'light' | 'dark', out: THREE.Color): void {
  out.set(fogHex);
  if (mode === 'light') {
    const hsl = { h: 0, s: 0, l: 0 };
    out.getHSL(hsl, THREE.SRGBColorSpace);
    out.setHSL(hsl.h, clampUnit(hsl.s * 0.96), clampUnit(hsl.l * 0.965), THREE.SRGBColorSpace);
  }
}

export function createLiveEnvironmentPalette(cfg: EnvironmentLabConfig): LiveEnvironmentPalette {
  const pal: LiveEnvironmentPalette = {
    version: 1,
    lightFogHex: cfg.light.fogHex,
    darkFogHex: cfg.dark.fogHex,
    lightFog: new THREE.Color(cfg.light.fogHex),
    darkFog: new THREE.Color(cfg.dark.fogHex),
    lightCurtain: new THREE.Color(),
    darkCurtain: new THREE.Color(),
    lightWood: new THREE.Color(),
    darkWood: new THREE.Color(),
    lightBack: new THREE.Color(),
    darkBack: new THREE.Color(),
    lightTrim: new THREE.Color(),
    darkTrim: new THREE.Color(),
    lightFogHaze: cfg.light.fogHaze,
    darkFogHaze: cfg.dark.fogHaze
  };
  syncLiveEnvironmentPalette(pal, cfg);
  return pal;
}

export function syncLiveEnvironmentPalette(
  pal: LiveEnvironmentPalette,
  cfg: EnvironmentLabConfig
): void {
  const lFog = normalizeHexColor(cfg.light.fogHex, DEFAULT_ENV_LAB_CONFIG.light.fogHex);
  const dFog = normalizeHexColor(cfg.dark.fogHex, DEFAULT_ENV_LAB_CONFIG.dark.fogHex);
  const lWood = normalizeHexColor(cfg.light.woodHex, DEFAULT_ENV_LAB_CONFIG.light.woodHex);
  const dWood = normalizeHexColor(cfg.dark.woodHex, DEFAULT_ENV_LAB_CONFIG.dark.woodHex);

  pal.lightFogHex = lFog;
  pal.darkFogHex = dFog;
  pal.lightFog.set(lFog);
  pal.darkFog.set(dFog);
  deriveCurtainTone(lFog, 'light', pal.lightCurtain);
  deriveCurtainTone(dFog, 'dark', pal.darkCurtain);

  deriveWoodSubTones(lWood, 'light', pal.lightWood, pal.lightBack, pal.lightTrim);
  deriveWoodSubTones(dWood, 'dark', pal.darkWood, pal.darkBack, pal.darkTrim);

  pal.lightFogHaze = clampUnit(cfg.light.fogHaze);
  pal.darkFogHaze = clampUnit(cfg.dark.fogHaze);
  pal.version += 1;
}
