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
          ? 'calc(env(safe-area-inset-bottom, 16px) + 54px)'
          : '66px',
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
        {/* Soft, completely borderless radial glow mist behind the white letters */}
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: '50%',
            top: '52%',
            width: '138%',
            height: '215%',
            transform: 'translate(-50%, -50%)',
            background:
              'radial-gradient(ellipse 52% 46% at 50% 50%, rgba(255, 235, 198, 0.2) 0%, rgba(255, 214, 154, 0.085) 45%, rgba(0, 0, 0, 0) 76%)',
            filter: 'blur(10px)',
            pointerEvents: 'none'
          }}
        />

        <div
          style={{
            position: 'relative',
            color: '#fffdfa',
            fontSize: isMobile ? 20.5 : 24,
            fontWeight: 600,
            letterSpacing: '-0.014em',
            lineHeight: 1.25,
            textShadow:
              '0 0 16px rgba(255, 242, 216, 0.46), 0 0 34px rgba(255, 216, 158, 0.26), 0 2px 12px rgba(0, 0, 0, 0.58)',
            animation: 'shelfWelcomeFloatIn 0.85s cubic-bezier(0.22, 1, 0.36, 1) both'
          }}
        >
          {greetingText}
        </div>

        <div
          style={{
            position: 'relative',
            color: 'rgba(255, 252, 246, 0.96)',
            fontFamily:
              "'Dancing Script', 'Snell Roundhand', 'Apple Chancery', 'Segoe Script', 'Palatino Linotype', Georgia, cursive",
            fontSize: isMobile ? 22 : 25.5,
            fontWeight: 500,
            fontStyle: 'normal',
            letterSpacing: '0.01em',
            lineHeight: 1.36,
            textShadow:
              '0 0 15px rgba(255, 244, 222, 0.5), 0 0 32px rgba(255, 218, 162, 0.28), 0 2px 11px rgba(0, 0, 0, 0.56)',
            animation: 'shelfWelcomeFloatIn 1.05s cubic-bezier(0.22, 1, 0.36, 1) 0.16s both'
          }}
        >
          {bookPhrase}
        </div>
      </div>
    </div>
  );
});
