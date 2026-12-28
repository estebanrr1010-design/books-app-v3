import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildIsbnCoverCandidates,
  formatStarRatingValue,
  getInstantCoverSrc,
  isKnownInvalidCoverUrl,
  markCoverUrlInvalid
} from '../books/bookUtils';

/**
 * Authentic Apple iOS / macOS Toggle Switch (44px min touch target height).
 * Animates 100% on the GPU compositor thread via `translate3d` (zero `left`/`width`
 * layout recalculation and zero dynamic `backdrop-filter` layer churn).
 */
export function HigSwitch({
  checked,
  onChange,
  disabled = false,
  isLight = false,
  ariaLabel
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  isLight?: boolean;
  ariaLabel?: string;
}) {
  const trackOff = isLight ? 'rgba(120, 108, 94, 0.24)' : 'rgba(255, 248, 240, 0.18)';
  const trackOn = isLight ? '#34a853' : '#32b357';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onChange}
      className="hig-switch-btn"
      style={{
        minWidth: 50,
        minHeight: 44,
        padding: '7px 0 7px 4px',
        background: 'transparent',
        border: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        flexShrink: 0,
        touchAction: 'manipulation'
      }}
    >
      <span
        style={{
          position: 'relative',
          width: 46,
          height: 28,
          borderRadius: 999,
          background: checked ? trackOn : trackOff,
          transition: 'background-color 0.2s cubic-bezier(0.32, 0.72, 0, 1)',
          display: 'inline-block',
          boxShadow: 'inset 0 0 0 1px rgba(0, 0, 0, 0.06)'
        }}
      >
        <span
          className="hig-switch-knob"
          style={{
            position: 'absolute',
            top: 2,
            left: 2,
            width: 24,
            height: 24,
            borderRadius: 999,
            background: '#ffffff',
            boxShadow: '0 2px 6px rgba(0, 0, 0, 0.24), 0 0.5px 1px rgba(0, 0, 0, 0.16)',
            transform: checked ? 'translate3d(18px, 0, 0)' : 'translate3d(0, 0, 0)',
            transformOrigin: checked ? '100% 50%' : '0% 50%'
          }}
        />
      </span>
    </button>
  );
}

/**
 * Standard Apple HIG Sheet / Modal Circular Dismiss Button with guaranteed 44x44pt hit area
 */
