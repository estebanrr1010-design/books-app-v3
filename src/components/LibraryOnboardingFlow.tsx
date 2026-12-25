import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audioManager } from '../audio/SoundSystem';
import {
  lookupBookByIsbn,
  searchBooksByQuery,
  type ResolvedBookData
} from '../books/bookUtils';
import {
  AppLogoBadge,
  HigSwitch,
  IconBell,
  IconBookOpen,
  IconPlus,
  IconSearch,
  IconShelf3D,
  IconSparkles
} from './HigPrimitives';

export const ONBOARDING_STORAGE_KEY = 'books_v3_onboarding_done_v1';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __SHELF_INSTALL_PROMPT__?: BeforeInstallPromptEvent | null;
  }
}

// Capture beforeinstallprompt early if fired before onboarding mounts
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__SHELF_INSTALL_PROMPT__ = e as BeforeInstallPromptEvent;
  });
}

export type OnboardingStep =
  | 'homescreen'
  | 'lighting'
  | 'shelf-name'
  | 'first-book'
  | 'ready';

type HostPlatform = 'ios-safari' | 'ios-other' | 'android' | 'desktop';

function detectStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    window.matchMedia?.('(display-mode: fullscreen)').matches === true ||
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window.navigator as any)?.standalone === true
  );
}

function detectHostPlatform(): HostPlatform {
  if (typeof window === 'undefined') return 'desktop';
  const ua = window.navigator?.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (window.navigator?.platform === 'MacIntel' && window.navigator?.maxTouchPoints > 1);
  if (isIOS) {
    const isAltOrWebView = /CriOS|FxiOS|EdgiOS|OPiOS|FBAN|FBAV|Instagram|Line|Twitter|MicroMessenger/i.test(
      ua
    );
    return isAltOrWebView ? 'ios-other' : 'ios-safari';
  }
  return 'desktop';
}

const SHELF_NAME_PRESETS = [
  'Main Shelf',
  'Currently Reading',
  'Nightstand',
  'Favorites',
  'Classics'
];

interface StarterClassicSpec {
  id: string;
  title: string;
  author: string;
  isbn: string;
  pageCount: number;
  spineColor: string;
  accentColor: string;
  blurb: string;
}

const STARTER_CLASSICS: StarterClassicSpec[] = [
  {
    id: 'meditations',
    title: 'Meditations',
    author: 'Marcus Aurelius',
    isbn: '9780812968255',
    pageCount: 256,
    spineColor: '#4c3e30',
    accentColor: '#d9bc8c',
    blurb: 'Private Stoic reflections on clarity, stillness, resilience, and living with purpose.'
  },
  {
    id: 'dune',
    title: 'Dune',
    author: 'Frank Herbert',
    isbn: '9780441172719',
    pageCount: 528,
    spineColor: '#84552d',
    accentColor: '#f0cfa0',
    blurb: 'An epic tale of desert ecology, prophecy, and survival across the sands of Arrakis.'
  },
  {
    id: 'shadow-wind',
    title: 'The Shadow of the Wind',
    author: 'Carlos Ruiz Zafón',
    isbn: '9780143034902',
    pageCount: 487,
    spineColor: '#3a2b35',
    accentColor: '#e2c4b3',
    blurb: 'Inside Barcelona’s Cemetery of Forgotten Books, one mysterious novel changes a boy’s life forever.'
  }
];

function IconIOSShare({ size = 18 }: { size?: number }) {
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
    >
      <path d="M12 3v12" />
      <polyline points="8 7 12 3 16 7" />
      <path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8" />
    </svg>
  );
}

function IconIOSAddSquare({ size = 18 }: { size?: number }) {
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
    >
      <rect x="3.5" y="3.5" width="17" height="17" rx="4.2" />
      <line x1="12" y1="8" x2="12" y2="16" />
      <line x1="8" y1="12" x2="16" y2="12" />
    </svg>
  );
}

export interface LibraryOnboardingFlowProps {
  isOpen: boolean;
  isReplay?: boolean;
  theme: 'dark' | 'light';
  isMobile: boolean;
  uiPillBorder: string;
  initialShelfName: string;
  booksCount: number;
  isHoldingPlacingBook: boolean;
  isStudyLit: boolean;
  dailyReminderEnabled: boolean;
  dailyReminderTime: string;
  isSignedIn: boolean;
  onSessionInteract?: () => void;
  onLightStudyWithTheme: (chosenTheme: 'dark' | 'light') => void;
  onSaveShelfName: (name: string) => Promise<void> | void;
  onPickStarterOrResolvedBook: (book: ResolvedBookData, dominantColor?: string) => Promise<void>;
  onOpenFullAddBookScanner: () => void;
  onOpenAccountSignIn: () => void;
  onToggleDailyReminder: () => void;
  onChangeDailyReminderTime: (time: string) => void;
  onCompleteOnboarding: () => void;
}

