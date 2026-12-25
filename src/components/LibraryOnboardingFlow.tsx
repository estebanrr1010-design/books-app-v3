import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { audioManager } from '../audio/SoundSystem';
import {
  lookupBookByIsbn,
  searchBooksByQuery,
  type ResolvedBookData
} from '../books/bookUtils';
import type { OnboardingCameraStage } from '../scene/LibraryEnvironment';
import {
  AppLogoBadge,
  HigSwitch,
  IconBell,
  IconBookOpen,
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
    const isAltOrWebView =
      /CriOS|FxiOS|EdgiOS|OPiOS|FBAN|FBAV|Instagram|Line|Twitter|MicroMessenger/i.test(ua);
    return isAltOrWebView ? 'ios-other' : 'ios-safari';
  }
  return 'desktop';
}

const SHELF_NAME_PRESETS = [
  'Main Shelf',
  'Nightstand',
  'Currently Reading',
  'Favorites',
  'Classics'
];

interface StarterClassicSpec {
  id: string;
  title: string;
  shortCoverTitle: string;
  author: string;
  isbn: string;
  pageCount: number;
  spineColor: string;
  coverGradEnd: string;
  foilColor: string;
  blurb: string;
}

const STARTER_CLASSICS: StarterClassicSpec[] = [
  {
    id: 'meditations',
    title: 'Meditations',
    shortCoverTitle: 'MEDITATIONS',
    author: 'Marcus Aurelius',
    isbn: '9780812968255',
    pageCount: 256,
    spineColor: '#4e3f30',
    coverGradEnd: '#2b2219',
    foilColor: '#ebd1a3',
    blurb: 'Private Stoic reflections on clarity, stillness, resilience, and living with purpose.'
  },
  {
    id: 'dune',
    title: 'Dune',
    shortCoverTitle: 'DUNE',
    author: 'Frank Herbert',
    isbn: '9780441172719',
    pageCount: 528,
    spineColor: '#8d592e',
    coverGradEnd: '#4a2b13',
    foilColor: '#f6d9ad',
    blurb: 'An epic tale of desert ecology, prophecy, and survival across the sands of Arrakis.'
  },
  {
    id: 'shadow-wind',
    title: 'The Shadow of the Wind',
    shortCoverTitle: 'SHADOW OF THE WIND',
    author: 'Carlos Ruiz Zafón',
    isbn: '9780143034902',
    pageCount: 487,
    spineColor: '#47303d',
    coverGradEnd: '#24171f',
    foilColor: '#edd0bf',
    blurb: 'Inside Barcelona’s Cemetery of Forgotten Books, one mysterious novel changes a boy’s life forever.'
  },
  {
    id: '1984',
    title: '1984',
    shortCoverTitle: '1984',
    author: 'George Orwell',
    isbn: '9780451524935',
    pageCount: 328,
    spineColor: '#6b2824',
    coverGradEnd: '#361311',
    foilColor: '#f2ded8',
    blurb: 'A haunting vision of truth, memory, and quiet rebellion.'
  },
  {
    id: 'pride-prejudice',
    title: 'Pride and Prejudice',
    shortCoverTitle: 'PRIDE & PREJUDICE',
    author: 'Jane Austen',
    isbn: '9780141439518',
    pageCount: 432,
    spineColor: '#2e4a3b',
    coverGradEnd: '#182820',
    foilColor: '#e7d7b1',
    blurb: 'Wit, society, and second impressions in Regency England.'
  }
];

function IconIOSShare({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3v12" />
      <polyline points="8 7 12 3 16 7" />
      <path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8" />
    </svg>
  );
}

