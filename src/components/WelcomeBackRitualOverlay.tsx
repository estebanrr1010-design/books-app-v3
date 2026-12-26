import React from 'react';
import type { WelcomeRitualPhase } from './welcomeRitualUtils';

export interface WelcomeBackRitualOverlayProps {
  isOpen: boolean;
  phase: WelcomeRitualPhase;
  readerName: string | null;
  bookPhrase: string;
  isMobile: boolean;
}

export const WelcomeBackRitualOverlay = React.memo(function WelcomeBackRitualOverlay({
  isOpen,
  phase,
  readerName,
  bookPhrase,
  isMobile
}: WelcomeBackRitualOverlayProps) {
  if (!isOpen || phase === 'inactive') return null;

  const isFadingOut = phase === 'igniting-closeup' || phase === 'craning-lit';
  const greetingText = readerName ? `Welcome back, ${readerName}` : 'Welcome back';

  return (
    <div
      aria-live="polite"
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: isMobile
          ? 'calc(env(safe-area-inset-bottom, 16px) + 132px)'
          : '142px',
        zIndex: 145,
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 26px',
        boxSizing: 'border-box'
      }}
    >
      <style>{`
        @keyframes shelfWelcomeFloatIn {
          0% {
            opacity: 0;
            transform: translate3d(0, 9px, 0);
          }
          100% {
            opacity: 1;
            transform: translate3d(0, 0, 0);
          }
        }
      `}</style>

      {/* Pure floating typography with feather-soft radial light behind it — ZERO card or glass rectangle */}
      <div
        style={{
          position: 'relative',
          maxWidth: isMobile ? 336 : 470,
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: isMobile ? 8 : 10,
          opacity: isFadingOut ? 0 : 1,
          transform: isFadingOut ? 'translate3d(0, -8px, 0)' : 'translate3d(0, 0, 0)',
          transition: isFadingOut
            ? 'opacity 1.1s cubic-bezier(0.22, 1, 0.36, 1) 0.42s, transform 1.2s cubic-bezier(0.22, 1, 0.36, 1) 0.42s'
            : 'opacity 0.55s ease, transform 0.55s ease'
        }}
      >
        {/* Whisper-subtle, completely borderless radial glow mist behind the white letters */}
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: '50%',
            top: '52%',
            width: '134%',
            height: '205%',
            transform: 'translate(-50%, -50%)',
            background:
              'radial-gradient(ellipse 50% 44% at 50% 50%, rgba(255, 238, 206, 0.075) 0%, rgba(255, 218, 164, 0.026) 46%, rgba(0, 0, 0, 0) 76%)',
            filter: 'blur(12px)',
            pointerEvents: 'none'
          }}
        />

        <div
          style={{
            position: 'relative',
            color: 'rgba(255, 253, 249, 0.96)',
            fontSize: isMobile ? 19.5 : 23,
            fontWeight: 500,
            letterSpacing: '-0.014em',
            lineHeight: 1.25,
            textShadow:
              '0 0 10px rgba(255, 244, 224, 0.16), 0 1px 6px rgba(0, 0, 0, 0.36)',
            animation: 'shelfWelcomeFloatIn 0.85s cubic-bezier(0.22, 1, 0.36, 1) both'
          }}
        >
          {greetingText}
        </div>

        <div
          style={{
            position: 'relative',
            color: 'rgba(255, 251, 245, 0.88)',
            fontFamily: 'inherit',
            fontSize: isMobile ? 15.5 : 17.5,
            fontWeight: 300,
            fontStyle: 'normal',
            letterSpacing: '0.006em',
            lineHeight: 1.45,
            textShadow:
              '0 0 8px rgba(255, 244, 224, 0.14), 0 1px 6px rgba(0, 0, 0, 0.34)',
            animation: 'shelfWelcomeFloatIn 1.05s cubic-bezier(0.22, 1, 0.36, 1) 0.16s both'
          }}
        >
          {bookPhrase}
        </div>
      </div>
    </div>
  );
});