export function LibraryOnboardingFlow({
  isOpen,
  isReplay = false,
  theme,
  isMobile,
  uiPillBorder,
  initialShelfName,
  booksCount,
  isHoldingPlacingBook,
  isStudyLit,
  dailyReminderEnabled,
  dailyReminderTime,
  isSignedIn,
  onSessionInteract,
  onLightStudyWithTheme,
  onSaveShelfName,
  onPickStarterOrResolvedBook,
  onOpenFullAddBookScanner,
  onOpenAccountSignIn,
  onToggleDailyReminder,
  onChangeDailyReminderTime,
  onCompleteOnboarding
}: LibraryOnboardingFlowProps) {
  const [isStandalone, setIsStandalone] = useState<boolean>(() => detectStandaloneMode());
  const hostPlatform = useMemo(() => detectHostPlatform(), []);
  const isLight = theme === 'light';

  // On genuine first visit:
  // - If running in a browser (!isStandalone), start at Step 0 ("Add to Home Screen")!
  // - If ALREADY launched from the Home Screen icon (isStandalone) and NOT a manual Settings replay,
  //   start directly at Step 1 ("Light Your Study") with a celebratory "✓ Home Screen App" badge!
  const [step, setStep] = useState<OnboardingStep>(() =>
    !detectStandaloneMode() || isReplay ? 'homescreen' : 'lighting'
  );

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => (typeof window !== 'undefined' ? window.__SHELF_INSTALL_PROMPT__ || null : null)
  );
  const [copiedLink, setCopiedLink] = useState(false);

  const [editedShelfName, setEditedShelfName] = useState<string | null>(null);
  const shelfNameDraft = editedShelfName ?? (initialShelfName || 'Main Shelf');
  const [bookSearchInput, setBookSearchInput] = useState('');
  const [searchResults, setSearchResults] = useState<ResolvedBookData[]>([]);
  const [isSearchingBooks, setIsSearchingBooks] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [isSavingBook, setIsSavingBook] = useState(false);

  // Track book placement transition so dropping Book #1 onto the 3D shelf auto-advances to 'ready'
  const wasPlacingRef = useRef(false);
  const booksBaselineRef = useRef(booksCount);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      const bip = e as BeforeInstallPromptEvent;
      window.__SHELF_INSTALL_PROMPT__ = bip;
      setDeferredPrompt(bip);
    };
    const mq = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayChange = () => {
      const nowStandalone = detectStandaloneMode();
      setIsStandalone(nowStandalone);
      if (nowStandalone && step === 'homescreen' && !isReplay) {
        setStep('lighting');
      }
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    mq?.addEventListener?.('change', onDisplayChange);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      mq?.removeEventListener?.('change', onDisplayChange);
    };
  }, [isOpen, step, isReplay]);

  useEffect(() => {
    if (!isOpen) return;
    if (step === 'first-book') {
      if (isHoldingPlacingBook && !wasPlacingRef.current) {
        wasPlacingRef.current = true;
      } else if (!isHoldingPlacingBook && wasPlacingRef.current) {
        wasPlacingRef.current = false;
        if (booksCount > booksBaselineRef.current) {
          setStep('ready');
        }
      }
    } else {
      wasPlacingRef.current = false;
      booksBaselineRef.current = booksCount;
    }
  }, [isOpen, step, isHoldingPlacingBook, booksCount]);

  const handleNativeInstallClick = useCallback(async () => {
    audioManager.playButtonHum();
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        window.__SHELF_INSTALL_PROMPT__ = null;
        setDeferredPrompt(null);
        setStep('lighting');
      }
    } catch {
      // ignore prompt dismissal
    }
  }, [deferredPrompt]);

  const handleCopyCanonicalLink = useCallback(async () => {
    audioManager.playButtonHum();
    const cleanUrl = `${window.location.origin}${window.location.pathname}`;
    try {
      await navigator.clipboard.writeText(cleanUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2400);
    } catch {
      // ignore clipboard errors
    }
  }, []);

  const handleBookLookup = useCallback(async () => {
    const trimmed = bookSearchInput.trim();
    if (!trimmed) return;
    audioManager.playButtonHum();
    setIsSearchingBooks(true);
    setSearchMessage(null);
    setSearchResults([]);

    try {
      const digitsOnly = trimmed.replace(/^isbn[:\s-]*/i, '').replace(/[-\s]/g, '');
      if (/^\d{9}[\dXx]?$|^\d{12,13}$/.test(digitsOnly)) {
        const found = await lookupBookByIsbn(digitsOnly);
        if (found) {
          setSearchResults([found]);
        } else {
          setSearchMessage('ISBN not found — try searching by title or pick a classic below.');
        }
      } else {
        const list = await searchBooksByQuery(trimmed);
        setSearchResults(list.slice(0, 5));
        if (list.length === 0) {
          setSearchMessage('No matches found — try another title or pick a classic below.');
        }
      }
    } catch {
      setSearchMessage('Lookup unavailable offline — pick a starter classic below.');
    } finally {
      setIsSearchingBooks(false);
    }
  }, [bookSearchInput]);

  const handleChooseStarterClassic = useCallback(
    async (classic: StarterClassicSpec) => {
      if (isSavingBook) return;
      setIsSavingBook(true);
      booksBaselineRef.current = booksCount;
      try {
        await onPickStarterOrResolvedBook(
          {
            title: classic.title,
            author: classic.author,
            isbn: classic.isbn,
            coverUrl: `https://covers.openlibrary.org/b/isbn/${classic.isbn}-L.jpg?default=false`,
            blurb: classic.blurb,
            pageCount: classic.pageCount,
            format: 'Hardcover'
          },
          classic.spineColor
        );
      } finally {
        setIsSavingBook(false);
      }
    },
    [isSavingBook, booksCount, onPickStarterOrResolvedBook]
  );

  const handleChooseSearchResult = useCallback(
    async (item: ResolvedBookData) => {
      if (isSavingBook) return;
      setIsSavingBook(true);
      booksBaselineRef.current = booksCount;
      try {
        await onPickStarterOrResolvedBook(item);
      } finally {
        setIsSavingBook(false);
      }
    },
    [isSavingBook, booksCount, onPickStarterOrResolvedBook]
  );

  if (!isOpen) return null;

  // While the user is actively gliding/placing their chosen book onto the 3D wooden shelf,
  // clear the onboarding card completely so App.tsx's built-in placement prompt & dock have the full stage!
  if (step === 'first-book' && isHoldingPlacingBook) {
    return null;
  }

  const orderedSteps: OnboardingStep[] = [
    'homescreen',
    'lighting',
    'shelf-name',
    'first-book',
    'ready'
  ];
  const activeStepIndex = orderedSteps.indexOf(step);
  const showSoftScrim = step === 'homescreen' || step === 'ready';

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 165,
        pointerEvents: showSoftScrim ? 'auto' : 'none',
        background: showSoftScrim
          ? isLight
            ? 'rgba(34, 26, 18, 0.18)'
            : 'rgba(6, 5, 4, 0.44)'
          : 'transparent',
        transition: 'background-color 0.28s ease',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent:
          step === 'lighting' || step === 'shelf-name'
            ? 'flex-end'
            : 'center',
        padding:
          'calc(env(safe-area-inset-top, 0px) + 14px) 14px calc(env(safe-area-inset-bottom, 16px) + 14px)',
        boxSizing: 'border-box'
      }}
    >
      <div
        key={step}
        className="lg-materialize"
        style={{
          pointerEvents: 'auto',
          width: '100%',
          maxWidth: 382,
          maxHeight:
            'calc(var(--app-height, 100dvh) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 28px)',
          overflow: 'hidden',
          background:
            step === 'lighting' || step === 'shelf-name'
              ? 'var(--lg-glass-thick)'
              : 'var(--lg-sheet-surface)',
          backdropFilter:
            step === 'lighting' || step === 'shelf-name'
              ? 'var(--lg-backdrop-strong)'
              : 'none',
          WebkitBackdropFilter:
            step === 'lighting' || step === 'shelf-name'
              ? 'var(--lg-backdrop-strong)'
              : 'none',
          border: uiPillBorder,
          borderRadius: 26,
          boxShadow: 'var(--lg-shadow-float)',
          color: 'var(--lg-label)',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Pinned Non-Scrolling Header: Progress Dots + Skip */}
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '13px 16px 10px',
            borderBottom: '1px solid rgba(var(--lg-ink), 0.07)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            {orderedSteps.map((st, idx) => {
              const isCurrent = idx === activeStepIndex;
              const isPast = idx < activeStepIndex;
              return (
                <button
                  key={st}
                  type="button"
                  aria-label={`Onboarding step ${idx + 1}`}
                  onClick={() => {
                    audioManager.playButtonHum();
                    onSessionInteract?.();
                    if (idx >= 2 && !isStudyLit) {
                      onLightStudyWithTheme(theme);
                    }
                    setStep(st);
                  }}
                  style={{
                    height: 22,
                    padding: '7px 2px',
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center'
                  }}
                >
                  <span
                    style={{
                      display: 'block',
                      width: isCurrent ? 20 : 7,
                      height: 7,
                      borderRadius: 999,
                      background: isCurrent
                        ? 'var(--lg-accent-label)'
                        : isPast
                        ? 'rgba(132, 169, 140, 0.52)'
                        : 'rgba(var(--lg-ink), 0.18)',
                      transition: 'width 0.24s var(--lg-spring), background-color 0.2s ease'
                    }}
                  />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              audioManager.playButtonHum();
              if (!isStudyLit) onLightStudyWithTheme(theme);
              onCompleteOnboarding();
            }}
            className="hig-press"
            style={{
              minHeight: 32,
              minWidth: 52,
              padding: '0 11px',
              borderRadius: 999,
              border: '1px solid rgba(var(--lg-ink), 0.12)',
              background: 'rgba(var(--lg-ink), 0.05)',
              color: 'var(--lg-label-2)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            Skip
          </button>
        </div>

        {/* Scrollable Step Body */}
        <div
          className="seamless-glass-scroll"
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            WebkitOverflowScrolling: 'touch',
            padding: isMobile ? '15px 16px 17px' : '18px 20px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: 13
          }}
        >
          {/* ===============================================================
              STEP 0: ADD TO HOME SCREEN FIRST
              =============================================================== */}
          {step === 'homescreen' && (
            <>
              <div
                style={{
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 13
                }}
              >
                <AppLogoBadge size={52} isLight={isLight} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 18,
                      fontWeight: 700,
                      letterSpacing: '-0.018em',
                      lineHeight: 1.2
                    }}
                  >
                    {isStandalone ? 'On Your Home Screen' : 'Add Shelf to Home Screen'}
                  </div>
                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--lg-label-2)',
                      marginTop: 3,
                      lineHeight: 1.35
                    }}
                  >
                    {isStandalone
                      ? 'Full-screen 3D library, offline storage & reading reminders are unlocked.'
                      : 'Do this first so your books save in the full-screen app & reminders work.'}
                  </div>
                </div>
              </div>

              {isStandalone ? (
                <div
                  style={{
                    flexShrink: 0,
                    padding: '12px 13px',
                    borderRadius: 15,
                    background: 'rgba(132, 169, 140, 0.14)',
                    border: '1px solid rgba(132, 169, 140, 0.36)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10
                  }}
                >
                  <span
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: '50%',
                      background: 'rgba(132, 169, 140, 0.25)',
                      color: 'var(--lg-accent-label)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 700,
                      fontSize: 14,
                      flexShrink: 0
                    }}
                  >
                    ✓
                  </span>
                  <div style={{ fontSize: 13, lineHeight: 1.35, color: 'var(--lg-label)' }}>
                    <strong>Installed &amp; ready.</strong> You’re running Shelf directly from your
                    Home Screen.
                  </div>
                </div>
              ) : hostPlatform === 'ios-safari' || hostPlatform === 'ios-other' ? (
                <div
                  style={{
                    flexShrink: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    padding: '11px 12px',
                    borderRadius: 16,
                    background: 'rgba(var(--lg-ink), 0.045)',
                    border: '1px solid rgba(var(--lg-ink), 0.10)'
                  }}
                >
                  {hostPlatform === 'ios-other' && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 11,
                        background: 'rgba(227, 168, 97, 0.13)',
                        border: '1px solid rgba(227, 168, 97, 0.3)',
                        fontSize: 12,
                        color: 'var(--lg-warm-label)'
                      }}
                    >
                      <span>Open this link in Safari for best iPhone setup</span>
                      <button
                        type="button"
                        onClick={() => void handleCopyCanonicalLink()}
                        className="hig-press"
                        style={{
                          flexShrink: 0,
                          height: 28,
                          padding: '0 10px',
                          borderRadius: 999,
                          border: '1px solid rgba(227, 168, 97, 0.42)',
                          background: 'rgba(227, 168, 97, 0.18)',
                          color: 'var(--lg-warm-label)',
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        {copiedLink ? '✓ Copied' : 'Copy Link'}
                      </button>
                    </div>
                  )}

                  {/* Step 1: Share */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                    <span
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        background: 'rgba(132, 169, 140, 0.16)',
                        border: '1px solid rgba(132, 169, 140, 0.36)',
                        color: 'var(--lg-accent-label)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}
                    >
                      <IconIOSShare size={17} />
                    </span>
                    <div style={{ fontSize: 13, lineHeight: 1.32 }}>
                      <strong>1. Tap Share</strong>{' '}
                      <span style={{ color: 'var(--lg-label-2)' }}>
                        in Safari’s bar (or tap <strong>⋯</strong> then Share)
                      </span>
                    </div>
                  </div>

                  {/* Step 2: Add to Home Screen */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                    <span
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        background: 'rgba(132, 169, 140, 0.16)',
                        border: '1px solid rgba(132, 169, 140, 0.36)',
                        color: 'var(--lg-accent-label)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}
                    >
                      <IconIOSAddSquare size={17} />
                    </span>
                    <div style={{ fontSize: 13, lineHeight: 1.32 }}>
                      <strong>2. Tap “Add to Home Screen”</strong>{' '}
                      <span style={{ color: 'var(--lg-label-2)' }}>and confirm Add</span>
                    </div>
                  </div>

                  {/* Step 3: Launch from Home Screen */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                    <span
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        background: 'rgba(var(--lg-ink), 0.06)',
                        border: '1px solid rgba(var(--lg-ink), 0.12)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}
                    >
                      <AppLogoBadge size={22} isLight={isLight} />
                    </span>
                    <div style={{ fontSize: 13, lineHeight: 1.32 }}>
                      <strong>3. Open Shelf from Home Screen</strong>{' '}
                      <span style={{ color: 'var(--lg-label-2)' }}>to set up your library</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    flexShrink: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 9,
                    padding: '12px 13px',
                    borderRadius: 16,
                    background: 'rgba(var(--lg-ink), 0.045)',
                    border: '1px solid rgba(var(--lg-ink), 0.10)'
                  }}
                >
                  {deferredPrompt ? (
                    <button
                      type="button"
                      onClick={() => void handleNativeInstallClick()}
                      className="hig-press"
                      style={{
                        width: '100%',
                        minHeight: 44,
                        borderRadius: 13,
                        border: '1px solid rgba(132, 169, 140, 0.5)',
                        background: 'rgba(132, 169, 140, 0.24)',
                        color: 'var(--lg-accent-label)',
                        fontSize: 14,
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8
                      }}
                    >
                      <IconIOSAddSquare size={17} />
                      <span>Install Shelf to Home Screen</span>
                    </button>
                  ) : (
                    <div style={{ fontSize: 13, lineHeight: 1.4, color: 'var(--lg-label-2)' }}>
                      Tap your browser’s <strong style={{ color: 'var(--lg-label)' }}>⋮ menu</strong>{' '}
                      (or address-bar install icon) and choose{' '}
                      <strong style={{ color: 'var(--lg-label)' }}>
                        Add to Home Screen / Install app
                      </strong>{' '}
                      for the full-screen 3D experience.
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  audioManager.playButtonHum();
                  onSessionInteract?.();
                  setStep('lighting');
                }}
                className="hig-press"
                style={{
                  flexShrink: 0,
                  width: '100%',
                  minHeight: 46,
                  borderRadius: 14,
                  border: isStandalone
                    ? '1px solid rgba(132, 169, 140, 0.5)'
                    : '1px solid rgba(var(--lg-ink), 0.18)',
                  background: isStandalone
                    ? 'rgba(132, 169, 140, 0.24)'
                    : 'rgba(var(--lg-ink), 0.09)',
                  color: isStandalone ? 'var(--lg-accent-label)' : 'var(--lg-label)',
                  fontSize: 14.5,
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                {isStandalone ? 'Next: Light Your Study →' : 'Continue Setup Here →'}
              </button>

              {!isSignedIn && (
                <button
                  type="button"
                  onClick={() => {
                    audioManager.playButtonHum();
                    onOpenAccountSignIn();
                  }}
                  className="hig-press"
                  style={{
                    flexShrink: 0,
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--lg-label-2)',
                    fontSize: 12.5,
                    fontWeight: 600,
                    padding: '4px 8px',
                    cursor: 'pointer',
                    textAlign: 'center'
                  }}
                >
                  Already have an account? <span style={{ color: 'var(--lg-accent-label)' }}>Sign in</span>
                </button>
              )}
            </>
          )}

          {/* ===============================================================
              STEP 1: LIGHT YOUR STUDY (3D LAMP & THEME REVEAL)
              =============================================================== */}
          {step === 'lighting' && (
            <>
              {isStandalone && !isReplay && (
                <div
                  style={{
                    flexShrink: 0,
                    alignSelf: 'flex-start',
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '3px 9px',
                    borderRadius: 999,
                    background: 'rgba(132, 169, 140, 0.2)',
                    border: '1px solid rgba(132, 169, 140, 0.38)',
                    color: 'var(--lg-accent-label)'
                  }}
                >
                  ✓ Home Screen App Ready
                </div>
              )}

              <div style={{ flexShrink: 0 }}>
                <div
                  style={{
                    fontSize: 19,
                    fontWeight: 700,
                    letterSpacing: '-0.018em',
                    lineHeight: 1.2
                  }}
                >
                  Light Your Study
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: 'var(--lg-label-2)',
                    marginTop: 3,
                    lineHeight: 1.35
                  }}
                >
                  Tap an atmosphere to switch on the 3D library lights. You can switch anytime.
                </div>
              </div>

              <div
                style={{
                  flexShrink: 0,
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 10
                }}
              >
                {/* Midnight Study (Dark Walnut + Brass Lamp) */}
                <button
                  type="button"
                  onClick={() => onLightStudyWithTheme('dark')}
                  className="hig-press"
                  style={{
                    padding: '13px 12px',
                    borderRadius: 16,
                    border:
                      isStudyLit && theme === 'dark'
                        ? '1.5px solid rgba(235, 191, 118, 0.72)'
                        : '1px solid rgba(var(--lg-ink), 0.14)',
                    background:
                      'linear-gradient(155deg, rgba(28, 22, 17, 0.94) 0%, rgba(52, 38, 27, 0.92) 100%)',
                    color: '#f8f3eb',
                    cursor: 'pointer',
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    boxShadow:
                      isStudyLit && theme === 'dark'
                        ? '0 8px 22px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 220, 165, 0.35)'
                        : '0 4px 12px rgba(0, 0, 0, 0.18)'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <span
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: '50%',
                        background: 'rgba(244, 196, 122, 0.22)',
                        border: '1px solid rgba(244, 196, 122, 0.45)',
                        color: '#f6cf92',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                      </svg>
                    </span>
                    {isStudyLit && theme === 'dark' && (
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: 'rgba(244, 196, 122, 0.22)',
                          color: '#f6cf92'
                        }}
                      >
                        Lit
                      </span>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700 }}>Midnight Study</div>
                    <div style={{ fontSize: 11.5, color: 'rgba(248, 243, 235, 0.68)', marginTop: 2 }}>
                      Roasted walnut &amp; warm brass lamps
                    </div>
                  </div>
                </button>

                {/* Morning Study (Honey Oak + Daylight) */}
                <button
                  type="button"
                  onClick={() => onLightStudyWithTheme('light')}
                  className="hig-press"
                  style={{
                    padding: '13px 12px',
                    borderRadius: 16,
                    border:
                      isStudyLit && theme === 'light'
                        ? '1.5px solid rgba(92, 138, 102, 0.72)'
                        : '1px solid rgba(var(--lg-ink), 0.14)',
                    background:
                      'linear-gradient(155deg, rgba(249, 244, 236, 0.96) 0%, rgba(229, 217, 199, 0.95) 100%)',
                    color: '#1e1914',
                    cursor: 'pointer',
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    boxShadow:
                      isStudyLit && theme === 'light'
                        ? '0 8px 22px rgba(42, 31, 20, 0.18), inset 0 1px 0 #ffffff'
                        : '0 4px 12px rgba(0, 0, 0, 0.12)'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <span
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: '50%',
                        background: 'rgba(196, 146, 68, 0.18)',
                        border: '1px solid rgba(176, 128, 54, 0.36)',
                        color: '#8c5d18',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="12" cy="12" r="4.5" />
                        <line x1="12" y1="2" x2="12" y2="4" />
                        <line x1="12" y1="20" x2="12" y2="22" />
                        <line x1="4.93" y1="4.93" x2="6.34" y2="6.34" />
                        <line x1="17.66" y1="17.66" x2="19.07" y2="19.07" />
                        <line x1="2" y1="12" x2="4" y2="12" />
                        <line x1="20" y1="12" x2="22" y2="12" />
                      </svg>
                    </span>
                    {isStudyLit && theme === 'light' && (
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: 'rgba(42, 98, 58, 0.16)',
                          color: '#1f5a33'
                        }}
                      >
                        Lit
                      </span>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700 }}>Morning Study</div>
                    <div style={{ fontSize: 11.5, color: 'rgba(30, 25, 20, 0.66)', marginTop: 2 }}>
                      Honey oak &amp; soft natural daylight
                    </div>
                  </div>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (!isStudyLit) {
                    onLightStudyWithTheme(theme);
                  } else {
                    audioManager.playButtonHum();
                  }
                  setStep('shelf-name');
                }}
                className="hig-press"
                style={{
                  flexShrink: 0,
                  width: '100%',
                  minHeight: 46,
                  borderRadius: 14,
                  border: '1px solid rgba(132, 169, 140, 0.5)',
                  background: 'rgba(132, 169, 140, 0.24)',
                  color: 'var(--lg-accent-label)',
                  fontSize: 14.5,
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                {isStudyLit ? 'Next: Name Your Shelf →' : 'Turn On Lights & Continue →'}
              </button>

              {!isSignedIn && (
                <button
                  type="button"
                  onClick={() => {
                    if (!isStudyLit) onLightStudyWithTheme(theme);
                    onOpenAccountSignIn();
                  }}
                  className="hig-press"
                  style={{
                    flexShrink: 0,
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--lg-label-2)',
                    fontSize: 12.5,
                    fontWeight: 600,
                    padding: '3px 8px',
                    cursor: 'pointer',
                    textAlign: 'center'
                  }}
                >
                  Returning reader?{' '}
                  <span style={{ color: 'var(--lg-accent-label)' }}>Sign in &amp; restore shelf</span>
                </button>
              )}
            </>
          )}

          {/* ===============================================================
              STEP 2: NAME YOUR FIRST SHELF
              =============================================================== */}
          {step === 'shelf-name' && (
            <>
              <div style={{ flexShrink: 0 }}>
                <div
                  style={{
                    fontSize: 19,
                    fontWeight: 700,
                    letterSpacing: '-0.018em',
                    lineHeight: 1.2
                  }}
                >
                  Name Your First Shelf
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: 'var(--lg-label-2)',
                    marginTop: 3,
                    lineHeight: 1.35
                  }}
                >
                  Give this bookcase a name. You can add more shelves anytime.
                </div>
              </div>

              <input
                type="text"
                aria-label="Shelf collection name"
                placeholder="e.g. Main Shelf, Nightstand…"
                value={shelfNameDraft}
                onChange={(e) => setEditedShelfName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    audioManager.playButtonHum();
                    onSessionInteract?.();
                    void onSaveShelfName(shelfNameDraft.trim() || 'Main Shelf');
                    setStep('first-book');
                  }
                }}
                style={{
                  flexShrink: 0,
                  width: '100%',
                  height: 44,
                  boxSizing: 'border-box',
                  padding: '0 13px',
                  borderRadius: 12,
                  border: '1px solid rgba(var(--lg-ink), 0.18)',
                  background: isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(var(--lg-ink), 0.07)',
                  color: 'var(--lg-label)',
                  fontSize: 16,
                  fontWeight: 600,
                  outline: 'none'
                }}
              />

              <div
                style={{
                  flexShrink: 0,
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 6
                }}
              >
                {SHELF_NAME_PRESETS.map((preset) => {
                  const chosen = shelfNameDraft.trim().toLowerCase() === preset.toLowerCase();
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        audioManager.playButtonHum();
                        setEditedShelfName(preset);
                      }}
                      className="hig-press"
                      style={{
                        height: 32,
                        padding: '0 11px',
                        borderRadius: 999,
                        border: chosen
                          ? '1px solid rgba(132, 169, 140, 0.55)'
                          : '1px solid rgba(var(--lg-ink), 0.14)',
                        background: chosen
                          ? 'rgba(132, 169, 140, 0.22)'
                          : 'rgba(var(--lg-ink), 0.05)',
                        color: chosen ? 'var(--lg-accent-label)' : 'var(--lg-label-2)',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  audioManager.playButtonHum();
                  onSessionInteract?.();
                  void onSaveShelfName(shelfNameDraft.trim() || 'Main Shelf');
                  setStep('first-book');
                }}
                className="hig-press"
                style={{
                  flexShrink: 0,
                  width: '100%',
                  minHeight: 46,
                  borderRadius: 14,
                  border: '1px solid rgba(132, 169, 140, 0.5)',
                  background: 'rgba(132, 169, 140, 0.24)',
                  color: 'var(--lg-accent-label)',
                  fontSize: 14.5,
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Next: Place Your First Book →
              </button>
            </>
          )}

          {/* ===============================================================
              STEP 3: PLACE YOUR FIRST BOOK ON THE 3D SHELF
              =============================================================== */}
          {step === 'first-book' && (
            <>
              <div style={{ flexShrink: 0 }}>
                <div
                  style={{
                    fontSize: 19,
                    fontWeight: 700,
                    letterSpacing: '-0.018em',
                    lineHeight: 1.2
                  }}
                >
                  Place Your First Book
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: 'var(--lg-label-2)',
                    marginTop: 3,
                    lineHeight: 1.35
                  }}
                >
                  Search any book you’re reading—or pick a classic below—and drop it onto the shelf.
                </div>
              </div>

              {/* Inline Book Search Bar */}
              <div
                style={{
                  flexShrink: 0,
                  display: 'flex',
                  gap: 7
                }}
              >
                <div
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 43,
                    padding: '0 11px',
                    borderRadius: 12,
                    border: '1px solid rgba(var(--lg-ink), 0.16)',
                    background: isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(var(--lg-ink), 0.06)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8
                  }}
                >
                  <span style={{ color: 'var(--lg-label-2)', display: 'inline-flex', flexShrink: 0 }}>
                    <IconSearch size={15} />
                  </span>
                  <input
                    type="search"
                    placeholder="Title, author, or ISBN…"
                    value={bookSearchInput}
                    onChange={(e) => setBookSearchInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleBookLookup();
                      }
                    }}
                    style={{
                      width: '100%',
                      background: 'transparent',
                      border: 'none',
                      outline: 'none',
                      color: 'var(--lg-label)',
                      fontSize: 16
                    }}
                  />
                </div>
                <button
                  type="button"
                  disabled={isSearchingBooks || !bookSearchInput.trim()}
                  onClick={() => void handleBookLookup()}
                  className="hig-press"
                  style={{
                    flexShrink: 0,
                    height: 43,
                    padding: '0 14px',
                    borderRadius: 12,
                    border: '1px solid rgba(132, 169, 140, 0.45)',
                    background: 'rgba(132, 169, 140, 0.2)',
                    color: 'var(--lg-accent-label)',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: isSearchingBooks || !bookSearchInput.trim() ? 'default' : 'pointer',
                    opacity: !bookSearchInput.trim() ? 0.5 : 1
                  }}
                >
                  {isSearchingBooks ? '…' : 'Find'}
                </button>
              </div>

              {searchMessage && (
                <div style={{ flexShrink: 0, fontSize: 12, color: 'var(--lg-warm-label)' }}>
                  {searchMessage}
                </div>
              )}

              {/* Live Search Results */}
              {searchResults.length > 0 && (
                <div
                  style={{
                    flexShrink: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6
                  }}
                >
                  {searchResults.map((res, idx) => (
                    <button
                      key={`${res.isbn || res.title}-${idx}`}
                      type="button"
                      disabled={isSavingBook}
                      onClick={() => void handleChooseSearchResult(res)}
                      className="hig-press"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 13,
                        border: '1px solid rgba(132, 169, 140, 0.34)',
                        background: 'rgba(132, 169, 140, 0.11)',
                        color: 'var(--lg-label)',
                        cursor: 'pointer',
                        textAlign: 'left'
                      }}
                    >
                      <div
                        style={{
                          width: 28,
                          height: 40,
                          borderRadius: 4,
                          overflow: 'hidden',
                          flexShrink: 0,
                          background: 'rgba(var(--lg-ink), 0.12)',
                          border: '1px solid rgba(var(--lg-ink), 0.16)'
                        }}
                      >
                        {res.coverUrl && (
                          <img
                            src={res.coverUrl}
                            alt=""
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 13.5,
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                          }}
                        >
                          {res.title}
                        </div>
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--lg-label-2)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                          }}
                        >
                          {res.author}
                          {res.pageCount ? ` · ${res.pageCount} p` : ''}
                        </div>
                      </div>
                      <span
                        style={{
                          flexShrink: 0,
                          fontSize: 11.5,
                          fontWeight: 700,
                          color: 'var(--lg-accent-label)',
                          padding: '4px 9px',
                          borderRadius: 999,
                          background: 'rgba(132, 169, 140, 0.2)'
                        }}
                      >
                        Place →
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* 1-Tap Timeless Starter Classics */}
              <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 7 }}>
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    textTransform: 'uppercase',
                    color: 'var(--lg-label-3)'
                  }}
                >
                  Or try placing a starter classic
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {STARTER_CLASSICS.map((classic) => (
                    <button
                      key={classic.id}
                      type="button"
                      disabled={isSavingBook}
                      onClick={() => void handleChooseStarterClassic(classic)}
                      className="hig-press"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 11,
                        padding: '8px 11px',
                        borderRadius: 13,
                        border: '1px solid rgba(var(--lg-ink), 0.11)',
                        background: 'rgba(var(--lg-ink), 0.045)',
                        color: 'var(--lg-label)',
                        cursor: 'pointer',
                        textAlign: 'left'
                      }}
                    >
                      <span
                        style={{
                          width: 24,
                          height: 35,
                          borderRadius: '3px 5px 5px 3px',
                          background: `linear-gradient(145deg, ${classic.spineColor}, #1e1814)`,
                          border: `1px solid ${classic.accentColor}66`,
                          boxShadow: '2px 2px 0 #efe6d4, 0 3px 7px rgba(0,0,0,0.28)',
                          flexShrink: 0
                        }}
                      />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span
                          style={{
                            display: 'block',
                            fontSize: 13.5,
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                          }}
                        >
                          {classic.title}
                        </span>
                        <span
                          style={{
                            display: 'block',
                            fontSize: 11.5,
                            color: 'var(--lg-label-2)',
                            marginTop: 1
                          }}
                        >
                          {classic.author} · {classic.pageCount} p
                        </span>
                      </span>
                      <span
                        style={{
                          flexShrink: 0,
                          fontSize: 11.5,
                          fontWeight: 700,
                          color: 'var(--lg-accent-label)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4
                        }}
                      >
                        <IconPlus size={13} />
                        <span>Place</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ flexShrink: 0, display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    audioManager.playButtonHum();
                    booksBaselineRef.current = booksCount;
                    onOpenFullAddBookScanner();
                  }}
                  className="hig-press"
                  style={{
                    flex: 1,
                    minHeight: 40,
                    borderRadius: 12,
                    border: '1px solid rgba(var(--lg-ink), 0.15)',
                    background: 'rgba(var(--lg-ink), 0.06)',
                    color: 'var(--lg-label)',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Scan Barcode / Custom
                </button>

                <button
                  type="button"
                  onClick={() => {
                    audioManager.playButtonHum();
                    setStep('ready');
                  }}
                  className="hig-press"
                  style={{
                    minHeight: 40,
                    padding: '0 13px',
                    borderRadius: 12,
                    border: '1px solid rgba(var(--lg-ink), 0.12)',
                    background: 'transparent',
                    color: 'var(--lg-label-2)',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {booksCount > 0 ? 'Keep Current →' : 'Skip →'}
                </button>
              </div>
            </>
          )}

          {/* ===============================================================
              STEP 4: YOUR LIBRARY IS READY (GESTURES + OPTIONAL DAILY HABIT)
              =============================================================== */}
          {step === 'ready' && (
            <>
              <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 11 }}>
                <span
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 13,
                    background: 'rgba(132, 169, 140, 0.2)',
                    border: '1px solid rgba(132, 169, 140, 0.42)',
                    color: 'var(--lg-accent-label)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0
                  }}
                >
                  <IconSparkles size={19} />
                </span>
                <div>
                  <div
                    style={{
                      fontSize: 19,
                      fontWeight: 700,
                      letterSpacing: '-0.018em',
                      lineHeight: 1.2
                    }}
                  >
                    Your Library Is Ready
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--lg-label-2)', marginTop: 2 }}>
                    Three tactile ways to enjoy your books:
                  </div>
                </div>
              </div>

              <div
                style={{
                  flexShrink: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  padding: '11px 12px',
                  borderRadius: 15,
                  background: 'rgba(var(--lg-ink), 0.045)',
                  border: '1px solid rgba(var(--lg-ink), 0.10)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 9,
                      background: 'rgba(var(--lg-ink), 0.08)',
                      color: 'var(--lg-label)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}
                  >
                    <IconShelf3D size={15} />
                  </span>
                  <div style={{ fontSize: 12.5, lineHeight: 1.32 }}>
                    <strong>Tap any book</strong>{' '}
                    <span style={{ color: 'var(--lg-label-2)' }}>
                      to inspect in 3D, flip its cover, or scan quotes
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 9,
                      background: 'rgba(227, 168, 97, 0.16)',
                      color: 'var(--lg-warm-label)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="13" r="8" />
                      <polyline points="12 9 12 13 14.8 14.8" />
                      <line x1="10" y1="2" x2="14" y2="2" />
                    </svg>
                  </span>
                  <div style={{ fontSize: 12.5, lineHeight: 1.32 }}>
                    <strong>Reading Table</strong>{' '}
                    <span style={{ color: 'var(--lg-label-2)' }}>
                      opens your book by the fire with a live Timer or Stopwatch
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 9,
                      background: 'rgba(132, 169, 140, 0.18)',
                      color: 'var(--lg-accent-label)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}
                  >
                    <IconBookOpen size={15} />
                  </span>
                  <div style={{ fontSize: 12.5, lineHeight: 1.32 }}>
                    <strong>Reading Room</strong>{' '}
                    <span style={{ color: 'var(--lg-label-2)' }}>
                      tracks your streak, Spine Spectrum &amp; Saved Pages
                    </span>
                  </div>
                </div>
              </div>

              {/* Optional Daily Reading Habit Row */}
              <div
                style={{
                  flexShrink: 0,
                  padding: '9px 11px',
                  borderRadius: 14,
                  background: 'rgba(var(--lg-ink), 0.045)',
                  border: '1px solid rgba(var(--lg-ink), 0.10)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span style={{ color: 'var(--lg-accent-label)', display: 'inline-flex' }}>
                    <IconBell size={15} />
                  </span>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Daily Reading Nudge</div>
                    <div style={{ fontSize: 11.5, color: 'var(--lg-label-2)' }}>
                      Optional streak reminder
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <input
                    type="time"
                    aria-label="Daily reminder time"
                    value={dailyReminderTime}
                    onChange={(e) => {
                      if (e.target.value) onChangeDailyReminderTime(e.target.value);
                    }}
                    style={{
                      height: 34,
                      padding: '0 7px',
                      borderRadius: 9,
                      border: '1px solid rgba(var(--lg-ink), 0.15)',
                      background: 'rgba(var(--lg-ink), 0.06)',
                      color: 'var(--lg-label)',
                      fontSize: 12.5,
                      fontFamily: 'inherit',
                      fontVariantNumeric: 'tabular-nums',
                      colorScheme: isLight ? 'light' : 'dark'
                    }}
                  />
                  <HigSwitch
                    checked={dailyReminderEnabled}
                    isLight={isLight}
                    ariaLabel="Toggle daily reading reminder"
                    onChange={onToggleDailyReminder}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  audioManager.playMilestoneChime();
                  onCompleteOnboarding();
                }}
                className="hig-press"
                style={{
                  flexShrink: 0,
                  width: '100%',
                  minHeight: 47,
                  borderRadius: 14,
                  border: '1px solid rgba(132, 169, 140, 0.55)',
                  background: 'rgba(132, 169, 140, 0.28)',
                  color: 'var(--lg-accent-label)',
                  fontSize: 15,
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Enter My Library
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
