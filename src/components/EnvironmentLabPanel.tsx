import React, { useCallback, useMemo, useState } from 'react';
import {
  DARK_FOG_PRESETS,
  DARK_WOOD_PRESETS,
  DEFAULT_ENV_LAB_CONFIG,
  LIGHT_FOG_PRESETS,
  LIGHT_WOOD_PRESETS,
  hexToHslTriplet,
  hslTripletToHex,
  normalizeHexColor,
  saveEnvironmentLabConfig,
  syncLiveEnvironmentPalette,
  type EnvironmentLabConfig,
  type LiveEnvironmentPalette
} from '../scene/environmentLabStore';
import { HigCloseButton } from './HigPrimitives';

type LabTargetChannel = 'fog' | 'wood';

export interface EnvironmentLabPanelProps {
  isOpen: boolean;
  theme: 'dark' | 'light';
  isMobile: boolean;
  isIsometricView: boolean;
  uiPillBorder: string;
  initialConfig: EnvironmentLabConfig;
  paletteRef: React.MutableRefObject<LiveEnvironmentPalette>;
  onLiveBackgroundHexChange: (activeFogHex: string) => void;
  onCommitConfig: (next: EnvironmentLabConfig) => void;
  onSelectTheme: (nextTheme: 'dark' | 'light') => void;
  onSelectCameraFraming: (view: 'iso' | 'front') => void;
  onClose: () => void;
}