function IconIOSAddSquare({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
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
  onCameraStageChange?: (stage: OnboardingCameraStage) => void;
  onLiveDraftShelfName?: (draft: string | null) => void;
  onPullLampChainWithTheme: (chosenTheme: 'dark' | 'light') => void;
  onSaveShelfName: (name: string) => Promise<void> | void;
  onPickStarterOrResolvedBook: (book: ResolvedBookData, dominantColor?: string) => Promise<void>;
  onOpenFullAddBookScanner: () => void;
  onOpenAccountSignIn: () => void;
  onToggleDailyReminder: () => void;
  onChangeDailyReminderTime: (time: string) => void;
  onCompleteOnboarding: () => void;
}

const ORDERED_STEPS: OnboardingStep[] = [
  'homescreen',
  'lighting',
  'shelf-name',
  'first-book',
  'ready'
];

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
  onCameraStageChange,
  onLiveDraftShelfName,
  onPullLampChainWithTheme,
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

  const [step, setStep] = useState<OnboardingStep>(() =>
    !detectStandaloneMode() || isReplay ? 'homescreen' : 'lighting'
  );
  const [transitionDir, setTransitionDir] = useState<'fwd' | 'back'>('fwd');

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

  // Smooth height morphing container driven by ResizeObserver on the active inner stage
  const stageMeasureRef = useRef<HTMLDivElement>(null);
  const [morphHeight, setMorphHeight] = useState<number | null>(null);

  const wasPlacingRef = useRef(false);
  const booksBaselineRef = useRef(booksCount);
  const swipeStartRef = useRef<{ x: number; y: number; inCarousel: boolean } | null>(null);

  const navigateToStep = useCallback(
    (nextStep: OnboardingStep) => {
      onSessionInteract?.();
      const curIdx = ORDERED_STEPS.indexOf(step);
      const nextIdx = ORDERED_STEPS.indexOf(nextStep);
      setTransitionDir(nextIdx >= curIdx ? 'fwd' : 'back');
      setStep(nextStep);
    },
    [step, onSessionInteract]
  );

  // Sync live 3D camera choreography stage to App.tsx
  useEffect(() => {
    if (!isOpen) {
      onCameraStageChange?.(null);
      onLiveDraftShelfName?.(null);
      return;
    }
    let camStage: OnboardingCameraStage = 'homescreen';
    if (step === 'homescreen') {
      camStage = 'homescreen';
    } else if (step === 'lighting') {
      camStage = isStudyLit ? 'lamp-lit' : 'lamp-unlit';
    } else if (step === 'shelf-name') {
      camStage = 'shelf-name';
    } else if (step === 'first-book') {
      camStage = 'first-book';
    } else if (step === 'ready') {
      camStage = 'ready';
    }
    onCameraStageChange?.(camStage);
  }, [isOpen, step, isStudyLit, onCameraStageChange, onLiveDraftShelfName]);

  // Live-engrave the 3D brushed-brass shelf plaque while editing shelfNameDraft
  useEffect(() => {
    if (!isOpen) return;
    if (step === 'shelf-name' || editedShelfName !== null) {
      onLiveDraftShelfName?.(shelfNameDraft.trim() || 'Main Shelf');
    }
  }, [isOpen, step, shelfNameDraft, editedShelfName, onLiveDraftShelfName]);

  // Measure active stage content height for seamless Dynamic-Island-style Liquid Glass morphing
  const hasSearchMessage = Boolean(searchMessage);
  useLayoutEffect(() => {
    if (!isOpen) return;
    const el = stageMeasureRef.current;
    if (!el) return;
    const syncH = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 20) setMorphHeight((prev) => (prev === h ? prev : h));
    };
    syncH();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncH);
    ro.observe(el);
    return () => ro.disconnect();
  }, [
    isOpen,
    step,
    isStudyLit,
    isStandalone,
    searchResults.length,
    hasSearchMessage,
    isHoldingPlacingBook
  ]);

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
        navigateToStep('lighting');
      }
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    mq?.addEventListener?.('change', onDisplayChange);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      mq?.removeEventListener?.('change', onDisplayChange);
    };
  }, [isOpen, step, isReplay, navigateToStep]);

  // Auto-advance smoothly from 'first-book' -> 'ready' the moment Book #1 lands on the 3D shelf
  useEffect(() => {
    if (!isOpen) return;
    if (step === 'first-book') {
      if (isHoldingPlacingBook && !wasPlacingRef.current) {
        wasPlacingRef.current = true;
      } else if (!isHoldingPlacingBook && wasPlacingRef.current) {
        wasPlacingRef.current = false;
        if (booksCount > booksBaselineRef.current) {
          audioManager.playMilestoneChime();
          setTransitionDir('fwd');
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
    onSessionInteract?.();
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        window.__SHELF_INSTALL_PROMPT__ = null;
        setDeferredPrompt(null);
        navigateToStep('lighting');
      }
    } catch {
      // ignore
    }
  }, [deferredPrompt, navigateToStep, onSessionInteract]);

  const handleCopyCanonicalLink = useCallback(async () => {
    audioManager.playButtonHum();
    const cleanUrl = `${window.location.origin}${window.location.pathname}`;
    try {
      await navigator.clipboard.writeText(cleanUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      // ignore
    }
  }, []);

  const handleBookLookup = useCallback(async () => {
    const trimmed = bookSearchInput.trim();
    if (!trimmed) return;
    audioManager.playButtonHum();
    onSessionInteract?.();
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
          setSearchMessage('Edition not found — try a title or tap a volume below.');
        }
      } else {
        const list = await searchBooksByQuery(trimmed);
        setSearchResults(list.slice(0, 6));
        if (list.length === 0) {
          setSearchMessage('No matches — try another title or tap a volume below.');
        }
      }
    } catch {
      setSearchMessage('Offline — tap any starter volume below.');
    } finally {
      setIsSearchingBooks(false);
    }
  }, [bookSearchInput, onSessionInteract]);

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

  // When holding/gliding Book #1 onto the 3D wooden shelf, smoothly tuck the vessel out of sight
  // without unmounting so it glides right back up for Act V the moment the book lands!
  const isTuckedFor3DPlacement = step === 'first-book' && isHoldingPlacingBook;
  const activeStepIndex = ORDERED_STEPS.indexOf(step);
  const stageAnimKey = `${step}-${step === 'lighting' ? (isStudyLit ? 'lit' : 'unlit') : 's'}`;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 165,
        // Keep upper 3D canvas 100% interactive so users can directly pull the 3D brass lamp chain!
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-end',
        padding: isMobile
          ? 'calc(env(safe-area-inset-top, 0px) + 12px) 12px calc(env(safe-area-inset-bottom, 16px) + 12px)'
          : '24px 24px 26px',
        boxSizing: 'border-box',
        background:
          step === 'homescreen'
            ? isLight
              ? 'linear-gradient(180deg, rgba(36, 28, 20, 0.04) 0%, rgba(36, 28, 20, 0.22) 100%)'
              : 'linear-gradient(180deg, rgba(6, 5, 4, 0.08) 0%, rgba(6, 5, 4, 0.56) 100%)'
            : 'linear-gradient(180deg, rgba(0, 0, 0, 0) 48%, rgba(0, 0, 0, 0.28) 100%)',
        transition: 'background 0.45s ease'
      }}
    >
      {/* ONE Persistent Shape-Shifting Liquid Glass Vessel */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          e.stopPropagation();
          const t = e.touches[0];
          const targetEl = e.target as HTMLElement | null;
          if (!t) return;
          swipeStartRef.current = {
            x: t.clientX,
            y: t.clientY,
            inCarousel: Boolean(targetEl?.closest?.('[data-ob-carousel="1"], input'))
          };
        }}
        onTouchEnd={(e) => {
          const start = swipeStartRef.current;
          swipeStartRef.current = null;
          if (!start || start.inCarousel) return;
          const t = e.changedTouches[0];
          if (!t) return;
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            if (dx < 0 && activeStepIndex < ORDERED_STEPS.length - 1) {
              audioManager.playButtonHum();
              if (activeStepIndex === 1 && !isStudyLit) {
                onPullLampChainWithTheme(theme);
              }
              if (step === 'shelf-name') {
                void onSaveShelfName(shelfNameDraft.trim() || 'Main Shelf');
              }
              navigateToStep(ORDERED_STEPS[activeStepIndex + 1]);
            } else if (dx > 0 && activeStepIndex > 0) {
              audioManager.playButtonHum();
              navigateToStep(ORDERED_STEPS[activeStepIndex - 1]);
            }
          }
        }}
        style={{
          pointerEvents: isTuckedFor3DPlacement ? 'none' : 'auto',
          width: '100%',
          maxWidth: 382,
          maxHeight:
            'calc(var(--app-height, 100dvh) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 26px)',
          overflow: 'hidden',
          background: 'var(--lg-glass-thick)',
          backdropFilter: 'var(--lg-backdrop-strong)',
          WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
          border: uiPillBorder,
          borderRadius: 28,
          boxShadow: 'var(--lg-shadow-float)',
          color: 'var(--lg-label)',
          display: 'flex',
          flexDirection: 'column',
          opacity: isTuckedFor3DPlacement ? 0 : 1,
          transform: isTuckedFor3DPlacement
            ? 'translate3d(0, 36px, 0) scale3d(0.95, 0.95, 1)'
            : 'translate3d(0, 0, 0) scale3d(1, 1, 1)',
          transition:
            'opacity 0.28s cubic-bezier(0.22, 1, 0.36, 1), transform 0.36s cubic-bezier(0.22, 1, 0.36, 1)',
          backfaceVisibility: 'hidden',
          WebkitBackfaceVisibility: 'hidden'
        }}
      >
        {/* Persistent Top Whisper Header: Morphing Step Pills + Skip */}
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '11px 15px 8px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {ORDERED_STEPS.map((st, idx) => {
              const isCurrent = idx === activeStepIndex;
              const isPast = idx < activeStepIndex;
              return (
                <button
                  key={st}
                  type="button"
                  aria-label={`Step ${idx + 1}`}
                  onClick={() => {
                    audioManager.playButtonHum();
                    if (idx >= 2 && !isStudyLit) {
                      onPullLampChainWithTheme(theme);
                    }
                    navigateToStep(st);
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
                      width: isCurrent ? 22 : 6,
                      height: 6,
                      borderRadius: 999,
                      background: isCurrent
                        ? 'var(--lg-accent-label)'
                        : isPast
                        ? 'rgba(132, 169, 140, 0.52)'
                        : 'rgba(var(--lg-ink), 0.2)',
                      transition: 'width 0.3s var(--lg-spring), background-color 0.22s ease'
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
              if (!isStudyLit) onPullLampChainWithTheme(theme);
              onCompleteOnboarding();
            }}
            className="hig-press"
            style={{
              minHeight: 28,
              minWidth: 48,
              padding: '0 10px',
              borderRadius: 999,
              border: '1px solid rgba(var(--lg-ink), 0.11)',
              background: 'rgba(var(--lg-ink), 0.05)',
              color: 'var(--lg-label-2)',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            Skip
          </button>
        </div>

        {/* Fluid Height-Morphing Stage Viewport */}
        <div
          style={{
            height: morphHeight !== null ? `${morphHeight}px` : 'auto',
            maxHeight:
              'calc(var(--app-height, 100dvh) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 82px)',
            transition: 'height 0.36s cubic-bezier(0.22, 1, 0.36, 1)',
            overflowY: 'auto',
            overflowX: 'hidden',
            WebkitOverflowScrolling: 'touch'
          }}
          className="ob-carousel-scroll"
        >
          <div
            key={stageAnimKey}
            ref={stageMeasureRef}
            className={transitionDir === 'back' ? 'ob-stage-back' : 'ob-stage-fwd'}
            style={{
              padding: isMobile ? '4px 16px 16px' : '6px 20px 18px',
              display: 'flex',
              flexDirection: 'column',
              gap: 11
            }}
          >
            {/* =============================================================
                ACT I: LIVING "HOME SCREEN DOCK DROP" MICRO-CINEMA
                ============================================================= */}
            {step === 'homescreen' && (
              <>
                {/* Pure-GPU Animated Share -> Home Screen Dock Micro-Stage */}
                <div
                  aria-hidden="true"
                  style={{
                    position: 'relative',
                    height: 68,
                    borderRadius: 18,
                    background: isLight
                      ? 'linear-gradient(135deg, rgba(40,32,24,0.05) 0%, rgba(132,169,140,0.12) 100%)'
                      : 'linear-gradient(135deg, rgba(255,248,240,0.04) 0%, rgba(132,169,140,0.13) 100%)',
                    border: '1px solid rgba(var(--lg-ink), 0.09)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden'
                  }}
                >
                  {/* Left: Safari Share Portal */}
                  <div
                    className="ob-share-pulse"
                    style={{
                      position: 'absolute',
                      left: 'calc(50% - 96px)',
                      width: 36,
                      height: 36,
                      borderRadius: 11,
                      background: 'rgba(132, 169, 140, 0.18)',
                      border: '1px solid rgba(132, 169, 140, 0.4)',
                      color: 'var(--lg-accent-label)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <IconIOSShare size={16} />
                  </div>

                  {/* Dotted Flight Arc Hint */}
                  <svg
                    width="88"
                    height="28"
                    viewBox="0 0 88 28"
                    fill="none"
                    style={{ opacity: 0.35, transform: 'translateX(-8px)' }}
                  >
                    <path
                      d="M4 22 Q44 -4 84 22"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeDasharray="3 4"
                      strokeLinecap="round"
                    />
                  </svg>

                  {/* Right: Miniature iPhone Home Screen Dock */}
                  <div
                    style={{
                      position: 'absolute',
                      left: 'calc(50% + 14px)',
                      padding: '5px 8px',
                      borderRadius: 14,
                      background: 'rgba(var(--lg-ink), 0.07)',
                      border: '1px solid rgba(var(--lg-ink), 0.13)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6
                    }}
                  >
                    <span
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 6,
                        background: 'rgba(var(--lg-ink), 0.1)'
                      }}
                    />
                    <span
                      className="ob-dock-glow"
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 7,
                        border: '1.5px dashed rgba(132, 169, 140, 0.55)',
                        background: 'rgba(132, 169, 140, 0.14)'
                      }}
                    />
                    <span
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 6,
                        background: 'rgba(var(--lg-ink), 0.1)'
                      }}
                    />
                  </div>

                  {/* Flying 3D Beveled Shelf App Icon */}
                  <div
                    className="ob-icon-flight"
                    style={{
                      position: 'absolute',
                      left: 'calc(50% - 14px)',
                      top: 'calc(50% - 14px)',
                      pointerEvents: 'none'
                    }}
                  >
                    <AppLogoBadge size={28} isLight={isLight} />
                  </div>
                </div>

                <div>
                  <div
                    style={{
                      fontSize: 18,
                      fontWeight: 700,
                      letterSpacing: '-0.018em',
                      lineHeight: 1.2
                    }}
                  >
                    {isStandalone ? 'Installed on Home Screen' : 'Pin Shelf to Your Home Screen'}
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
                      ? 'Edge-to-edge 3D immersion, permanent storage & reading nudges are active.'
                      : 'Add Shelf first so your library opens edge-to-edge & reading nudges work.'}
                  </div>
                </div>

                {!isStandalone && (hostPlatform === 'ios-safari' || hostPlatform === 'ios-other') && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {hostPlatform === 'ios-other' && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '7px 10px',
                          borderRadius: 11,
                          background: 'rgba(227, 168, 97, 0.13)',
                          border: '1px solid rgba(227, 168, 97, 0.3)',
                          fontSize: 11.5,
                          color: 'var(--lg-warm-label)'
                        }}
                      >
                        <span>Open in Safari first on iPhone</span>
                        <button
                          type="button"
                          onClick={() => void handleCopyCanonicalLink()}
                          className="hig-press"
                          style={{
                            height: 26,
                            padding: '0 9px',
                            borderRadius: 999,
                            border: '1px solid rgba(227, 168, 97, 0.42)',
                            background: 'rgba(227, 168, 97, 0.18)',
                            color: 'var(--lg-warm-label)',
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                        >
                          {copiedLink ? '✓ Copied' : 'Copy Link'}
                        </button>
                      </div>
                    )}

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr 1fr',
                        gap: 6
                      }}
                    >
                      <div
                        style={{
                          padding: '8px 7px',
                          borderRadius: 13,
                          background: 'rgba(var(--lg-ink), 0.045)',
                          border: '1px solid rgba(var(--lg-ink), 0.09)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          textAlign: 'center',
                          gap: 5
                        }}
                      >
                        <span style={{ color: 'var(--lg-accent-label)', display: 'inline-flex' }}>
                          <IconIOSShare size={16} />
                        </span>
                        <span style={{ fontSize: 11.5, fontWeight: 600, lineHeight: 1.22 }}>
                          1. Share
                        </span>
                      </div>

                      <div
                        style={{
                          padding: '8px 7px',
                          borderRadius: 13,
                          background: 'rgba(var(--lg-ink), 0.045)',
                          border: '1px solid rgba(var(--lg-ink), 0.09)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          textAlign: 'center',
                          gap: 5
                        }}
                      >
                        <span style={{ color: 'var(--lg-accent-label)', display: 'inline-flex' }}>
                          <IconIOSAddSquare size={16} />
                        </span>
                        <span style={{ fontSize: 11.5, fontWeight: 600, lineHeight: 1.22 }}>
                          2. Add to Home
                        </span>
                      </div>

                      <div
                        style={{
                          padding: '8px 7px',
                          borderRadius: 13,
                          background: 'rgba(var(--lg-ink), 0.045)',
                          border: '1px solid rgba(var(--lg-ink), 0.09)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          textAlign: 'center',
                          gap: 5
                        }}
                      >
                        <AppLogoBadge size={17} isLight={isLight} />
                        <span style={{ fontSize: 11.5, fontWeight: 600, lineHeight: 1.22 }}>
                          3. Open Icon
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {!isStandalone &&
                  hostPlatform !== 'ios-safari' &&
                  hostPlatform !== 'ios-other' &&
                  (deferredPrompt ? (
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
                        fontSize: 13.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 7
                      }}
                    >
                      <IconIOSAddSquare size={16} />
                      <span>Install Shelf to Home Screen</span>
                    </button>
                  ) : (
                    <div
                      style={{
                        padding: '9px 11px',
                        borderRadius: 13,
                        background: 'rgba(var(--lg-ink), 0.045)',
                        border: '1px solid rgba(var(--lg-ink), 0.09)',
                        fontSize: 12,
                        lineHeight: 1.35,
                        color: 'var(--lg-label-2)'
                      }}
                    >
                      Open your browser menu <strong style={{ color: 'var(--lg-label)' }}>⋮</strong>{' '}
                      → <strong style={{ color: 'var(--lg-label)' }}>Add to Home Screen</strong> for
                      the full-screen app.
                    </div>
                  ))}

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => {
                      audioManager.playButtonHum();
                      navigateToStep('lighting');
                    }}
                    className="hig-press"
                    style={{
                      flex: 1,
                      minHeight: 44,
                      borderRadius: 14,
                      border: '1px solid rgba(132, 169, 140, 0.48)',
                      background: 'rgba(132, 169, 140, 0.22)',
                      color: 'var(--lg-accent-label)',
                      fontSize: 14,
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    {isStandalone ? 'Step Into Study →' : 'Continue Here →'}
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
                        minHeight: 44,
                        padding: '0 13px',
                        borderRadius: 14,
                        border: '1px solid rgba(var(--lg-ink), 0.14)',
                        background: 'rgba(var(--lg-ink), 0.06)',
                        color: 'var(--lg-label)',
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      Sign In
                    </button>
                  )}
                </div>
              </>
            )}

            {/* =============================================================
                ACT II: PULL THE 3D BRASS LAMP CHAIN -> LIVE MOOD GLIDER
                ============================================================= */}
            {step === 'lighting' && !isStudyLit && (
              <>
                <div>
                  <div
                    style={{
                      fontSize: 18,
                      fontWeight: 700,
                      letterSpacing: '-0.018em',
                      lineHeight: 1.2
                    }}
                  >
                    Wake Your Study
                  </div>
                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--lg-label-2)',
                      marginTop: 3,
                      lineHeight: 1.35
                    }}
                  >
                    Tap the swaying brass lamp chain above—or pull below—to illuminate your shelves.
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => {
                      onSessionInteract?.();
                      onPullLampChainWithTheme(theme);
                    }}
                    className="hig-press"
                    style={{
                      flex: 1,
                      minHeight: 45,
                      borderRadius: 14,
                      border: '1px solid rgba(242, 194, 118, 0.55)',
                      background:
                        'linear-gradient(135deg, rgba(242, 194, 118, 0.26) 0%, rgba(196, 138, 62, 0.22) 100%)',
                      color: 'var(--lg-warm-label)',
                      fontSize: 14,
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8
                    }}
                  >
                    <span>Pull Brass Chain</span>
                  </button>

                  {!isSignedIn && (
                    <button
                      type="button"
                      onClick={() => {
                        onPullLampChainWithTheme(theme);
                        onOpenAccountSignIn();
                      }}
                      className="hig-press"
                      style={{
                        minHeight: 45,
                        padding: '0 13px',
                        borderRadius: 14,
                        border: '1px solid rgba(var(--lg-ink), 0.14)',
                        background: 'rgba(var(--lg-ink), 0.06)',
                        color: 'var(--lg-label)',
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      Sign In
                    </button>
                  )}
                </div>
              </>
            )}

            {step === 'lighting' && isStudyLit && (
              <>
                <div>
                  <div
                    style={{
                      fontSize: 18,
                      fontWeight: 700,
                      letterSpacing: '-0.018em',
                      lineHeight: 1.2
                    }}
                  >
                    Choose Your Atmosphere
                  </div>
                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--lg-label-2)',
                      marginTop: 2,
                      lineHeight: 1.32
                    }}
                  >
                    Glide between walnut candlelight and daylight oak anytime.
                  </div>
                </div>

                {/* 120fps GPU-Sliding Atmosphere Glider */}
                <div
                  role="tablist"
                  aria-label="Library atmosphere"
                  style={{
                    position: 'relative',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    padding: 4,
                    borderRadius: 15,
                    background: 'rgba(var(--lg-ink), 0.07)',
                    border: '1px solid rgba(var(--lg-ink), 0.11)'
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: 4,
                      bottom: 4,
                      left: 4,
                      width: 'calc(50% - 4px)',
                      borderRadius: 11,
                      background:
                        theme === 'light'
                          ? 'rgba(255, 255, 255, 0.9)'
                          : 'rgba(244, 196, 122, 0.22)',
                      border:
                        theme === 'light'
                          ? '1px solid rgba(40, 32, 24, 0.14)'
                          : '1px solid rgba(244, 196, 122, 0.44)',
                      boxShadow: '0 2px 8px rgba(0, 0, 0, 0.14)',
                      transform:
                        theme === 'light'
                          ? 'translate3d(100%, 0, 0)'
                          : 'translate3d(0%, 0, 0)',
                      transition: 'transform 0.28s var(--lg-spring), background-color 0.22s ease',
                      backfaceVisibility: 'hidden',
                      WebkitBackfaceVisibility: 'hidden',
                      pointerEvents: 'none'
                    }}
                  />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={theme === 'dark'}
                    onClick={() => onPullLampChainWithTheme('dark')}
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      minHeight: 38,
                      border: 'none',
                      background: 'transparent',
                      color: theme === 'dark' ? 'var(--lg-warm-label)' : 'var(--lg-label-2)',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Midnight Walnut
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={theme === 'light'}
                    onClick={() => onPullLampChainWithTheme('light')}
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      minHeight: 38,
                      border: 'none',
                      background: 'transparent',
                      color: theme === 'light' ? '#1f5a33' : 'var(--lg-label-2)',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Morning Oak
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    audioManager.playButtonHum();
                    navigateToStep('shelf-name');
                  }}
                  className="hig-press"
                  style={{
                    width: '100%',
                    minHeight: 44,
                    borderRadius: 14,
                    border: '1px solid rgba(132, 169, 140, 0.5)',
                    background: 'rgba(132, 169, 140, 0.24)',
                    color: 'var(--lg-accent-label)',
                    fontSize: 14,
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Engrave Your Shelf →
                </button>
              </>
            )}

            {/* =============================================================
                ACT III: LIVE 3D BRASS NAMEPLATE ENGRAVER
                ============================================================= */}
            {step === 'shelf-name' && (
              <>
                <div>
                  <div
                    style={{
                      fontSize: 18,
                      fontWeight: 700,
                      letterSpacing: '-0.018em',
                      lineHeight: 1.2
                    }}
                  >
                    Engrave the Brass Plaque
                  </div>
                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--lg-label-2)',
                      marginTop: 2,
                      lineHeight: 1.32
                    }}
                  >
                    Watch the brass plate on your wooden shelf update live as you type.
                  </div>
                </div>

                <input
                  type="text"
                  aria-label="Shelf plaque title"
                  maxLength={24}
                  placeholder="e.g. Nightstand, Main Shelf…"
                  value={shelfNameDraft}
                  onChange={(e) => {
                    onSessionInteract?.();
                    setEditedShelfName(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      audioManager.playButtonHum();
                      void onSaveShelfName(shelfNameDraft.trim() || 'Main Shelf');
                      navigateToStep('first-book');
                    }
                  }}
                  style={{
                    width: '100%',
                    height: 43,
                    boxSizing: 'border-box',
                    padding: '0 13px',
                    borderRadius: 13,
                    border: '1px solid rgba(223, 180, 106, 0.36)',
                    background: isLight
                      ? 'rgba(255, 255, 255, 0.76)'
                      : 'rgba(var(--lg-ink), 0.07)',
                    color: 'var(--lg-label)',
                    fontSize: 16,
                    fontWeight: 600,
                    outline: 'none'
                  }}
                />

                <div
                  data-ob-carousel="1"
                  className="ob-carousel-scroll"
                  style={{
                    display: 'flex',
                    gap: 6,
                    overflowX: 'auto',
                    paddingBottom: 2
                  }}
                >
                  {SHELF_NAME_PRESETS.map((preset) => {
                    const chosen = shelfNameDraft.trim().toLowerCase() === preset.toLowerCase();
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          audioManager.playSpineTick();
                          onSessionInteract?.();
                          setEditedShelfName(preset);
                        }}
                        className="hig-press"
                        style={{
                          flexShrink: 0,
                          height: 31,
                          padding: '0 11px',
                          borderRadius: 999,
                          border: chosen
                            ? '1px solid rgba(223, 180, 106, 0.55)'
                            : '1px solid rgba(var(--lg-ink), 0.14)',
                          background: chosen
                            ? 'rgba(223, 180, 106, 0.2)'
                            : 'rgba(var(--lg-ink), 0.05)',
                          color: chosen ? 'var(--lg-warm-label)' : 'var(--lg-label-2)',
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
                    void onSaveShelfName(shelfNameDraft.trim() || 'Main Shelf');
                    navigateToStep('first-book');
                  }}
                  className="hig-press"
                  style={{
                    width: '100%',
                    minHeight: 44,
                    borderRadius: 14,
                    border: '1px solid rgba(132, 169, 140, 0.5)',
                    background: 'rgba(132, 169, 140, 0.24)',
                    color: 'var(--lg-accent-label)',
                    fontSize: 14,
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Place Your First Book →
                </button>
              </>
            )}

            {/* =============================================================
                ACT IV: SWIPEABLE 3D-TILTED BOOK SHOWCASE + LIVE SEARCH
                ============================================================= */}
            {step === 'first-book' && (
              <>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                  <div
                    style={{
                      fontSize: 18,
                      fontWeight: 700,
                      letterSpacing: '-0.018em',
                      lineHeight: 1.2
                    }}
                  >
                    Pick a Volume to Place
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      audioManager.playButtonHum();
                      navigateToStep('ready');
                    }}
                    className="hig-press"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--lg-label-2)',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      padding: '2px 4px'
                    }}
                  >
                    {booksCount > 0 ? 'Keep Current →' : 'Later →'}
                  </button>
                </div>

                {/* Compact Pill Search + Barcode Trigger */}
                <div style={{ display: 'flex', gap: 6 }}>
                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: 40,
                      padding: '0 11px',
                      borderRadius: 12,
                      border: '1px solid rgba(var(--lg-ink), 0.15)',
                      background: isLight
                        ? 'rgba(255, 255, 255, 0.74)'
                        : 'rgba(var(--lg-ink), 0.06)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7
                    }}
                  >
                    <span style={{ color: 'var(--lg-label-2)', display: 'inline-flex', flexShrink: 0 }}>
                      <IconSearch size={14} />
                    </span>
                    <input
                      type="search"
                      placeholder="Search any book or ISBN…"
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
                      height: 40,
                      padding: '0 12px',
                      borderRadius: 12,
                      border: '1px solid rgba(132, 169, 140, 0.44)',
                      background: 'rgba(132, 169, 140, 0.2)',
                      color: 'var(--lg-accent-label)',
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: isSearchingBooks || !bookSearchInput.trim() ? 'default' : 'pointer',
                      opacity: !bookSearchInput.trim() ? 0.5 : 1
                    }}
                  >
                    {isSearchingBooks ? '…' : 'Find'}
                  </button>
                  <button
                    type="button"
                    title="Scan Barcode or Custom Book"
                    aria-label="Scan Barcode or Custom Book"
                    onClick={() => {
                      audioManager.playButtonHum();
                      booksBaselineRef.current = booksCount;
                      onOpenFullAddBookScanner();
                    }}
                    className="hig-press"
                    style={{
                      flexShrink: 0,
                      width: 40,
                      height: 40,
                      borderRadius: 12,
                      border: '1px solid rgba(var(--lg-ink), 0.15)',
                      background: 'rgba(var(--lg-ink), 0.06)',
                      color: 'var(--lg-label)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer'
                    }}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    >
                      <path d="M3 5v14M7 5v14M11 5v14M16 5v14M20 5v14" />
                    </svg>
                  </button>
                </div>

                {searchMessage && (
                  <div style={{ fontSize: 11.5, color: 'var(--lg-warm-label)' }}>{searchMessage}</div>
                )}

                {/* Horizontal Swipeable 3D-Tilted Book Showcase */}
                <div
                  data-ob-carousel="1"
                  className="ob-carousel-scroll"
                  style={{
                    display: 'flex',
                    gap: 11,
                    overflowX: 'auto',
                    scrollSnapType: 'x proximity',
                    WebkitOverflowScrolling: 'touch',
                    padding: '4px 2px 6px'
                  }}
                >
                  {searchResults.length > 0
                    ? searchResults.map((res, idx) => (
                        <button
                          key={`${res.isbn || res.title}-${idx}`}
                          type="button"
                          disabled={isSavingBook}
                          onClick={() => void handleChooseSearchResult(res)}
                          className="hig-press"
                          style={{
                            scrollSnapAlign: 'start',
                            flexShrink: 0,
                            width: 108,
                            padding: '8px 7px',
                            borderRadius: 15,
                            border: '1px solid rgba(132, 169, 140, 0.34)',
                            background: 'rgba(132, 169, 140, 0.1)',
                            color: 'var(--lg-label)',
                            cursor: 'pointer',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: 7,
                            textAlign: 'center'
                          }}
                        >
                          <div
                            style={{
                              position: 'relative',
                              width: 66,
                              height: 96,
                              borderRadius: '2px 5px 5px 2px',
                              background: '#3d3028',
                              transform: 'perspective(540px) rotateY(-12deg)',
                              boxShadow: '-4px 6px 12px rgba(0,0,0,0.34), 4px 2px 0 #f2e9d8',
                              overflow: 'hidden'
                            }}
                          >
                            {res.coverUrl ? (
                              <img
                                src={res.coverUrl}
                                alt=""
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            ) : (
                              <div
                                style={{
                                  padding: 6,
                                  fontSize: 9.5,
                                  fontWeight: 700,
                                  color: '#f5e8d0',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  height: '100%'
                                }}
                              >
                                {res.title.slice(0, 26)}
                              </div>
                            )}
                          </div>
                          <div style={{ width: '100%' }}>
                            <div
                              style={{
                                fontSize: 11.5,
                                fontWeight: 700,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis'
                              }}
                            >
                              {res.title}
                            </div>
                            <div
                              style={{
                                fontSize: 10,
                                color: 'var(--lg-accent-label)',
                                fontWeight: 700,
                                marginTop: 1
                              }}
                            >
                              Tap to Place →
                            </div>
                          </div>
                        </button>
                      ))
                    : STARTER_CLASSICS.map((classic) => (
                        <button
                          key={classic.id}
                          type="button"
                          disabled={isSavingBook}
                          onClick={() => void handleChooseStarterClassic(classic)}
                          className="hig-press"
                          style={{
                            scrollSnapAlign: 'start',
                            flexShrink: 0,
                            width: 106,
                            padding: '9px 7px 8px',
                            borderRadius: 16,
                            border: '1px solid rgba(var(--lg-ink), 0.11)',
                            background: 'rgba(var(--lg-ink), 0.045)',
                            color: 'var(--lg-label)',
                            cursor: 'pointer',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: 7,
                            textAlign: 'center'
                          }}
                        >
                          {/* Miniature 3D Clothbound Foil Volume */}
                          <div
                            style={{
                              position: 'relative',
                              width: 66,
                              height: 96,
                              borderRadius: '2px 6px 6px 2px',
                              background: `linear-gradient(155deg, ${classic.spineColor} 0%, ${classic.coverGradEnd} 100%)`,
                              border: `1px solid ${classic.foilColor}44`,
                              transform: 'perspective(540px) rotateY(-13deg)',
                              boxShadow: '-4px 7px 14px rgba(0,0,0,0.36), 5px 2px 0 #efe5d2, 6px 3px 6px rgba(0,0,0,0.22)',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '9px 6px 7px',
                              boxSizing: 'border-box',
                              overflow: 'hidden'
                            }}
                          >
                            <div
                              style={{
                                position: 'absolute',
                                inset: '0 auto 0 0',
                                width: 7,
                                background:
                                  'linear-gradient(90deg, rgba(0,0,0,0.4) 0%, rgba(255,255,255,0.18) 55%, transparent 100%)'
                              }}
                            />
                            <span
                              style={{
                                fontFamily: 'var(--font-serif)',
                                fontSize: classic.shortCoverTitle.length > 9 ? 7.1 : 8.5,
                                fontWeight: 700,
                                letterSpacing:
                                  classic.shortCoverTitle.length > 9 ? '0.02em' : '0.06em',
                                lineHeight: 1.25,
                                color: classic.foilColor,
                                textAlign: 'center',
                                paddingLeft: 4
                              }}
                            >
                              {classic.shortCoverTitle}
                            </span>
                            <span
                              style={{
                                width: 18,
                                height: 1,
                                background: `${classic.foilColor}66`
                              }}
                            />
                            <span
                              style={{
                                fontSize: 7.5,
                                color: `${classic.foilColor}cc`,
                                fontWeight: 500,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                maxWidth: '100%'
                              }}
                            >
                              {classic.author.split(' ').slice(-1)[0]}
                            </span>
                          </div>

                          <div style={{ width: '100%' }}>
                            <div
                              style={{
                                fontSize: 11.5,
                                fontWeight: 700,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis'
                              }}
                            >
                              {classic.title}
                            </div>
                            <div
                              style={{
                                fontSize: 10,
                                color: 'var(--lg-accent-label)',
                                fontWeight: 700,
                                marginTop: 1
                              }}
                            >
                              Hold &amp; Drop →
                            </div>
                          </div>
                        </button>
                      ))}
                </div>
              </>
            )}

            {/* =============================================================
                ACT V: HERO PORTRAIT FINALE OVER YOUR PLACED BOOK
                ============================================================= */}
            {step === 'ready' && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 12,
                      background: 'rgba(132, 169, 140, 0.2)',
                      border: '1px solid rgba(132, 169, 140, 0.42)',
                      color: 'var(--lg-accent-label)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}
                  >
                    <IconSparkles size={17} />
                  </span>
                  <div>
                    <div
                      style={{
                        fontSize: 18,
                        fontWeight: 700,
                        letterSpacing: '-0.018em',
                        lineHeight: 1.2
                      }}
                    >
                      Your Library Awaits
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--lg-label-2)', marginTop: 2 }}>
                      Tap any book for 3D Spotlight, the Fireplace Timer, or Quote Scan.
                    </div>
                  </div>
                </div>

                {/* Compact 3-Pill Visual Capabilities Strip */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr 1fr',
                    gap: 6
                  }}
                >
                  <div
                    style={{
                      padding: '8px 6px',
                      borderRadius: 12,
                      background: 'rgba(var(--lg-ink), 0.045)',
                      border: '1px solid rgba(var(--lg-ink), 0.09)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      textAlign: 'center'
                    }}
                  >
                    <IconShelf3D size={15} />
                    <span style={{ fontSize: 11, fontWeight: 600 }}>3D Spotlight</span>
                  </div>

                  <div
                    style={{
                      padding: '8px 6px',
                      borderRadius: 12,
                      background: 'rgba(227, 168, 97, 0.1)',
                      border: '1px solid rgba(227, 168, 97, 0.24)',
                      color: 'var(--lg-warm-label)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      textAlign: 'center'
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
                    >
                      <circle cx="12" cy="13" r="8" />
                      <polyline points="12 9 12 13 14.8 14.8" />
                      <line x1="10" y1="2" x2="14" y2="2" />
                    </svg>
                    <span style={{ fontSize: 11, fontWeight: 600 }}>Fire Timer</span>
                  </div>

                  <div
                    style={{
                      padding: '8px 6px',
                      borderRadius: 12,
                      background: 'rgba(132, 169, 140, 0.12)',
                      border: '1px solid rgba(132, 169, 140, 0.26)',
                      color: 'var(--lg-accent-label)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      textAlign: 'center'
                    }}
                  >
                    <IconBookOpen size={15} />
                    <span style={{ fontSize: 11, fontWeight: 600 }}>Streaks</span>
                  </div>
                </div>

                {/* Optional Daily Reading Nudge Row */}
                <div
                  style={{
                    padding: '7px 10px',
                    borderRadius: 13,
                    background: 'rgba(var(--lg-ink), 0.045)',
                    border: '1px solid rgba(var(--lg-ink), 0.09)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <span style={{ color: 'var(--lg-accent-label)', display: 'inline-flex' }}>
                      <IconBell size={14} />
                    </span>
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>Daily Reading Nudge</span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="time"
                      aria-label="Daily reminder time"
                      value={dailyReminderTime}
                      onChange={(e) => {
                        if (e.target.value) onChangeDailyReminderTime(e.target.value);
                      }}
                      style={{
                        height: 31,
                        padding: '0 6px',
                        borderRadius: 8,
                        border: '1px solid rgba(var(--lg-ink), 0.14)',
                        background: 'rgba(var(--lg-ink), 0.06)',
                        color: 'var(--lg-label)',
                        fontSize: 12,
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
                    audioManager.playButtonHum();
                    onCompleteOnboarding();
                  }}
                  className="hig-press"
                  style={{
                    width: '100%',
                    minHeight: 45,
                    borderRadius: 14,
                    border: '1px solid rgba(132, 169, 140, 0.55)',
                    background: 'rgba(132, 169, 140, 0.28)',
                    color: 'var(--lg-accent-label)',
                    fontSize: 14.5,
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Begin Exploring
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
