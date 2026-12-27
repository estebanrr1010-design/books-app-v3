import type { CSSProperties } from 'react';

export interface HigThemeTokens {
  isLight: boolean;
  // Floating translucent Apple system materials (Navigation bars, HUD pills, Popovers, Sheets)
  navGlassBg: string;
  sheetGlassBg: string;
  popoverGlassBg: string;
  cardBg: string;
  groupedSectionBg: string;
  groupedRowBg: string;
  inputBg: string;
  subtleFill: string;
  activeSegmentBg: string;
  activeSegmentText: string;

  // Borders & Hairline Separators
  glassBorder: string;
  cardBorder: string;
  separator: string;
  inputBorder: string;

  // Semantic Text Hierarchy (WCAG AA+ >= 4.6:1 contrast in both Light & Dark modes)
  labelPrimary: string;
  labelSecondary: string;
  labelTertiary: string;

  // Semantic Accents (Harmonized with warm editorial library & Apple system semantics)
  accentPrimary: string; // Warm forest sage
  accentPrimarySoft: string;
  accentPrimaryBorder: string;
  accentPrimaryText: string;

  accentWarm: string; // Editorial gold / amber
  accentWarmSoft: string;
  accentWarmBorder: string;

  destructive: string; // Apple HIG destructive red
  destructiveSoft: string;
  destructiveBorder: string;

  // Elevations
  pillShadow: string;
  sheetShadow: string;
  cardShadow: string;
  scrimBg: string;
}

export function getHigThemeTokens(
  isLight: boolean,
  isFestive = false,
  isLowGlass = false
): HigThemeTokens {
  if (isLight) {
    return {
      isLight: true,
      navGlassBg: isLowGlass ? 'rgba(247, 243, 236, 0.96)' : 'var(--lg-glass)',
      sheetGlassBg: 'var(--lg-glass-thick)',
      popoverGlassBg: 'var(--lg-glass-thick)',
      cardBg: 'rgba(255, 255, 255, 0.94)',
      groupedSectionBg: 'rgba(255, 255, 255, 0.78)',
      groupedRowBg: 'rgba(255, 255, 255, 0.88)',
      inputBg: 'rgba(38, 30, 22, 0.055)',
      subtleFill: 'rgba(38, 30, 22, 0.065)',
      activeSegmentBg: isFestive ? '#1f422b' : '#ffffff',
      activeSegmentText: isFestive ? '#f7f5f0' : '#191512',

      glassBorder: isFestive ? '1px solid rgba(52, 102, 66, 0.24)' : 'var(--lg-border)',
      cardBorder: isFestive
        ? '1px solid rgba(52, 102, 66, 0.2)'
        : '1px solid rgba(38, 30, 22, 0.09)',
      separator: 'rgba(38, 30, 22, 0.09)',
      inputBorder: '1px solid rgba(38, 30, 22, 0.13)',

      labelPrimary: '#191512',
      labelSecondary: '#61564a',
      labelTertiary: '#827567',

      accentPrimary: '#357a4b',
      accentPrimarySoft: 'rgba(53, 122, 75, 0.13)',
      accentPrimaryBorder: '1px solid rgba(53, 122, 75, 0.34)',
      accentPrimaryText: '#1e522f',

      accentWarm: '#b87d24',
      accentWarmSoft: 'rgba(184, 125, 36, 0.14)',
      accentWarmBorder: '1px solid rgba(184, 125, 36, 0.34)',

      destructive: '#c9342b',
      destructiveSoft: 'rgba(217, 56, 48, 0.12)',
      destructiveBorder: '1px solid rgba(217, 56, 48, 0.32)',

      pillShadow: 'var(--lg-shadow)',
      sheetShadow: 'var(--lg-shadow-float)',
      cardShadow: '0 6px 20px rgba(38, 28, 18, 0.055), 0 1px 2px rgba(38, 28, 18, 0.03)',
      scrimBg: 'rgba(24, 19, 15, 0.34)'
    };
  }

  return {
    isLight: false,
    navGlassBg: isLowGlass ? 'rgba(26, 22, 19, 0.92)' : 'var(--lg-glass)',
    sheetGlassBg: 'var(--lg-glass-thick)',
    popoverGlassBg: 'var(--lg-glass-thick)',
    cardBg: 'rgba(28, 24, 21, 0.86)',
    groupedSectionBg: 'rgba(255, 248, 240, 0.055)',
    groupedRowBg: 'rgba(255, 248, 240, 0.05)',
    inputBg: 'rgba(255, 248, 240, 0.075)',
    subtleFill: 'rgba(255, 248, 240, 0.08)',
    activeSegmentBg: isFestive ? 'rgba(42, 86, 54, 0.72)' : 'rgba(255, 249, 240, 0.18)',
    activeSegmentText: '#faf6ef',

    glassBorder: isFestive ? '1px solid rgba(223, 180, 106, 0.32)' : 'var(--lg-border)',
    cardBorder: isFestive
      ? '1px solid rgba(223, 180, 106, 0.22)'
      : '1px solid rgba(255, 248, 240, 0.11)',
    separator: 'rgba(255, 248, 240, 0.10)',
    inputBorder: '1px solid rgba(255, 248, 240, 0.16)',

    labelPrimary: '#f7f3ec',
    labelSecondary: '#b5aba0',
    labelTertiary: '#968c81',

    accentPrimary: '#52a368',
    accentPrimarySoft: 'rgba(116, 174, 130, 0.20)',
    accentPrimaryBorder: '1px solid rgba(132, 186, 145, 0.44)',
    accentPrimaryText: '#d9efe0',

    accentWarm: '#dfa95b',
    accentWarmSoft: 'rgba(223, 169, 91, 0.18)',
    accentWarmBorder: '1px solid rgba(223, 169, 91, 0.40)',

    destructive: '#ff6961',
    destructiveSoft: 'rgba(239, 76, 68, 0.17)',
    destructiveBorder: '1px solid rgba(248, 113, 113, 0.40)',

    pillShadow:
      '0 12px 28px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 248, 240, 0.18)',
    sheetShadow: 'var(--lg-shadow-float)',
    cardShadow: '0 12px 28px rgba(0, 0, 0, 0.44)',
    scrimBg: 'rgba(8, 6, 5, 0.66)'
  };
}

export const HIG_MIN_TOUCH: CSSProperties = {
  minWidth: 44,
  minHeight: 44
};