export function HigCloseButton({
  onClick,
  isLight = false,
  title = 'Close'
}: {
  onClick: () => void;
  isLight?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="hig-press"
      style={{
        width: 44,
        height: 44,
        margin: -6,
        padding: 0,
        background: 'transparent',
        border: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        flexShrink: 0
      }}
    >
      <span
        style={{
          width: 30,
          height: 30,
          borderRadius: '50%',
          background: isLight ? 'rgba(96, 80, 62, 0.11)' : 'rgba(255, 248, 240, 0.11)',
          color: isLight ? '#57493b' : '#c8bfb4',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </span>
    </button>
  );
}

/**
 * Apple Squircle Brand App Icon Badge styled with the iOS 26 3D beveled Liquid Glass
 * porcelain tile & extruded satin-matte books material.
 */
export function AppLogoBadge({
  size = 24,
  isLight = false
}: {
  size?: number;
  isLight?: boolean;
}) {
  const radius = Math.round(size * 0.235 * 10) / 10;
  const booksW = size * 0.56;
  const booksH = (booksW * 300) / 350;
  const rimPx = Math.max(0.75, size * 0.028);
  return (
    <span
      aria-hidden="true"
      style={{
        position: 'relative',
        width: size,
        height: size,
        borderRadius: radius,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        background: 'linear-gradient(180deg, #fbfbf9 0%, #f0efe9 100%)',
        boxShadow: isLight
          ? 'inset 0 1.2px 0.8px #ffffff, inset 0 -1px 1px rgba(255, 255, 255, 0.88), 0 1.5px 4px rgba(40, 30, 20, 0.16), 0 0 0 0.75px rgba(96, 80, 62, 0.16)'
          : 'inset 0 1.2px 0.8px #ffffff, inset 0 -1px 1px rgba(255, 255, 255, 0.85), 0 2px 6px rgba(0, 0, 0, 0.44), 0 0 0 0.75px rgba(255, 248, 240, 0.22)',
        transition: 'box-shadow 0.42s cubic-bezier(0.32, 0.72, 0, 1)'
      }}
    >
      <span
        style={{
          position: 'relative',
          width: booksW,
          height: booksH,
          display: 'block'
        }}
      >
        <span
          style={{
            position: 'absolute',
            left: '2.8571%',
            top: '3.3333%',
            width: '42.2857%',
            height: '66.6667%',
            zIndex: 1,
            borderRadius: '20.2703% / 15%',
            background: 'linear-gradient(168deg, #dfd0ba 0%, #d1c0a9 52%, #c5b39b 100%)',
            boxShadow: `inset 0 ${rimPx}px ${rimPx * 0.6}px rgba(255, 252, 238, 0.95), inset 0 -${rimPx}px ${rimPx * 0.6}px rgba(255, 250, 234, 0.9), inset ${rimPx}px 0 ${rimPx * 0.7}px rgba(112, 96, 78, 0.52), inset -${rimPx}px 0 ${rimPx * 0.7}px rgba(104, 88, 70, 0.55), 0 ${rimPx * 1.8}px ${rimPx * 3.2}px rgba(80, 66, 50, 0.22)`
          }}
        />
        <span
          style={{
            position: 'absolute',
            left: '28.5714%',
            top: '18%',
            width: '42.8571%',
            height: '66.6667%',
            zIndex: 2,
            borderRadius: '20% / 15%',
            transformOrigin: '50% 50%',
            transform: 'rotate(-30deg)',
            background: 'linear-gradient(168deg, #746555 0%, #695b4d 50%, #5e5144 100%)',
            boxShadow: `inset 0 ${rimPx * 0.7}px ${rimPx * 0.5}px rgba(238, 226, 210, 0.55), inset 0 -${rimPx * 0.7}px ${rimPx * 0.5}px rgba(218, 204, 186, 0.38), inset ${rimPx * 0.8}px 0 ${rimPx * 0.6}px rgba(40, 32, 25, 0.58), inset -${rimPx * 0.8}px 0 ${rimPx * 0.6}px rgba(38, 30, 24, 0.58), -${rimPx * 1.2}px ${rimPx * 1.6}px ${rimPx * 2.8}px rgba(52, 42, 32, 0.26)`
          }}
        />
        <span
          style={{
            position: 'absolute',
            left: '54.8571%',
            top: '32%',
            width: '42.2857%',
            height: '66.6667%',
            zIndex: 3,
            borderRadius: '20.2703% / 15%',
            background: 'linear-gradient(168deg, #dfd0ba 0%, #d1c0a9 52%, #c5b39b 100%)',
            boxShadow: `inset 0 ${rimPx}px ${rimPx * 0.6}px rgba(255, 252, 238, 0.95), inset 0 -${rimPx}px ${rimPx * 0.6}px rgba(255, 250, 234, 0.92), inset ${rimPx}px 0 ${rimPx * 0.7}px rgba(112, 96, 78, 0.52), inset -${rimPx}px 0 ${rimPx * 0.7}px rgba(104, 88, 70, 0.58), -${rimPx * 1.2}px ${rimPx * 1.6}px ${rimPx * 3.0}px rgba(60, 48, 36, 0.24)`
          }}
        />
      </span>
    </span>
  );
}

/* ============================================================================
   SF-Symbols-Calibrated Monochrome Vector Icons (1.85px balanced stroke)
   ============================================================================ */

export function IconShelf3D({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.8" />
      <line x1="3.5" y1="12" x2="20.5" y2="12" />
      <line x1="7.5" y1="6.5" x2="7.5" y2="12" />
      <line x1="11" y1="7.2" x2="11" y2="12" />
      <line x1="14.5" y1="7.2" x2="16" y2="12" />
      <line x1="8.5" y1="15" x2="8.5" y2="20.5" />
      <line x1="12.5" y1="14.5" x2="12.5" y2="20.5" />
    </svg>
  );
}

export function IconBookOpen({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 5.5A2.5 2.5 0 0 1 5 3h4.2a3 3 0 0 1 2.8 2 3 3 0 0 1 2.8-2H19a2.5 2.5 0 0 1 2.5 2.5v12A1.5 1.5 0 0 1 20 19h-5a3 3 0 0 0-3 2 3 3 0 0 0-3-2H4a1.5 1.5 0 0 1-1.5-1.5v-12Z" />
      <line x1="12" y1="5.2" x2="12" y2="20.5" />
    </svg>
  );
}

export function IconShelvesStack({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.5" y="4" width="6.5" height="10" rx="1.8" />
      <rect x="14" y="10" width="6.5" height="10" rx="1.8" />
      <path d="M10.2 6.8 13.4 5a1.6 1.6 0 0 1 2.2.6l2.6 4.4" />
      <path d="M13.8 17.2 10.6 19a1.6 1.6 0 0 1-2.2-.6L6.6 15" />
    </svg>
  );
}

export function IconSearch({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.05"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <line x1="20" y1="20" x2="16.2" y2="16.2" />
    </svg>
  );
}

export function IconPlus({ size = 17 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function IconCamera({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14.5 4h-5L7.5 6.5H4.5A2.5 2.5 0 0 0 2 9v9a2.5 2.5 0 0 0 2.5 2.5h15A2.5 2.5 0 0 0 22 18V9a2.5 2.5 0 0 0-2.5-2.5h-3L14.5 4Z" />
      <circle cx="12" cy="13.2" r="3.6" />
    </svg>
  );
}

export function IconBarcode({ size = 17 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 7V5a2 2 0 0 1 2-2h2" />
      <path d="M17 3h2a2 2 0 0 1 2 2v2" />
      <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
      <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
      <line x1="7" y1="8" x2="7" y2="16" />
      <line x1="10.5" y1="8" x2="10.5" y2="16" />
      <line x1="13.8" y1="8" x2="13.8" y2="16" />
      <line x1="17" y1="8" x2="17" y2="16" />
    </svg>
  );
}

export function IconPencil({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

export function IconQuoteCompose({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function IconTrash({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 16 4v2" />
      <path d="M19 6v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <line x1="10" y1="11" x2="10" y2="16.5" />
      <line x1="14" y1="11" x2="14" y2="16.5" />
    </svg>
  );
}

export function IconChartBar({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="6" y1="20" x2="6" y2="13" />
      <line x1="12" y1="20" x2="12" y2="5" />
      <line x1="18" y1="20" x2="18" y2="9" />
    </svg>
  );
}

export function IconMovePosition({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="5 9 2 12 5 15" />
      <polyline points="9 5 12 2 15 5" />
      <polyline points="15 19 12 22 9 19" />
      <polyline points="19 9 22 12 19 15" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <line x1="12" y1="2" x2="12" y2="22" />
    </svg>
  );
}

export function IconBell({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

export function IconSyncUpdate({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 16h5v5" />
    </svg>
  );
}

export function IconShareExport({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  );
}

export function IconImportRestore({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" />
      <polyline points="8 10 12 14 16 10" />
      <line x1="12" y1="2" x2="12" y2="14" />
    </svg>
  );
}

export function IconSparkles({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z" />
    </svg>
  );
}

export function IconSpeaker({ size = 14, high = true }: { size?: number; high?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      {high && (
        <>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </>
      )}
    </svg>
  );
}

/**
 * Transparent app logo (no white tile) built from pure GPU-composited HTML layers
 * matching the exact 350x300 icon geometry (zero SVG child repaint overhead).
 * `animated` plays the splash sequence: books rise, the middle one tips into
 * its leaning icon pose and the neighbours react. Static = resting or upright pose.
 */
export function SplashBooksLogo({
  width = 140,
  animated = true,
  upright = false
}: {
  width?: number;
  animated?: boolean;
  upright?: boolean;
}) {
  const height = Math.round((width * 300) / 350 * 100) / 100;
  return (
    <div
      role="img"
      aria-label="Shelf"
      className={animated ? 'splash-books' : 'splash-books-static'}
      style={{
        position: 'relative',
        width,
        height,
        flexShrink: 0,
        transform: 'translateZ(0)'
      }}
    >
      <div
        className="splash-rise splash-rise-1"
        style={{
          position: 'absolute',
          left: '2.8571%',
          top: '3.3333%',
          width: '42.2857%',
          height: '66.6667%',
          zIndex: 1
        }}
      >
        <div
          className="splash-book splash-book-left"
          style={{
            width: '100%',
            height: '100%',
            borderRadius: '20.2703% / 15%'
          }}
        />
      </div>
      <div
        className="splash-rise splash-rise-2"
        style={{
          position: 'absolute',
          left: '28.5714%',
          top: '18%',
          width: '42.8571%',
          height: '66.6667%',
          zIndex: 2
        }}
      >
        <div
          className="splash-book splash-book-mid"
          style={{
            width: '100%',
            height: '100%',
            borderRadius: '20% / 15%',
            ...(animated
              ? undefined
              : {
                  transformOrigin: '50% 50%',
                  transform: upright ? 'none' : 'translate3d(0, 0, 0) rotate(-30deg)'
                })
          }}
        />
      </div>
      <div
        className="splash-rise splash-rise-3"
        style={{
          position: 'absolute',
          left: '54.8571%',
          top: '32%',
          width: '42.2857%',
          height: '66.6667%',
          zIndex: 3
        }}
      >
        <div
          className="splash-book splash-book-right"
          style={{
            width: '100%',
            height: '100%',
            borderRadius: '20.2703% / 15%'
          }}
        />
      </div>
    </div>
  );
}

/* ============================================================================
   Additional Cohesive 1.9px SF-Symbols Vector Icons (Zero Emoji / Raw Text Slop)
   ============================================================================ */

export function IconXMark({ size = 16, strokeWidth = 2.25 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

export function IconInfo({ size = 21 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.05"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <line x1="12" y1="11.2" x2="12" y2="16.4" />
      <circle cx="12" cy="7.6" r="0.6" fill="currentColor" />
    </svg>
  );
}

export function IconChevronLeft({ size = 17 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

export function IconChevronRight({ size = 17 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export function IconChevronDown({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

export function IconCheck({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function IconFlame({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="none"
      aria-hidden="true"
    >
      <path d="M12.6 2.2c.4 2.7-.8 4.6-2.2 6.2-1.5 1.7-2.8 3.3-2.8 5.8 0 2.9 2.2 5.3 5 5.6-1.2-.8-1.9-2.1-1.7-3.6.2-1.6 1.5-2.6 2.4-3.9.4 1.3 1.4 2.2 1.6 3.6.2 1.5-.4 3-1.6 3.9 3.1-.4 5.5-3 5.5-6.3 0-4.2-3.1-7.8-6.2-11.3Z" />
    </svg>
  );
}

export function IconBookClosed({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.95"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
    </svg>
  );
}

/* ============================================================================
   KineticCounter: Zero-JS-Timer GPU Slot-Roll Tabular Number Readout
   Preserves exact innerText ("8", "1/8", "1,240") while rolling digits via ::before
   ============================================================================ */

export function KineticCounter({
  value,
  style
}: {
  value: number | string;
  style?: React.CSSProperties;
}) {
  const str = String(value);
  return (
    <span className="kinetic-counter" style={style}>
      {Array.from(str).map((ch, idx) => {
        const code = ch.charCodeAt(0);
        if (code >= 48 && code <= 57) {
          const digit = code - 48;
          return (
            <span
              key={`pos-${str.length - idx}`}
              className="kinetic-digit"
              style={{ '--d': digit } as React.CSSProperties}
            >
              <span className="kinetic-digit-sizer">{ch}</span>
            </span>
          );
        }
        return <span key={`sep-${idx}`}>{ch}</span>;
      })}
    </span>
  );
}

/* ============================================================================
   HigPullDownSelect: Tactile Apple iOS Pull-Down Menu Pill (Replaces raw <select>)
   ============================================================================ */

export interface HigSelectOption<T extends string> {
  value: T;
  label: string;
}

export function HigPullDownSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  isLight = false,
  align = 'right'
}: {
  value: T;
  options: Array<HigSelectOption<T>>;
  onChange: (next: T) => void;
  ariaLabel: string;
  isLight?: boolean;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const currentOpt = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={rootRef} style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="hig-press lg-fresnel"
        style={{
          height: 44,
          padding: '0 13px',
          borderRadius: 999,
          background: 'var(--lg-gloss-pill)',
          backdropFilter: 'var(--lg-backdrop)',
          WebkitBackdropFilter: 'var(--lg-backdrop)',
          border: 'var(--lg-border)',
          boxShadow: 'var(--lg-shadow)',
          color: 'var(--lg-label)',
          fontSize: 13,
          fontWeight: 600,
          letterSpacing: '-0.01em',
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 7,
          whiteSpace: 'nowrap'
        }}
      >
        <span>{currentOpt?.label ?? value}</span>
        <span
          style={{
            display: 'inline-flex',
            color: 'var(--lg-label-2)',
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)'
          }}
        >
          <IconChevronDown size={13} />
        </span>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="hig-popover-enter lg-fresnel"
          style={{
            position: 'absolute',
            top: 'calc(100% + 7px)',
            ...(align === 'right' ? { right: 0 } : { left: 0 }),
            transformOrigin: align === 'right' ? '100% 0%' : '0% 0%',
            minWidth: 176,
            padding: 6,
            borderRadius: 18,
            background: 'var(--lg-sheet-surface)',
            backdropFilter: 'var(--lg-backdrop-strong)',
            WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
            border: 'var(--lg-border)',
            boxShadow: 'var(--lg-shadow-float)',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            zIndex: 130
          }}
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                style={{
                  minHeight: 38,
                  padding: '0 11px',
                  borderRadius: 12,
                  border: 'none',
                  background: selected
                    ? isLight
                      ? 'rgba(53, 122, 75, 0.12)'
                      : 'rgba(132, 169, 140, 0.2)'
                    : 'transparent',
                  color: selected ? 'var(--lg-accent-label)' : 'var(--lg-label)',
                  fontSize: 13,
                  fontWeight: selected ? 600 : 500,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  textAlign: 'left'
                }}
              >
                <span>{opt.label}</span>
                {selected && <IconCheck size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   Half-Star Rating Primitives (0..5 in 0.5 increments; 1 click = full, 2nd click = half)
   Pure vector left-half polygon — zero <clipPath> ID collisions in 3D decks!
   ============================================================================ */

const HIG_STAR_FULL_PATH =
  'M12 2.4 L14.5 8.56 L21.13 9.03 L16.04 13.31 L17.64 19.77 L12 16.25 L6.36 19.77 L7.96 13.31 L2.87 9.03 L9.5 8.56 Z';
const HIG_STAR_HALF_LEFT_PATH =
  'M12 2.4 L9.5 8.56 L2.87 9.03 L7.96 13.31 L6.36 19.77 L12 16.25 Z';

function cycleHalfStarRating(currentRating: number, clickedStar: number): number {
  const norm = Math.round((Number(currentRating) || 0) * 2) / 2;
  if (norm === clickedStar) {
    return clickedStar - 0.5;
  }
  if (norm === clickedStar - 0.5) {
    return 0;
  }
  return clickedStar;
}

export function HigStarSvg({
  fillState,
  size = 14,
  filledColor = '#dfa95b',
  emptyColor = 'rgba(128, 114, 98, 0.24)'
}: {
  fillState: 'full' | 'half' | 'empty';
  size?: number;
  filledColor?: string;
  emptyColor?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <path
        d={HIG_STAR_FULL_PATH}
        fill={fillState === 'full' ? filledColor : emptyColor}
        stroke={fillState === 'full' ? filledColor : emptyColor}
        strokeWidth="1.15"
        strokeLinejoin="round"
      />
      {fillState === 'half' && (
        <path
          d={HIG_STAR_HALF_LEFT_PATH}
          fill={filledColor}
          stroke={filledColor}
          strokeWidth="1.15"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

export function HigStarRatingDisplay({
  rating,
  size = 12,
  gap = 1.5,
  filledColor = '#dfa95b',
  emptyColor = 'rgba(128, 114, 98, 0.22)'
}: {
  rating: number;
  size?: number;
  gap?: number;
  filledColor?: string;
  emptyColor?: string;
}) {
  const norm = Math.max(0, Math.min(5, Math.round((Number(rating) || 0) * 2) / 2));
  return (
    <span
      aria-label={norm > 0 ? `Rated ${formatStarRatingValue(norm)} out of 5 stars` : 'Unrated'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap,
        lineHeight: 1,
        verticalAlign: 'middle'
      }}
    >
      {[1, 2, 3, 4, 5].map((s) => {
        const fillState: 'full' | 'half' | 'empty' =
          norm >= s ? 'full' : norm >= s - 0.5 ? 'half' : 'empty';
        return (
          <HigStarSvg
            key={s}
            fillState={fillState}
            size={size}
            filledColor={filledColor}
            emptyColor={emptyColor}
          />
        );
      })}
    </span>
  );
}

export function HigStarRatingInput({
  value,
  onChange,
  size = 19,
  buttonWidth = 32,
  buttonHeight = 34,
  filledColor = '#dfa95b',
  emptyColor = 'rgba(128, 114, 98, 0.24)'
}: {
  value: number;
  onChange: (nextRating: number) => void;
  size?: number;
  buttonWidth?: number;
  buttonHeight?: number;
  filledColor?: string;
  emptyColor?: string;
}) {
  const norm = Math.max(0, Math.min(5, Math.round((Number(value) || 0) * 2) / 2));
  return (
    <div
      role="group"
      aria-label={`Star rating (${formatStarRatingValue(norm)})`}
      style={{ display: 'inline-flex', alignItems: 'center', margin: '0 -3px' }}
    >
      {[1, 2, 3, 4, 5].map((s) => {
        const fillState: 'full' | 'half' | 'empty' =
          norm >= s ? 'full' : norm >= s - 0.5 ? 'half' : 'empty';
        return (
          <button
            key={s}
            type="button"
            data-star-btn={s}
            data-star-state={fillState}
            aria-label={`Star ${s} (click once for ${s}, twice for ${s - 0.5})`}
            onClick={() => onChange(cycleHalfStarRating(norm, s))}
            className="hig-press"
            style={{
              width: buttonWidth,
              height: buttonHeight,
              padding: 0,
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              touchAction: 'manipulation'
            }}
          >
            <HigStarSvg
              fillState={fillState}
              size={size}
              filledColor={filledColor}
              emptyColor={emptyColor}
            />
          </button>
        );
      })}
    </div>
  );
}

/* ============================================================================
   HigSwipeSheet: 1:1 Gesture-Driven iOS 26 Floating Bottom Sheet (Mobile) &
   Elevated Optical Sheet (Desktop) — Zero React Re-Renders During Drag!
   ============================================================================ */

export function HigSwipeSheet({
  isMobile,
  zIndex = 225,
  maxWidth = 372,
  maxHeightDesktop = '86vh',
  uiPillBorder = 'var(--lg-border)',
  scrimBg = 'var(--lg-scrim)',
  ariaLabel,
  onClose,
  onFocusCapture,
  children
}: {
  isMobile: boolean;
  zIndex?: number;
  maxWidth?: number;
  maxHeightDesktop?: string;
  uiPillBorder?: string;
  scrimBg?: string;
  ariaLabel?: string;
  onClose: () => void;
  onFocusCapture?: React.FocusEventHandler<HTMLDivElement>;
  children: React.ReactNode;
}) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [kbViewport, setKbViewport] = useState<{
    open: boolean;
    top: number;
    height: number;
  }>({ open: false, top: 0, height: 0 });
  const dragStateRef = useRef<{
    active: boolean;
    startY: number;
    lastY: number;
    lastTs: number;
    velocityY: number;
  }>({
    active: false,
    startY: 0,
    lastY: 0,
    lastTs: 0,
    velocityY: 0
  });
  const dismissTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
      }
    };
  }, []);

  // Keep mobile sheet & focused input strictly above the virtual keyboard on iOS & Android
  useEffect(() => {
    if (!isMobile || typeof window === 'undefined') return;

    const isEditableField = (el: Element | null): el is HTMLElement => {
      if (!el || !sheetRef.current || !sheetRef.current.contains(el)) return false;
      const tag = el.tagName;
      if (tag === 'TEXTAREA') return true;
      if (tag === 'INPUT') {
        const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
        return (
          type !== 'range' &&
          type !== 'file' &&
          type !== 'checkbox' &&
          type !== 'radio' &&
          type !== 'button' &&
          type !== 'submit'
        );
      }
      return (el as HTMLElement).isContentEditable === true;
    };

    const ensureFocusedFieldVisible = () => {
      const activeEl = document.activeElement;
      if (!isEditableField(activeEl) || !sheetRef.current) return;
      const scrollHost =
        (activeEl.closest('.seamless-glass-scroll') as HTMLElement | null) ||
        sheetRef.current.querySelector<HTMLElement>('.seamless-glass-scroll');
      if (!scrollHost) return;

      const hostRect = scrollHost.getBoundingClientRect();
      const fieldRect = activeEl.getBoundingClientRect();
      if (hostRect.height <= 24) return;

      const topMargin = 20;
      const bottomMargin = 22;
      if (
        fieldRect.bottom > hostRect.bottom - bottomMargin ||
        fieldRect.top < hostRect.top + topMargin
      ) {
        const targetDelta =
          fieldRect.top + fieldRect.height / 2 - (hostRect.top + hostRect.height * 0.45);
        scrollHost.scrollTo({
          top: Math.max(0, scrollHost.scrollTop + targetDelta),
          behavior: 'smooth'
        });
      }
    };

    const syncVisualViewport = () => {
      const vv = window.visualViewport;
      const appH =
        Number.parseInt(
          document.documentElement.style.getPropertyValue('--app-height') || '0',
          10
        ) ||
        window.innerHeight ||
        800;
      const focusedInside = isEditableField(document.activeElement);

      if (vv) {
        const vvTop = Math.max(0, Math.round(vv.offsetTop || 0));
        const vvH = Math.max(160, Math.round(vv.height || appH));
        const kbDelta = appH - (vvH + vvTop);
        const isOpen = kbDelta > 85 || (focusedInside && kbDelta > 40);
        setKbViewport((prev) =>
          prev.open === isOpen &&
          Math.abs(prev.top - (isOpen ? vvTop : 0)) <= 1 &&
          Math.abs(prev.height - (isOpen ? vvH : 0)) <= 1
            ? prev
            : { open: isOpen, top: isOpen ? vvTop : 0, height: isOpen ? vvH : 0 }
        );
        if (isOpen && focusedInside) {
          window.requestAnimationFrame(ensureFocusedFieldVisible);
        }
      } else {
        const curH = window.innerHeight || appH;
        const isOpen = focusedInside && appH - curH > 60;
        setKbViewport((prev) =>
          prev.open === isOpen && Math.abs(prev.height - (isOpen ? curH : 0)) <= 1
            ? prev
            : { open: isOpen, top: 0, height: isOpen ? curH : 0 }
        );
        if (isOpen && focusedInside) {
          window.requestAnimationFrame(ensureFocusedFieldVisible);
        }
      }
    };

    let t1 = 0;
    let t2 = 0;
    let t3 = 0;
    const onFocusIn = (e: FocusEvent) => {
      if (!isEditableField(e.target as Element | null)) return;
      syncVisualViewport();
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      t1 = window.setTimeout(() => {
        syncVisualViewport();
        ensureFocusedFieldVisible();
      }, 90);
      t2 = window.setTimeout(() => {
        syncVisualViewport();
        ensureFocusedFieldVisible();
      }, 240);
      t3 = window.setTimeout(() => {
        syncVisualViewport();
        ensureFocusedFieldVisible();
      }, 420);
    };

    const onFocusOut = () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      t1 = window.setTimeout(syncVisualViewport, 80);
    };

    syncVisualViewport();
    window.visualViewport?.addEventListener('resize', syncVisualViewport);
    window.visualViewport?.addEventListener('scroll', syncVisualViewport);
    window.addEventListener('resize', syncVisualViewport);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.visualViewport?.removeEventListener('resize', syncVisualViewport);
      window.visualViewport?.removeEventListener('scroll', syncVisualViewport);
      window.removeEventListener('resize', syncVisualViewport);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, [isMobile]);

  const beginDrag = (clientY: number) => {
    if (!isMobile || dismissTimerRef.current !== null) return;
    const now = performance.now();
    dragStateRef.current = {
      active: true,
      startY: clientY,
      lastY: clientY,
      lastTs: now,
      velocityY: 0
    };
    if (sheetRef.current) {
      sheetRef.current.style.transition = 'none';
    }
    if (backdropRef.current) {
      backdropRef.current.style.transition = 'none';
    }
  };

  const moveDrag = (clientY: number) => {
    const st = dragStateRef.current;
    if (!st.active || !sheetRef.current) return;
    const now = performance.now();
    const dt = Math.max(1, now - st.lastTs);
    const instVel = (clientY - st.lastY) / dt;
    st.velocityY = st.velocityY * 0.4 + instVel * 0.6;
    st.lastY = clientY;
    st.lastTs = now;

    const rawDy = clientY - st.startY;
    // Rubber-band resistance when pulling upward; 1:1 tracking when pulling downward
    const dy = rawDy < 0 ? rawDy * 0.16 : rawDy;
    sheetRef.current.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
    if (backdropRef.current) {
      const fade = Math.max(0.2, 1 - Math.max(0, dy) / 320);
      backdropRef.current.style.opacity = fade.toFixed(3);
    }
  };

  const endDrag = () => {
    const st = dragStateRef.current;
    if (!st.active) return;
    st.active = false;
    const dy = st.lastY - st.startY;
    const vy = st.velocityY;

    if (dy > 88 || (dy > 30 && vy > 0.52)) {
      if (sheetRef.current) {
        sheetRef.current.style.transition =
          'transform 0.21s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.19s ease';
        sheetRef.current.style.transform = 'translate3d(0, 108%, 0)';
        sheetRef.current.style.opacity = '0';
      }
      if (backdropRef.current) {
        backdropRef.current.style.transition = 'opacity 0.2s ease';
        backdropRef.current.style.opacity = '0';
      }
      dismissTimerRef.current = window.setTimeout(() => {
        dismissTimerRef.current = null;
        onClose();
      }, 190);
    } else {
      if (sheetRef.current) {
        sheetRef.current.style.transition = 'transform 0.3s cubic-bezier(0.22, 1, 0.36, 1)';
        sheetRef.current.style.transform = 'translate3d(0, 0, 0)';
      }
      if (backdropRef.current) {
        backdropRef.current.style.transition = 'opacity 0.24s ease';
        backdropRef.current.style.opacity = '1';
      }
    }
  };

  return (
    <div
      ref={backdropRef}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      className="hig-backdrop-enter"
      onClick={onClose}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: isMobile ? (kbViewport.open ? `${kbViewport.top}px` : 'var(--vv-top, 0px)') : 0,
        left: 0,
        right: 0,
        ...(isMobile
          ? {
              height: kbViewport.open
                ? `${kbViewport.height}px`
                : 'var(--vv-height, var(--app-height, 100dvh))'
            }
          : { bottom: 0 }),
        zIndex,
        background: scrimBg,
        backdropFilter: 'var(--lg-backdrop)',
        WebkitBackdropFilter: 'var(--lg-backdrop)',
        display: 'flex',
        alignItems: isMobile ? 'flex-end' : 'center',
        justifyContent: 'center',
        padding: isMobile
          ? kbViewport.open
            ? 'max(6px, calc(env(safe-area-inset-top, 0px) + 4px)) 8px 6px'
            : 'calc(env(safe-area-inset-top, 0px) + 8px) 8px max(8px, calc(env(safe-area-inset-bottom, 0px) + var(--vv-bottom-offset, 0px) + 6px))'
          : '18px',
        boxSizing: 'border-box'
      }}
    >
      <div
        ref={sheetRef}
        className={`${isMobile ? 'hig-bottom-sheet-enter' : 'lg-materialize'} lg-fresnel`}
        onClick={(e) => e.stopPropagation()}
        onFocusCapture={onFocusCapture}
        onTouchStart={(e) => {
          if (!isMobile || kbViewport.open || e.touches.length !== 1 || dragStateRef.current.active) {
            return;
          }
          const target = e.target as HTMLElement | null;
          if (
            target?.closest(
              'button, input, select, textarea, a, label, [role="switch"], .seamless-glass-scroll'
            )
          ) {
            return;
          }
          beginDrag(e.touches[0].clientY);
        }}
        onTouchMove={(e) => {
          if (dragStateRef.current.active && e.touches.length === 1) {
            moveDrag(e.touches[0].clientY);
          }
        }}
        onTouchEnd={() => {
          if (dragStateRef.current.active) endDrag();
        }}
        onTouchCancel={() => {
          if (dragStateRef.current.active) endDrag();
        }}
        style={{
          width: '100%',
          maxWidth: isMobile ? 460 : maxWidth,
          maxHeight: isMobile
            ? kbViewport.open
              ? '100%'
              : 'calc(var(--vv-height, var(--app-height, 100dvh)) - env(safe-area-inset-top, 0px) - 18px)'
            : maxHeightDesktop,
          overflow: 'hidden',
          background: 'var(--lg-sheet-surface)',
          backdropFilter: 'var(--lg-backdrop-strong)',
          WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
          border: uiPillBorder,
          borderRadius: isMobile ? 26 : 24,
          boxShadow: 'var(--lg-shadow-float)',
          color: 'var(--lg-label)',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box'
        }}
      >
        {isMobile && !kbViewport.open && (
          <div
            data-sheet-grabber="1"
            onTouchStart={(e) => {
              if (e.touches.length === 1) beginDrag(e.touches[0].clientY);
            }}
            onTouchMove={(e) => {
              if (e.touches.length === 1) moveDrag(e.touches[0].clientY);
            }}
            onTouchEnd={endDrag}
            onTouchCancel={endDrag}
            onPointerDown={(e) => {
              if (e.pointerType === 'mouse') {
                e.currentTarget.setPointerCapture?.(e.pointerId);
                beginDrag(e.clientY);
              }
            }}
            onPointerMove={(e) => {
              if (e.pointerType === 'mouse') moveDrag(e.clientY);
            }}
            onPointerUp={(e) => {
              if (e.pointerType === 'mouse') endDrag();
            }}
            onPointerCancel={endDrag}
            style={{
              flexShrink: 0,
              width: '100%',
              padding: '6px 0 2px',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              cursor: 'grab',
              touchAction: 'none'
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 36,
                height: 4,
                borderRadius: 999,
                background: 'rgba(var(--lg-ink), 0.22)'
              }}
            />
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

/* ============================================================================
   BookCoverImg: Multi-CDN Self-Healing Cover Image (Zero Broken "?" Possible)
   Cascades automatically through explicit & ISBN cover CDNs, rejects 1x1 pixels,
   and keeps unloaded/failed <img> invisible over a warm cloth book cover card.
   ============================================================================ */

export interface BookCoverImgProps {
  coverUrl?: string;
  coverDataUrl?: string;
  coverCandidates?: string[];
  isbn?: string;
  title?: string;
  author?: string;
  accentColor?: string;
  isLight?: boolean;
  width?: number | string;
  height?: number | string;
  borderRadius?: number | string;
  loading?: 'eager' | 'lazy';
  showTitleFallback?: boolean;
  customFallback?: React.ReactNode;
  style?: React.CSSProperties;
  onResolvedUrl?: (workingUrl: string) => void;
  onAllFailed?: () => void;
}

export function BookCoverImg({
  coverUrl,
  coverDataUrl,
  coverCandidates,
  isbn,
  title,
  author,
  accentColor,
  isLight = false,
  width = '100%',
  height = '100%',
  borderRadius = 5,
  loading,
  showTitleFallback = false,
  customFallback,
  style,
  onResolvedUrl,
  onAllFailed
}: BookCoverImgProps) {
  const candidates = useMemo(() => {
    const instant = getInstantCoverSrc({
      coverDataUrl,
      coverUrl: coverUrl || '',
      isbn
    });
    const list = buildIsbnCoverCandidates(isbn, [
      coverDataUrl,
      instant,
      coverUrl,
      ...(coverCandidates || [])
    ]);
    return list.filter((u) => Boolean(u) && (u.startsWith('data:') || !isKnownInvalidCoverUrl(u)));
  }, [coverDataUrl, coverUrl, coverCandidates, isbn]);

  const candidatesKey = candidates.join('\n');
  const [attempt, setAttempt] = useState<{
    key: string;
    idx: number;
    loadedSrc: string | null;
  }>(() => ({
    key: candidatesKey,
    idx: 0,
    loadedSrc: null
  }));

  const activeIdx = attempt.key === candidatesKey ? attempt.idx : 0;
  const activeSrc = candidates[activeIdx] || '';
  const isDataUrl = activeSrc.startsWith('data:');
  const isLoaded =
    Boolean(activeSrc) &&
    (isDataUrl || (attempt.key === candidatesKey && attempt.loadedSrc === activeSrc));
  const allExhausted = !activeSrc;

  const advanceCandidate = (failedSrc: string) => {
    if (failedSrc && !failedSrc.startsWith('data:')) {
      markCoverUrlInvalid(failedSrc);
    }
    const nextIdx = activeIdx + 1;
    setAttempt({
      key: candidatesKey,
      idx: nextIdx,
      loadedSrc: null
    });
    if (nextIdx >= candidates.length) {
      onAllFailed?.();
    }
  };

  const baseFill = accentColor || (isLight ? '#cfc3b2' : '#2f2721');

  return (
    <div
      style={{
        position: 'relative',
        width,
        height,
        borderRadius,
        overflow: 'hidden',
        background: baseFill,
        flexShrink: 0,
        boxSizing: 'border-box',
        ...style
      }}
    >
      {/* Underneath backdrop / bespoke fallback when no remote cover exists */}
      {allExhausted && customFallback ? (
        customFallback
      ) : (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            background: `linear-gradient(145deg, ${baseFill} 0%, ${
              isLight ? 'rgba(62, 48, 36, 0.22)' : 'rgba(0, 0, 0, 0.36)'
            } 100%)`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: showTitleFallback ? 6 : 2,
            textAlign: 'center',
            boxSizing: 'border-box'
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: '0 auto 0 0',
              width: 3,
              background:
                'linear-gradient(90deg, rgba(0,0,0,0.34) 0%, rgba(255,255,255,0.16) 75%, transparent 100%)'
            }}
          />
          {showTitleFallback && title ? (
            <>
              <span
                style={{
                  fontSize: 9.5,
                  fontWeight: 700,
                  lineHeight: 1.18,
                  color: isLight ? '#2a2119' : '#f3eadc',
                  display: '-webkit-box',
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  wordBreak: 'break-word'
                }}
              >
                {title.split(':')[0]}
              </span>
              {author && author !== 'Unknown Author' && (
                <span
                  style={{
                    fontSize: 8,
                    fontWeight: 500,
                    marginTop: 3,
                    color: isLight ? 'rgba(42, 33, 25, 0.72)' : 'rgba(243, 234, 220, 0.7)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: '100%'
                  }}
                >
                  {author.split(',')[0]}
                </span>
              )}
            </>
          ) : (
            <span
              style={{
                color: isLight ? 'rgba(54, 42, 31, 0.45)' : 'rgba(245, 236, 222, 0.36)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <IconBookClosed size={13} />
            </span>
          )}
        </div>
      )}

      {activeSrc && (
        <img
          key={activeSrc}
          src={activeSrc}
          alt=""
          draggable={false}
          decoding="async"
          loading={loading}
          onLoad={(e) => {
            const nw = e.currentTarget.naturalWidth || 0;
            const nh = e.currentTarget.naturalHeight || 0;
            if (!isDataUrl && (nw <= 8 || nh <= 8)) {
              advanceCandidate(activeSrc);
              return;
            }
            if (!isDataUrl) {
              setAttempt({
                key: candidatesKey,
                idx: activeIdx,
                loadedSrc: activeSrc
              });
            }
            onResolvedUrl?.(activeSrc);
          }}
          onError={() => {
            advanceCandidate(activeSrc);
          }}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            opacity: isLoaded ? 1 : 0,
            transition: isDataUrl ? 'none' : 'opacity 0.14s ease'
          }}
        />
      )}
    </div>
  );
}