export const EnvironmentLabPanel = React.memo(function EnvironmentLabPanel({
  isOpen,
  theme,
  isMobile,
  isIsometricView,
  uiPillBorder,
  initialConfig,
  paletteRef,
  onLiveBackgroundHexChange,
  onCommitConfig,
  onSelectTheme,
  onSelectCameraFraming,
  onClose
}: EnvironmentLabPanelProps) {
  const [channel, setChannel] = useState<LabTargetChannel>('fog');
  const [isMinimized, setIsMinimized] = useState(false);
  const [draftConfig, setDraftConfig] = useState<EnvironmentLabConfig>(initialConfig);
  const [editingHexText, setEditingHexText] = useState<string | null>(null);
  const [copiedFeedback, setCopiedFeedback] = useState(false);

  const activeModeObj = theme === 'light' ? draftConfig.light : draftConfig.dark;
  const activeHex = channel === 'fog' ? activeModeObj.fogHex : activeModeObj.woodHex;

  const hsl = useMemo(() => hexToHslTriplet(activeHex), [activeHex]);

  const applyLiveMutation = useCallback(
    (updater: (prev: EnvironmentLabConfig) => EnvironmentLabConfig, commitToParent: boolean) => {
      setDraftConfig((prev) => {
        const next = updater(prev);
        syncLiveEnvironmentPalette(paletteRef.current, next);
        const liveFog = theme === 'light' ? next.light.fogHex : next.dark.fogHex;
        onLiveBackgroundHexChange(liveFog);
        if (commitToParent) {
          saveEnvironmentLabConfig(next);
          onCommitConfig(next);
        }
        return next;
      });
    },
    [paletteRef, theme, onLiveBackgroundHexChange, onCommitConfig]
  );

  const updateChannelHex = useCallback(
    (nextHexRaw: string, commitToParent: boolean) => {
      const fallback =
        theme === 'light'
          ? channel === 'fog'
            ? DEFAULT_ENV_LAB_CONFIG.light.fogHex
            : DEFAULT_ENV_LAB_CONFIG.light.woodHex
          : channel === 'fog'
          ? DEFAULT_ENV_LAB_CONFIG.dark.fogHex
          : DEFAULT_ENV_LAB_CONFIG.dark.woodHex;
      const cleanHex = normalizeHexColor(nextHexRaw, fallback);
      setEditingHexText(null);
      applyLiveMutation(
        (prev) => ({
          ...prev,
          [theme]: {
            ...prev[theme],
            [channel === 'fog' ? 'fogHex' : 'woodHex']: cleanHex
          }
        }),
        commitToParent
      );
    },
    [theme, channel, applyLiveMutation]
  );

  const updateFogHaze = useCallback(
    (nextHaze: number, commitToParent: boolean) => {
      applyLiveMutation(
        (prev) => ({
          ...prev,
          [theme]: {
            ...prev[theme],
            fogHaze: Math.min(1, Math.max(0, nextHaze))
          }
        }),
        commitToParent
      );
    },
    [theme, applyLiveMutation]
  );

  const flushCommitCurrent = useCallback(() => {
    setDraftConfig((curr) => {
      saveEnvironmentLabConfig(curr);
      onCommitConfig(curr);
      return curr;
    });
  }, [onCommitConfig]);

  const handleResetActiveMode = useCallback(() => {
    const def = DEFAULT_ENV_LAB_CONFIG[theme];
    applyLiveMutation(
      (prev) => ({
        ...prev,
        [theme]: { ...def }
      }),
      true
    );
  }, [theme, applyLiveMutation]);

  const handleCopyPalette = useCallback(async () => {
    const modeLabel = theme === 'light' ? 'Light' : 'Dark';
    const m = draftConfig[theme];
    const summary = `${modeLabel} Environment — Fog: ${m.fogHex.toUpperCase()}, Shelf Wood: ${m.woodHex.toUpperCase()}, Fog Haze: ${Math.round(m.fogHaze * 100)}%`;
    try {
      await navigator.clipboard?.writeText(summary);
    } catch {
      // ignore clipboard permission fallback
    }
    setCopiedFeedback(true);
    window.setTimeout(() => setCopiedFeedback(false), 1800);
  }, [theme, draftConfig]);

  if (!isOpen) return null;

  const presets =
    theme === 'light'
      ? channel === 'fog'
        ? LIGHT_FOG_PRESETS
        : LIGHT_WOOD_PRESETS
      : channel === 'fog'
      ? DARK_FOG_PRESETS
      : DARK_WOOD_PRESETS;

  if (isMinimized) {
    return (
      <div
        className="lg-materialize"
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          bottom: isMobile
            ? 'calc(env(safe-area-inset-bottom, 12px) + var(--vv-bottom-offset, 0px) + 78px)'
            : 28,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 185,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px 6px 12px',
          borderRadius: 999,
          background: 'var(--lg-glass-thick)',
          backdropFilter: 'var(--lg-backdrop-strong)',
          WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
          border: uiPillBorder,
          boxShadow: 'var(--lg-shadow-float)',
          color: 'var(--lg-label)'
        }}
      >
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            background: 'transparent',
            border: 'none',
            color: 'var(--lg-label)',
            fontSize: 12.5,
            fontWeight: 600,
            cursor: 'pointer',
            padding: '4px 2px'
          }}
        >
          <span
            style={{
              width: 14,
              height: 14,
              borderRadius: '50%',
              background: activeModeObj.fogHex,
              border: '1.5px solid rgba(var(--lg-ink), 0.35)'
            }}
          />
          <span
            style={{
              width: 14,
              height: 14,
              borderRadius: '50%',
              background: activeModeObj.woodHex,
              border: '1.5px solid rgba(var(--lg-ink), 0.35)',
              marginLeft: -4
            }}
          />
          <span>Environment Lab</span>
          <span style={{ fontSize: 11, color: 'var(--lg-label-2)' }}>▲</span>
        </button>
        <HigCloseButton onClick={onClose} isLight={theme === 'light'} title="Close Lab" />
      </div>
    );
  }

  const hueGradient =
    'linear-gradient(90deg, #e06c6c 0%, #e0b86c 17%, #88d173 33%, #6cc8d6 50%, #7a88e0 67%, #d47ae0 83%, #e06c6c 100%)';
  const satGradient = `linear-gradient(90deg, ${hslTripletToHex({ h: hsl.h, s: 0, l: hsl.l })} 0%, ${hslTripletToHex({ h: hsl.h, s: 100, l: hsl.l })} 100%)`;
  const lightGradient = `linear-gradient(90deg, #0c0a08 0%, ${hslTripletToHex({ h: hsl.h, s: hsl.s, l: 50 })} 50%, #faf7f2 100%)`;

  return (
    <div
      data-testid="environment-lab-panel"
      className="lg-materialize"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        bottom: isMobile
          ? 'calc(env(safe-area-inset-bottom, 12px) + var(--vv-bottom-offset, 0px) + 76px)'
          : 96,
        left: isMobile ? 12 : 'auto',
        right: isMobile ? 12 : 28,
        width: isMobile ? 'auto' : 384,
        maxWidth: isMobile ? 410 : 384,
        margin: isMobile ? '0 auto' : 0,
        zIndex: 185,
        borderRadius: 24,
        background: 'var(--lg-glass-thick)',
        backdropFilter: 'var(--lg-backdrop-strong)',
        WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
        border: uiPillBorder,
        boxShadow: 'var(--lg-shadow-float)',
        color: 'var(--lg-label)',
        padding: isMobile ? '11px 12px 12px' : '13px 14px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9
      }}
    >
      <style>{`
        .env-lab-swatches {
          scrollbar-width: none;
          -ms-overflow-style: none;
        }
        .env-lab-swatches::-webkit-scrollbar {
          display: none;
          width: 0;
          height: 0;
        }
      `}</style>
      {/* Header Row: Title + Light/Dark + Iso/Front + Minimize + Close */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <span
            style={{
              fontSize: 13.5,
              fontWeight: 700,
              letterSpacing: '-0.015em',
              whiteSpace: 'nowrap'
            }}
          >
            {isMobile ? 'Env Lab' : 'Environment Lab'}
          </span>
          {/* Light / Dark Scene Switcher */}
          <div
            style={{
              display: 'inline-flex',
              padding: 2,
              borderRadius: 999,
              background: 'rgba(var(--lg-ink), 0.08)',
              border: '1px solid rgba(var(--lg-ink), 0.12)'
            }}
          >
            {(['light', 'dark'] as const).map((m) => {
              const active = theme === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setEditingHexText(null);
                    onSelectTheme(m);
                  }}
                  style={{
                    height: 24,
                    padding: '0 9px',
                    borderRadius: 999,
                    border: 'none',
                    background: active ? 'var(--lg-label)' : 'transparent',
                    color: active ? 'var(--lg-label-inv)' : 'var(--lg-label-2)',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {m === 'light' ? 'Light' : 'Dark'}
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {/* Quick Camera Angle Preview Toggle: Iso (shows full fog horizon) vs Front (shows wood close-up) */}
          <button
            type="button"
            onClick={() => onSelectCameraFraming(isIsometricView ? 'front' : 'iso')}
            title="Toggle Isometric vs Close-Up Shelf Framing"
            style={{
              height: 28,
              padding: '0 10px',
              borderRadius: 999,
              border: '1px solid rgba(var(--lg-ink), 0.16)',
              background: 'rgba(var(--lg-ink), 0.07)',
              color: 'var(--lg-label)',
              fontSize: 11,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              cursor: 'pointer'
            }}
          >
            {isIsometricView ? 'Iso View' : 'Front View'}
          </button>

          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            title="Minimize Lab"
            aria-label="Minimize Environment Lab"
            style={{
              width: 28,
              height: 28,
              borderRadius: '50%',
              border: '1px solid rgba(var(--lg-ink), 0.15)',
              background: 'rgba(var(--lg-ink), 0.07)',
              color: 'var(--lg-label-2)',
              fontSize: 11,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              padding: 0
            }}
          >
            ▼
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Close Environment Lab"
            aria-label="Close Environment Lab"
            style={{
              width: 28,
              height: 28,
              borderRadius: '50%',
              border: '1px solid rgba(var(--lg-ink), 0.15)',
              background: 'rgba(var(--lg-ink), 0.07)',
              color: 'var(--lg-label)',
              fontSize: 14,
              lineHeight: 1,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              padding: 0
            }}
          >
            ✕
          </button>
        </div>
      </div>

      {/* Dual Target Selector Pills: [ Fog ] vs [ Shelf Wood ] */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
        {(
          [
            { id: 'fog', title: 'Fog', hex: activeModeObj.fogHex },
            { id: 'wood', title: 'Shelf Wood', hex: activeModeObj.woodHex }
          ] as const
        ).map((tab) => {
          const isSelected = channel === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setEditingHexText(null);
                setChannel(tab.id);
              }}
              style={{
                minHeight: 38,
                padding: '0 9px',
                borderRadius: 12,
                border: isSelected
                  ? '1.5px solid rgba(var(--lg-ink), 0.52)'
                  : '1px solid rgba(var(--lg-ink), 0.12)',
                background: isSelected
                  ? 'rgba(var(--lg-ink), 0.13)'
                  : 'rgba(var(--lg-ink), 0.04)',
                color: 'var(--lg-label)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 5,
                cursor: 'pointer'
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  whiteSpace: 'nowrap'
                }}
              >
                <span
                  style={{
                    width: 15,
                    height: 15,
                    borderRadius: '50%',
                    background: tab.hex,
                    border: '1.5px solid rgba(var(--lg-ink), 0.32)',
                    boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.18)',
                    flexShrink: 0
                  }}
                />
                <span style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {tab.title}
                </span>
              </span>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  color: 'var(--lg-label-2)',
                  whiteSpace: 'nowrap'
                }}
              >
                {tab.hex.toUpperCase()}
              </span>
            </button>
          );
        })}
      </div>

      {/* Curated 1-Tap Architectural Swatches */}
      <div
        className="env-lab-swatches"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          overflowX: 'auto',
          paddingBottom: 1,
          touchAction: 'pan-x'
        }}
      >
        {presets.map((sw) => {
          const isCurrent = activeHex.toLowerCase() === sw.hex.toLowerCase();
          return (
            <button
              key={sw.hex}
              type="button"
              onClick={() => updateChannelHex(sw.hex, true)}
              title={`${sw.label} (${sw.hex.toUpperCase()})`}
              style={{
                flexShrink: 0,
                height: 28,
                padding: '0 9px 0 6px',
                borderRadius: 999,
                border: isCurrent
                  ? '1.5px solid rgba(var(--lg-ink), 0.65)'
                  : '1px solid rgba(var(--lg-ink), 0.14)',
                background: isCurrent
                  ? 'rgba(var(--lg-ink), 0.14)'
                  : 'rgba(var(--lg-ink), 0.045)',
                color: 'var(--lg-label)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11,
                fontWeight: isCurrent ? 700 : 500,
                cursor: 'pointer'
              }}
            >
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  background: sw.hex,
                  border: '1px solid rgba(var(--lg-ink), 0.28)'
                }}
              />
              <span>{sw.label}</span>
            </button>
          );
        })}
      </div>

      {/* Live 120fps Inline H / S / L Sliders (Zero OS modal blocking the 3D shelf!) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <LabGradientSlider
          label="Hue"
          valueDisplay={`${hsl.h}°`}
          min={0}
          max={360}
          step={1}
          value={hsl.h}
          trackBackground={hueGradient}
          onLiveChange={(nextH) =>
            updateChannelHex(hslTripletToHex({ h: nextH, s: hsl.s, l: hsl.l }), false)
          }
          onCommit={flushCommitCurrent}
        />
        <LabGradientSlider
          label="Warmth"
          valueDisplay={`${hsl.s}%`}
          min={0}
          max={100}
          step={1}
          value={hsl.s}
          trackBackground={satGradient}
          onLiveChange={(nextS) =>
            updateChannelHex(hslTripletToHex({ h: hsl.h, s: nextS, l: hsl.l }), false)
          }
          onCommit={flushCommitCurrent}
        />
        <LabGradientSlider
          label="Lightness"
          valueDisplay={`${hsl.l}%`}
          min={2}
          max={98}
          step={1}
          value={hsl.l}
          trackBackground={lightGradient}
          onLiveChange={(nextL) =>
            updateChannelHex(hslTripletToHex({ h: hsl.h, s: hsl.s, l: nextL }), false)
          }
          onCommit={flushCommitCurrent}
        />
        {channel === 'fog' && (
          <LabGradientSlider
            label="Fog Haze"
            valueDisplay={`${Math.round(activeModeObj.fogHaze * 100)}%`}
            min={0}
            max={100}
            step={1}
            value={Math.round(activeModeObj.fogHaze * 100)}
            trackBackground={`linear-gradient(90deg, rgba(var(--lg-ink), 0.12) 0%, ${activeModeObj.fogHex} 100%)`}
            onLiveChange={(val) => updateFogHaze(val / 100, false)}
            onCommit={flushCommitCurrent}
          />
        )}
      </div>

      {/* Footer Row: Native Color Picker + Editable #HEX + Copy + Reset */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 7,
          paddingTop: 2
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <label
            title="Open system color picker"
            style={{
              position: 'relative',
              width: 32,
              height: 32,
              borderRadius: 10,
              background: activeHex,
              border: '1.5px solid rgba(var(--lg-ink), 0.35)',
              cursor: 'pointer',
              overflow: 'hidden',
              flexShrink: 0
            }}
          >
            <input
              type="color"
              aria-label={channel === 'fog' ? 'Pick fog color' : 'Pick shelf wood color'}
              value={activeHex}
              onChange={(e) => updateChannelHex(e.target.value, true)}
              style={{
                position: 'absolute',
                inset: -6,
                width: 44,
                height: 44,
                opacity: 0,
                cursor: 'pointer'
              }}
            />
          </label>

          <input
            type="text"
            aria-label="Hex color code"
            value={editingHexText ?? activeHex.toUpperCase()}
            maxLength={7}
            onChange={(e) => {
              const raw = e.target.value;
              setEditingHexText(raw);
              if (/^#?[0-9a-fA-F]{6}$/.test(raw.trim())) {
                updateChannelHex(raw, true);
              }
            }}
            onBlur={() => {
              if (editingHexText !== null) {
                updateChannelHex(editingHexText, true);
              }
            }}
            style={{
              width: 106,
              height: 32,
              padding: '0 9px',
              borderRadius: 10,
              border: '1px solid rgba(var(--lg-ink), 0.16)',
              background: 'rgba(var(--lg-ink), 0.06)',
              color: 'var(--lg-label)',
              fontSize: 12.5,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              outline: 'none'
            }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={() => void handleCopyPalette()}
            style={{
              height: 32,
              padding: '0 10px',
              borderRadius: 10,
              border: '1px solid rgba(var(--lg-ink), 0.16)',
              background: copiedFeedback
                ? 'rgba(132, 169, 140, 0.28)'
                : 'rgba(var(--lg-ink), 0.06)',
              color: copiedFeedback ? 'var(--lg-accent-label)' : 'var(--lg-label)',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            {copiedFeedback ? '✓ Copied' : 'Copy Hex'}
          </button>

          <button
            type="button"
            onClick={handleResetActiveMode}
            style={{
              height: 32,
              padding: '0 10px',
              borderRadius: 10,
              border: '1px solid rgba(var(--lg-ink), 0.14)',
              background: 'rgba(var(--lg-ink), 0.05)',
              color: 'var(--lg-label-2)',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            Reset
          </button>
        </div>
      </div>
    </div>
  );
});

function LabGradientSlider({
  label,
  valueDisplay,
  min,
  max,
  step,
  value,
  trackBackground,
  onLiveChange,
  onCommit
}: {
  label: string;
  valueDisplay: string;
  min: number;
  max: number;
  step: number;
  value: number;
  trackBackground: string;
  onLiveChange: (val: number) => void;
  onCommit: () => void;
}) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '64px 1fr 38px',
        alignItems: 'center',
        gap: 8
      }}
    >
      <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--lg-label-2)' }}>
        {label}
      </span>
      <input
        type="range"
        className="browse-slider"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onLiveChange(Number(e.target.value))}
        onPointerUp={onCommit}
        onTouchEnd={onCommit}
        onBlur={onCommit}
        style={{
          width: '100%',
          height: 8,
          borderRadius: 999,
          background: trackBackground,
          border: '1px solid rgba(var(--lg-ink), 0.16)',
          touchAction: 'pan-x'
        }}
      />
      <span
        style={{
          fontSize: 11,
          fontWeight: 600,
          color: 'var(--lg-label-2)',
          textAlign: 'right',
          fontVariantNumeric: 'tabular-nums'
        }}
      >
        {valueDisplay}
      </span>
    </div>
  );
}
