import { useState } from 'react';

/**
 * Authentic Apple iOS / macOS Toggle Switch (44px min touch target height).
 * Liquid Glass: while pressed, the knob stretches and lifts into a clear glass lens.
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
  const [isPressed, setIsPressed] = useState(false);
  const knobW = isPressed ? 32 : 24;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onChange}
      onPointerDown={() => !disabled && setIsPressed(true)}
      onPointerUp={() => setIsPressed(false)}
      onPointerLeave={() => setIsPressed(false)}
      onPointerCancel={() => setIsPressed(false)}
      className="hig-press"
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
        flexShrink: 0
      }}
    >
      <span
        style={{
          position: 'relative',
          width: 46,
          height: 28,
          borderRadius: 999,
          background: checked ? trackOn : trackOff,
          transition: 'background-color 0.22s cubic-bezier(0.32, 0.72, 0, 1)',
          display: 'inline-block',
          boxShadow: 'inset 0 0 0 1px rgba(0, 0, 0, 0.06)'
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 2,
            left: checked ? 46 - 2 - knobW : 2,
            width: knobW,
            height: 24,
            borderRadius: 999,
            background: isPressed ? 'rgba(255, 255, 255, 0.34)' : '#ffffff',
            backdropFilter: isPressed ? 'blur(2px) saturate(180%) brightness(1.15)' : 'none',
            WebkitBackdropFilter: isPressed ? 'blur(2px) saturate(180%) brightness(1.15)' : 'none',
            boxShadow: isPressed
              ? 'inset 0 1px 1px rgba(255, 255, 255, 0.95), inset 0 -1px 2px rgba(255, 255, 255, 0.4), inset 0 0 0 0.5px rgba(255, 255, 255, 0.8), 0 4px 12px rgba(0, 0, 0, 0.22)'
              : '0 2px 6px rgba(0, 0, 0, 0.26), 0 0.5px 1px rgba(0, 0, 0, 0.16)',
            transform: isPressed ? 'scale(1.28)' : 'scale(1)',
            transition:
              'left 0.42s var(--lg-spring-bouncy), width 0.32s var(--lg-spring), transform 0.4s var(--lg-spring-bouncy), background-color 0.2s ease, box-shadow 0.2s ease'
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
          : 'inset 0 1.2px 0.8px #ffffff, inset 0 -1px 1px rgba(255, 255, 255, 0.85), 0 2px 6px rgba(0, 0, 0, 0.44), 0 0 0 0.75px rgba(255, 248, 240, 0.22)'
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
