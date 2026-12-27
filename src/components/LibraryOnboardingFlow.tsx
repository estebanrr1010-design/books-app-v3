import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { audioManager } from '../audio/SoundSystem';
import {
  lookupBookByIsbn,
  searchBooksByQuery,
  upgradeBookCoverUrl,
  type ResolvedBookData
} from '../books/bookUtils';
import type { LampPullPhase, OnboardingCameraStage } from '../scene/LibraryEnvironment';
import { persistentCoverTexCache } from '../scene/pbrAssets';
import {
  AppLogoBadge,
  HigSwitch,
  IconBell,
  IconSearch,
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
  | 'second-book'
  | 'browse-tour'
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
  coverUrl: string;
  pageCount: number;
  spineColor: string;
  coverGradEnd: string;
  foilColor: string;
  blurb: string;
}

// Verified direct Archive / OpenLibrary CDN large cover URLs (zero redirect hops, CORS-enabled)
const STARTER_CLASSICS: StarterClassicSpec[] = [
  {
    id: 'meditations',
    title: 'Meditations',
    shortCoverTitle: 'MEDITATIONS',
    author: 'Marcus Aurelius',
    isbn: '9780812968255',
    coverUrl: 'https://covers.openlibrary.org/b/id/15274997-L.jpg',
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
    coverUrl: 'https://covers.openlibrary.org/b/id/15110282-L.jpg',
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
    coverUrl: 'https://covers.openlibrary.org/b/id/10107706-L.jpg',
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
    coverUrl: 'https://covers.openlibrary.org/b/id/15286255-L.jpg',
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
    coverUrl: 'https://covers.openlibrary.org/b/id/12645114-L.jpg',
    pageCount: 432,
    spineColor: '#2e4a3b',
    coverGradEnd: '#182820',
    foilColor: '#e7d7b1',
    blurb: 'Wit, society, and second impressions in Regency England.'
  }
];

interface PreloadedCoverEntry {
  displaySrc: string;
  dataUrl: string;
  isRealPublisherCover: boolean;
}

const starterCoverMemoryCache = new Map<string, PreloadedCoverEntry>();
const inFlightCoverPromises = new Map<string, Promise<string | null>>();

function buildCollectorEditionFallbackCover(classic: StarterClassicSpec): PreloadedCoverEntry {
  const existing = starterCoverMemoryCache.get(classic.id);
  if (existing) return existing;

  if (typeof document === 'undefined') {
    return { displaySrc: classic.coverUrl, dataUrl: '', isRealPublisherCover: false };
  }

  const cv = document.createElement('canvas');
  cv.width = 480;
  cv.height = 720;
  const ctx = cv.getContext('2d');
  if (!ctx) {
    return { displaySrc: classic.coverUrl, dataUrl: '', isRealPublisherCover: false };
  }

  // Rich clothbound collector's edition cover so even offline/blocked networks display crisp artwork
  const grad = ctx.createLinearGradient(0, 0, 480, 720);
  grad.addColorStop(0, classic.spineColor);
  grad.addColorStop(1, classic.coverGradEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 480, 720);

  // Subtle linen cloth weave
  ctx.fillStyle = 'rgba(255, 248, 236, 0.025)';
  for (let y = 0; y < 720; y += 6) {
    ctx.fillRect(0, y, 480, 2);
  }

  // Spine hinge crease
  const hinge = ctx.createLinearGradient(0, 0, 34, 0);
  hinge.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
  hinge.addColorStop(0.55, 'rgba(255, 255, 255, 0.12)');
  hinge.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = hinge;
  ctx.fillRect(0, 0, 34, 720);

  // Double gilt foil border frame
  ctx.strokeStyle = classic.foilColor;
  ctx.globalAlpha = 0.65;
  ctx.lineWidth = 3;
  ctx.strokeRect(38, 38, 408, 644);
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(48, 48, 388, 624);

  // Center gilt medallion motif
  ctx.globalAlpha = 0.42;
  ctx.beginPath();
  ctx.arc(242, 360, 56, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(242, 360, 44, 0, Math.PI * 2);
  ctx.stroke();

  // Title typography
  ctx.globalAlpha = 1;
  ctx.fillStyle = classic.foilColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const words = classic.shortCoverTitle.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (test.length > 12 && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);

  const titleFontPx = lines.some((l) => l.length > 10) ? 38 : 46;
  ctx.font = `700 ${titleFontPx}px Georgia, "Times New Roman", serif`;
  const startY = 175 - ((lines.length - 1) * (titleFontPx + 10)) / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, 244, startY + idx * (titleFontPx + 10), 356);
  });

  // Author footer
  ctx.globalAlpha = 0.88;
  ctx.font = '600 23px Georgia, "Times New Roman", serif';
  ctx.fillText(classic.author.toUpperCase(), 244, 592, 350);

  const dataUrl = cv.toDataURL('image/jpeg', 0.88);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  if (!persistentCoverTexCache.has(classic.coverUrl)) {
    persistentCoverTexCache.set(classic.coverUrl, tex);
  }
  persistentCoverTexCache.set(dataUrl, tex);

  const entry: PreloadedCoverEntry = {
    displaySrc: dataUrl,
    dataUrl,
    isRealPublisherCover: false
  };
  starterCoverMemoryCache.set(classic.id, entry);
  return entry;
}

function preloadAndCacheCoverUrl(rawUrl: string): Promise<string | null> {
  if (!rawUrl || typeof window === 'undefined') return Promise.resolve(null);
  const upgraded = upgradeBookCoverUrl(rawUrl);
  const existingPromise = inFlightCoverPromises.get(upgraded);
  if (existingPromise) return existingPromise;

  const p = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    const finishWithImage = () => {
      if (img.naturalWidth <= 8 || img.naturalHeight <= 8) {
        resolve(null);
        return;
      }
      try {
        const maxW = 520;
        const scale = Math.min(1, maxW / img.naturalWidth);
        const w = Math.max(16, Math.round(img.naturalWidth * scale));
        const h = Math.max(16, Math.round(img.naturalHeight * scale));
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const ctx = cv.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = cv.toDataURL('image/jpeg', 0.88);

        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;

        persistentCoverTexCache.set(rawUrl, tex);
        persistentCoverTexCache.set(upgraded, tex);
        persistentCoverTexCache.set(dataUrl, tex);
        resolve(dataUrl);
      } catch {
        // Even if CORS blocks canvas readback on a third-party search cover, cache texture directly
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        persistentCoverTexCache.set(rawUrl, tex);
        persistentCoverTexCache.set(upgraded, tex);
        resolve(upgraded);
      }
    };

    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(finishWithImage).catch(finishWithImage);
      } else {
        finishWithImage();
      }
    };
    img.onerror = () => resolve(null);
    img.src = upgraded;
  });

  inFlightCoverPromises.set(upgraded, p);
  return p;
}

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
  placementConfirmedNonce: number;
  isStudyLit: boolean;
  lampPullPhase?: LampPullPhase;
  isBrowseMode: boolean;
  activeBrowseIndex: number;
  browseFloat?: number;
  browsedBookTitle: string;
  dailyReminderEnabled: boolean;
  dailyReminderTime: string;
  isSignedIn: boolean;
  signedInDisplayName?: string;
  onSessionInteract?: () => void;
  onCameraStageChange?: (stage: OnboardingCameraStage) => void;
  onLiveDraftShelfName?: (draft: string | null) => void;
  onRequestPlacementMode: (mode: 'glide' | 'dpad') => void;
  onSetBrowseMode: (active: boolean) => void;
  onPullLampChainWithTheme: (chosenTheme: 'dark' | 'light') => void;
  onSaveShelfName: (name: string) => Promise<void> | void;
  onPickStarterOrResolvedBook: (book: ResolvedBookData, dominantColor?: string) => Promise<void>;
  onOpenFullAddBookScanner: () => void;
  onOpenAccountSignIn: () => void;
  onOpenAccountSignUp: () => void;
  onToggleDailyReminder: () => void;
  onChangeDailyReminderTime: (time: string) => void;
  onCompleteOnboarding: () => void;
}

const ORDERED_STEPS: OnboardingStep[] = [
  'homescreen',
  'lighting',
  'shelf-name',
  'first-book',
  'second-book',
  'browse-tour',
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
  placementConfirmedNonce,
  isStudyLit,
  lampPullPhase = 'idle',
  isBrowseMode,
  activeBrowseIndex,
  browseFloat,
  browsedBookTitle,
  dailyReminderEnabled,
  dailyReminderTime,
  isSignedIn,
  signedInDisplayName,
  onSessionInteract,
  onCameraStageChange,
  onLiveDraftShelfName,
  onRequestPlacementMode,
  onSetBrowseMode,
  onPullLampChainWithTheme,
  onSaveShelfName,
  onPickStarterOrResolvedBook,
  onOpenFullAddBookScanner,
  onOpenAccountSignIn,
  onOpenAccountSignUp,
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

  // Two-stage unhurried theatrical lighting reveal after releasing the fully-pulled 3D brass chain:
  // 0.00s..1.25s: camera lingers on the brass lamp ('lamp-igniting') as the filament warms ember -> gold
  // 1.25s..3.95s: slow sweeping crane pullback ('lamp-lit') as warm light cascades down every shelf bay
  // 3.95s: morph bottom glass whisper into Choose Your Atmosphere
  const [cranePullbackStarted, setCranePullbackStarted] = useState<boolean>(() => isStudyLit);
  const [litAtmosphereUnlocked, setLitAtmosphereUnlocked] = useState<boolean>(() => isStudyLit);

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => (typeof window !== 'undefined' ? window.__SHELF_INSTALL_PROMPT__ || null : null)
  );
  const [copiedLink, setCopiedLink] = useState(false);

  const [editedShelfName, setEditedShelfName] = useState<string | null>(null);
  const shelfNameDraft = editedShelfName ?? (initialShelfName || 'Main Shelf');

  const [bookSearchInput, setBookSearchInput] = useState('');
  const [searchResults, setSearchResults] = useState<ResolvedBookData[]>([]);
  const [searchCoverDataMap, setSearchCoverDataMap] = useState<Record<string, string>>({});
  const [isSearchingBooks, setIsSearchingBooks] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [isSavingBook, setIsSavingBook] = useState(false);
  const [placedStarterIds, setPlacedStarterIds] = useState<string[]>([]);

  // Preloaded starter covers (synchronous collector fallback + background-decoded real publisher cover DataURLs)
  const [starterCovers, setStarterCovers] = useState<Record<string, PreloadedCoverEntry>>(() => {
    const initial: Record<string, PreloadedCoverEntry> = {};
    for (const c of STARTER_CLASSICS) {
      initial[c.id] = buildCollectorEditionFallbackCover(c);
    }
    return initial;
  });

  // Track when the user tries scrolling across their placed books in Act V ('browse-tour')
  const [hasTriedBrowseScroll, setHasTriedBrowseScroll] = useState(false);
  const initialBrowseIdxRef = useRef<number | null>(null);

  // Smooth height morphing container driven by ResizeObserver on the active inner stage
  const stageMeasureRef = useRef<HTMLDivElement>(null);
  const [morphHeight, setMorphHeight] = useState<number | null>(null);

  // Deterministic placement confirmation tracking (immune to IndexedDB live-query timing & replay book counts!)
  const [armedPlacementNonce, setArmedPlacementNonce] = useState<number | null>(null);
  const [consumedConfirmNonce, setConsumedConfirmNonce] =
    useState<number>(placementConfirmedNonce);
  const pendingStarterIdRef = useRef<string | null>(null);
  const lastChimedConfirmNonceRef = useRef<number>(-1);
  const postPlaceTimerRef = useRef<number | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; inCarousel: boolean } | null>(null);
  const carouselDragRef = useRef<{
    el: HTMLDivElement | null;
    pointerId: number;
    startX: number;
    startScrollLeft: number;
    prevSnap: string;
    moved: boolean;
  }>({
    el: null,
    pointerId: -1,
    startX: 0,
    startScrollLeft: 0,
    prevSnap: '',
    moved: false
  });
  const suppressCarouselClickUntilRef = useRef<number>(0);

  const handleCarouselWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollWidth <= el.clientWidth + 1) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
      e.stopPropagation();
    }
  }, []);

  const handleCarouselPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const el = e.currentTarget;
    carouselDragRef.current = {
      el,
      pointerId: e.pointerId,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      prevSnap: el.style.scrollSnapType || '',
      moved: false
    };
  }, []);

  const handleCarouselPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const st = carouselDragRef.current;
    if (!st.el || st.pointerId !== e.pointerId || e.pointerType !== 'mouse') return;
    const dx = e.clientX - st.startX;
    if (!st.moved && Math.abs(dx) > 5) {
      st.moved = true;
      st.el.style.scrollSnapType = 'none';
      try {
        st.el.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (st.moved) {
      st.el.scrollLeft = st.startScrollLeft - dx;
    }
  }, []);

  const handleCarouselPointerEnd = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const st = carouselDragRef.current;
    if (!st.el || st.pointerId !== e.pointerId) return;
    if (st.moved) {
      suppressCarouselClickUntilRef.current = performance.now() + 180;
      st.el.style.scrollSnapType = st.prevSnap;
    }
    carouselDragRef.current.el = null;
    carouselDragRef.current.pointerId = -1;
    carouselDragRef.current.moved = false;
  }, []);

  const handleCarouselClickCapture = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (performance.now() < suppressCarouselClickUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  // Immediately preload & decode all 5 real OpenLibrary CDN covers into DataURLs + Three.js GPU textures during Act I!
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    for (const classic of STARTER_CLASSICS) {
      const cached = starterCoverMemoryCache.get(classic.id);
      if (cached?.isRealPublisherCover) continue;

      void preloadAndCacheCoverUrl(classic.coverUrl).then((loadedDataUrl) => {
        if (cancelled || !loadedDataUrl) return;
        const upgradedEntry: PreloadedCoverEntry = {
          displaySrc: loadedDataUrl,
          dataUrl: loadedDataUrl,
          isRealPublisherCover: true
        };
        starterCoverMemoryCache.set(classic.id, upgradedEntry);
        setStarterCovers((prev) => ({
          ...prev,
          [classic.id]: upgradedEntry
        }));
      });
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Pace the two-stage cinematic lighting sequence (1.25s filament close-up -> 2.7s cascading crane shot -> Atmosphere card)
  useEffect(() => {
    if (!isOpen || !isStudyLit) return;
    let craneTimer: number | null = null;
    let unlockTimer: number | null = null;
    if (!cranePullbackStarted) {
      craneTimer = window.setTimeout(() => {
        setCranePullbackStarted(true);
      }, 1250);
    }
    if (!litAtmosphereUnlocked) {
      unlockTimer = window.setTimeout(() => {
        setLitAtmosphereUnlocked(true);
      }, 3950);
    }
    return () => {
      if (craneTimer !== null) window.clearTimeout(craneTimer);
      if (unlockTimer !== null) window.clearTimeout(unlockTimer);
    };
  }, [isOpen, isStudyLit, cranePullbackStarted, litAtmosphereUnlocked]);

  const navigateToStep = useCallback(
    (nextStep: OnboardingStep) => {
      if (postPlaceTimerRef.current !== null) {
        window.clearTimeout(postPlaceTimerRef.current);
        postPlaceTimerRef.current = null;
      }
      pendingStarterIdRef.current = null;
      setArmedPlacementNonce(null);
      setConsumedConfirmNonce(placementConfirmedNonce);
      onSessionInteract?.();
      const curIdx = ORDERED_STEPS.indexOf(step);
      const nextIdx = ORDERED_STEPS.indexOf(nextStep);
      setTransitionDir(nextIdx >= curIdx ? 'fwd' : 'back');
      if (nextStep === 'browse-tour') {
        initialBrowseIdxRef.current = null;
        onSetBrowseMode(true);
      } else if (step === 'browse-tour') {
        onSetBrowseMode(false);
      }
      if (nextStep === 'second-book' || nextStep === 'first-book') {
        setSearchResults([]);
        setSearchMessage(null);
        setBookSearchInput('');
      }
      setStep(nextStep);
    },
    [step, placementConfirmedNonce, onSessionInteract, onSetBrowseMode]
  );

  // Sync live 3D camera choreography stage to App.tsx
  const showLitAtmosphere = isStudyLit && litAtmosphereUnlocked;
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
      camStage = !isStudyLit
        ? 'lamp-unlit'
        : cranePullbackStarted
        ? 'lamp-lit'
        : 'lamp-igniting';
    } else if (step === 'shelf-name') {
      camStage = 'shelf-name';
    } else if (step === 'first-book') {
      camStage = 'first-book';
    } else if (step === 'second-book') {
      camStage = 'second-book';
    } else if (step === 'browse-tour') {
      camStage = 'browse-tour';
    } else if (step === 'ready') {
      camStage = 'ready';
    }
    onCameraStageChange?.(camStage);
  }, [
    isOpen,
    step,
    isStudyLit,
    cranePullbackStarted,
    onCameraStageChange,
    onLiveDraftShelfName
  ]);

  // Detect when the user scrolls across their placed books (via 3D shelf swipe, wheel, slider, or ‹ › buttons)
  const effectiveBrowseVal = typeof browseFloat === 'number' ? browseFloat : activeBrowseIndex;
  useEffect(() => {
    if (!isOpen || step !== 'browse-tour' || !isBrowseMode) return;
    if (initialBrowseIdxRef.current === null) {
      initialBrowseIdxRef.current = effectiveBrowseVal;
      return;
    }
    if (
      (Math.abs(effectiveBrowseVal - initialBrowseIdxRef.current) >= 0.12 ||
        activeBrowseIndex !== Math.round(initialBrowseIdxRef.current)) &&
      !hasTriedBrowseScroll
    ) {
      const timer = window.setTimeout(() => {
        setHasTriedBrowseScroll(true);
      }, 30);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, step, isBrowseMode, effectiveBrowseVal, activeBrowseIndex, hasTriedBrowseScroll]);

  // Live-engrave the 3D brushed-brass shelf plaque while editing shelfNameDraft
  useEffect(() => {
    if (!isOpen) return;
    if (step === 'shelf-name' || editedShelfName !== null) {
      onLiveDraftShelfName?.(shelfNameDraft.trim() || 'Main Shelf');
    }
  }, [isOpen, step, shelfNameDraft, editedShelfName, onLiveDraftShelfName]);

  const isBookPlacementStep = step === 'first-book' || step === 'second-book';
  const isWaitingForPostPlaceSettle =
    isBookPlacementStep &&
    armedPlacementNonce !== null &&
    placementConfirmedNonce > armedPlacementNonce &&
    consumedConfirmNonce < placementConfirmedNonce;
  const isTuckedFor3DPlacement =
    isBookPlacementStep && (isHoldingPlacingBook || isWaitingForPostPlaceSettle);

  // Measure active stage content height for seamless Dynamic-Island-style Liquid Glass morphing
  const hasSearchMessage = Boolean(searchMessage);
  useLayoutEffect(() => {
    if (!isOpen || isTuckedFor3DPlacement) return;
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
    showLitAtmosphere,
    lampPullPhase,
    isStandalone,
    isSignedIn,
    searchResults.length,
    hasSearchMessage,
    isTuckedFor3DPlacement,
    hasTriedBrowseScroll,
    isBrowseMode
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

  // Deterministic unhurried auto-advance once Book #1 ('first-book' -> 'second-book') or Book #2 ('second-book' -> 'browse-tour') is confirmed on the shelf!
  useEffect(() => {
    if (!isOpen || !isWaitingForPostPlaceSettle) return;

    if (lastChimedConfirmNonceRef.current !== placementConfirmedNonce) {
      lastChimedConfirmNonceRef.current = placementConfirmedNonce;
      audioManager.playMilestoneChime();
    }

    const targetNext: OnboardingStep =
      step === 'first-book' ? 'second-book' : 'browse-tour';
    const settleDelayMs = step === 'first-book' ? 760 : 840;

    if (postPlaceTimerRef.current !== null) {
      window.clearTimeout(postPlaceTimerRef.current);
    }

    postPlaceTimerRef.current = window.setTimeout(() => {
      postPlaceTimerRef.current = null;
      const confirmedStarter = pendingStarterIdRef.current;
      pendingStarterIdRef.current = null;
      if (confirmedStarter) {
        setPlacedStarterIds((prev) =>
          prev.includes(confirmedStarter) ? prev : [...prev, confirmedStarter]
        );
      }
      setConsumedConfirmNonce(placementConfirmedNonce);
      setArmedPlacementNonce(null);
      setTransitionDir('fwd');
      if (targetNext === 'browse-tour') {
        initialBrowseIdxRef.current = null;
        onSetBrowseMode(true);
      } else {
        setSearchResults([]);
        setSearchMessage(null);
        setBookSearchInput('');
      }
      setStep(targetNext);
    }, settleDelayMs);

    return () => {
      if (postPlaceTimerRef.current !== null) {
        window.clearTimeout(postPlaceTimerRef.current);
        postPlaceTimerRef.current = null;
      }
    };
  }, [isOpen, isWaitingForPostPlaceSettle, placementConfirmedNonce, step, onSetBrowseMode]);

  useEffect(() => {
    return () => {
      if (postPlaceTimerRef.current !== null) {
        window.clearTimeout(postPlaceTimerRef.current);
      }
    };
  }, []);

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

  const prewarmSearchListCovers = useCallback((items: ResolvedBookData[]) => {
    for (const item of items) {
      if (!item.coverUrl) continue;
      const key = item.coverUrl;
      void preloadAndCacheCoverUrl(key).then((dataUrl) => {
        if (!dataUrl) return;
        setSearchCoverDataMap((prev) => (prev[key] ? prev : { ...prev, [key]: dataUrl }));
      });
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
          prewarmSearchListCovers([found]);
        } else {
          setSearchMessage('Edition not found — try a title or tap a volume below.');
        }
      } else {
        const list = await searchBooksByQuery(trimmed);
        const topList = list.slice(0, 6);
        setSearchResults(topList);
        prewarmSearchListCovers(topList);
        if (topList.length === 0) {
          setSearchMessage('No matches — try another title or tap a volume below.');
        }
      }
    } catch {
      setSearchMessage('Offline — tap any preloaded volume below.');
    } finally {
      setIsSearchingBooks(false);
    }
  }, [bookSearchInput, onSessionInteract, prewarmSearchListCovers]);

  const handleChooseStarterClassic = useCallback(
    async (classic: StarterClassicSpec) => {
      if (isSavingBook) return;
      setIsSavingBook(true);
      setArmedPlacementNonce(placementConfirmedNonce);
      pendingStarterIdRef.current = classic.id;

      // Book 1 teaches Hold & Drag ('glide'); Book 2 teaches Clicking Arrows ('dpad')!
      const targetMode = step === 'second-book' ? 'dpad' : 'glide';
      onRequestPlacementMode(targetMode);

      const preloaded = starterCovers[classic.id] || buildCollectorEditionFallbackCover(classic);
      try {
        await onPickStarterOrResolvedBook(
          {
            title: classic.title,
            author: classic.author,
            isbn: classic.isbn,
            coverUrl: classic.coverUrl,
            ...(preloaded.dataUrl ? { coverDataUrl: preloaded.dataUrl } : {}),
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
    [
      isSavingBook,
      placementConfirmedNonce,
      step,
      starterCovers,
      onRequestPlacementMode,
      onPickStarterOrResolvedBook
    ]
  );

  const handleChooseSearchResult = useCallback(
    async (item: ResolvedBookData) => {
      if (isSavingBook) return;
      setIsSavingBook(true);
      setArmedPlacementNonce(placementConfirmedNonce);
      pendingStarterIdRef.current = null;

      const targetMode = step === 'second-book' ? 'dpad' : 'glide';
      onRequestPlacementMode(targetMode);

      const cachedDataUrl = item.coverUrl ? searchCoverDataMap[item.coverUrl] : undefined;
      try {
        await onPickStarterOrResolvedBook({
          ...item,
          ...(cachedDataUrl && cachedDataUrl.startsWith('data:')
            ? { coverDataUrl: cachedDataUrl }
            : {})
        });
      } finally {
        setIsSavingBook(false);
      }
    },
    [
      isSavingBook,
      placementConfirmedNonce,
      step,
      searchCoverDataMap,
      onRequestPlacementMode,
      onPickStarterOrResolvedBook
    ]
  );

  if (!isOpen) return null;

  const isTopDockedForScroller = step === 'browse-tour';
  const activeStepIndex = ORDERED_STEPS.indexOf(step);
  const stageAnimKey = `${step}-${step === 'lighting' ? (showLitAtmosphere ? 'lit' : 'unlit') : 's'}`;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        // Completely remove from hit-testing & iOS UIKit compositor scroll regions during 3D placement!
        zIndex: isTuckedFor3DPlacement ? -1 : 165,
        visibility: isTuckedFor3DPlacement ? 'hidden' : 'visible',
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: isTopDockedForScroller ? 'flex-start' : 'flex-end',
        padding: isMobile
          ? 'calc(env(safe-area-inset-top, 0px) + 12px) 12px calc(env(safe-area-inset-bottom, 16px) + 12px)'
          : '24px 24px 26px',
        boxSizing: 'border-box',
        background:
          step === 'homescreen'
            ? isLight
              ? 'linear-gradient(180deg, rgba(36, 28, 20, 0.04) 0%, rgba(36, 28, 20, 0.22) 100%)'
              : 'linear-gradient(180deg, rgba(6, 5, 4, 0.08) 0%, rgba(6, 5, 4, 0.56) 100%)'
            : isTopDockedForScroller
            ? 'linear-gradient(180deg, rgba(0, 0, 0, 0.22) 0%, rgba(0, 0, 0, 0) 42%)'
            : 'linear-gradient(180deg, rgba(0, 0, 0, 0) 52%, rgba(0, 0, 0, 0.28) 100%)',
        transition: 'background 0.65s ease'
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
          if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.45) {
            if (dx < 0 && activeStepIndex < ORDERED_STEPS.length - 1) {
              // Require physical full pull + release on the 3D brass chain and let the lighting reveal finish
              if (step === 'lighting' && !showLitAtmosphere) return;
              audioManager.playButtonHum();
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
          maxWidth: 386,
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
          display: isTuckedFor3DPlacement ? 'none' : 'flex',
          flexDirection: 'column',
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
            padding: '11px 15px 7px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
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
                      setCranePullbackStarted(true);
                      setLitAtmosphereUnlocked(true);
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
                      width: isCurrent ? 20 : 6,
                      height: 6,
                      borderRadius: 999,
                      background: isCurrent
                        ? 'var(--lg-accent-label)'
                        : isPast
                        ? 'rgba(132, 169, 140, 0.52)'
                        : 'rgba(var(--lg-ink), 0.2)',
                      transition: 'width 0.38s var(--lg-spring), background-color 0.26s ease'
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
              onSetBrowseMode(false);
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
            flex: '0 1 auto',
            minHeight: 0,
            height: morphHeight !== null ? `${morphHeight}px` : 'auto',
            maxHeight:
              'calc(var(--vv-height, var(--app-height, 100dvh)) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 82px)',
            transition: 'height 0.52s cubic-bezier(0.22, 1, 0.36, 1)',
            overflowY: 'auto',
            overflowX: 'hidden',
            touchAction: 'pan-y',
            overscrollBehaviorY: 'contain',
            WebkitOverflowScrolling: 'touch'
          }}
          className="ob-stage-scroll"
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
                ACT II: PHYSICAL 3D BRASS CHAIN PULL -> WARM BLOOM -> MOOD GLIDER
                ============================================================= */}
            {step === 'lighting' && !showLitAtmosphere && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div
                    aria-hidden="true"
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: 14,
                      background:
                        isStudyLit || lampPullPhase === 'armed'
                          ? 'rgba(132, 169, 140, 0.22)'
                          : 'rgba(242, 194, 118, 0.18)',
                      border:
                        isStudyLit || lampPullPhase === 'armed'
                          ? '1px solid rgba(132, 169, 140, 0.48)'
                          : '1px solid rgba(242, 194, 118, 0.46)',
                      color:
                        isStudyLit || lampPullPhase === 'armed'
                          ? 'var(--lg-accent-label)'
                          : 'var(--lg-warm-label)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      transition: 'background-color 0.25s ease, border-color 0.25s ease, color 0.25s ease'
                    }}
                  >
                    {isStudyLit ? (
                      <IconSparkles size={18} />
                    ) : lampPullPhase === 'armed' ? (
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    ) : (
                      <svg
                        className="ob-pull-bob"
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <line x1="12" y1="3" x2="12" y2="15" />
                        <circle cx="12" cy="18" r="2.6" fill="currentColor" />
                        <polyline points="8 13 12 17 16 13" />
                      </svg>
                    )}
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 17.5,
                        fontWeight: 700,
                        letterSpacing: '-0.018em',
                        lineHeight: 1.2
                      }}
                    >
                      {isStudyLit
                        ? 'Illuminating Your Study…'
                        : lampPullPhase === 'armed'
                        ? 'Let Go to Light Your Shelf'
                        : lampPullPhase === 'pulling'
                        ? 'Keep Pulling Down…'
                        : 'Pull Down the Brass Chain'}
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        color: 'var(--lg-label-2)',
                        marginTop: 3,
                        lineHeight: 1.35
                      }}
                    >
                      {isStudyLit
                        ? 'Warm tungsten light is cascading across your shelves.'
                        : lampPullPhase === 'armed'
                        ? 'Switch engaged — release the brass chain to illuminate your study.'
                        : lampPullPhase === 'pulling'
                        ? 'Pull the brass chain all the way down until the switch engages.'
                        : 'Grab the centered brass acorn above, pull it all the way down, and let go.'}
                    </div>
                  </div>
                </div>

                {!isSignedIn && !isStudyLit && lampPullPhase === 'idle' && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setCranePullbackStarted(true);
                        setLitAtmosphereUnlocked(true);
                        onPullLampChainWithTheme(theme);
                        onOpenAccountSignIn();
                      }}
                      className="hig-press"
                      style={{
                        minHeight: 34,
                        padding: '0 12px',
                        borderRadius: 999,
                        border: '1px solid rgba(var(--lg-ink), 0.14)',
                        background: 'rgba(var(--lg-ink), 0.06)',
                        color: 'var(--lg-label-2)',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      Already have an account? Sign In
                    </button>
                  </div>
                )}
              </>
            )}

            {step === 'lighting' && showLitAtmosphere && (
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
                      transition: 'transform 0.36s var(--lg-spring), background-color 0.26s ease',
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
                  onWheel={handleCarouselWheel}
                  onPointerDown={handleCarouselPointerDown}
                  onPointerMove={handleCarouselPointerMove}
                  onPointerUp={handleCarouselPointerEnd}
                  onPointerCancel={handleCarouselPointerEnd}
                  onClickCapture={handleCarouselClickCapture}
                  style={{
                    display: 'flex',
                    gap: 6,
                    overflowX: 'auto',
                    touchAction: 'pan-x',
                    overscrollBehaviorX: 'contain',
                    WebkitOverflowScrolling: 'touch',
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
                  Place Two Starter Books →
                </button>
              </>
            )}

            {/* =============================================================
                ACT IV-A & IV-B: TWO-BOOK PLACEMENT
                - Book 1 of 2 ('first-book'): Hold & Drag across shelves
                - Book 2 of 2 ('second-book'): Clicking Arrows (D-Pad)
                ============================================================= */}
            {isBookPlacementStep && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8
                    }}
                  >
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        letterSpacing: '0.07em',
                        textTransform: 'uppercase',
                        color:
                          step === 'first-book'
                            ? 'var(--lg-warm-label)'
                            : 'var(--lg-accent-label)'
                      }}
                    >
                      {step === 'first-book'
                        ? 'Book 1 of 2 · Hold & Drag'
                        : 'Book 2 of 2 · Arrow Controls'}
                    </span>

                    <button
                      type="button"
                      onClick={() => {
                        audioManager.playButtonHum();
                        if (step === 'first-book') {
                          navigateToStep(booksCount >= 2 ? 'browse-tour' : 'second-book');
                        } else {
                          navigateToStep(booksCount >= 2 ? 'browse-tour' : 'ready');
                        }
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
                      {booksCount >= 2 ? 'To Scroller →' : 'Skip Step →'}
                    </button>
                  </div>

                  <div
                    style={{
                      fontSize: 17.5,
                      fontWeight: 700,
                      letterSpacing: '-0.018em',
                      lineHeight: 1.2
                    }}
                  >
                    {step === 'first-book'
                      ? 'Hold & Drag Your First Book'
                      : 'Position a Second With Arrows'}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--lg-label-2)',
                      lineHeight: 1.33
                    }}
                  >
                    {step === 'first-book'
                      ? 'Pick a book below, then press, hold & glide it onto any wooden shelf.'
                      : 'Pick a second book to step across the shelf with ◀ ▶ ▲ ▼ arrows (or hold-drag anytime).'}
                  </div>
                </div>

                {/* Compact Pill Search + Barcode Trigger */}
                <div style={{ display: 'flex', gap: 6 }}>
                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: 39,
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
                      height: 39,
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
                      setArmedPlacementNonce(placementConfirmedNonce);
                      pendingStarterIdRef.current = null;
                      onRequestPlacementMode(step === 'second-book' ? 'dpad' : 'glide');
                      onOpenFullAddBookScanner();
                    }}
                    className="hig-press"
                    style={{
                      flexShrink: 0,
                      width: 39,
                      height: 39,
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

                {/* Horizontal Swipeable Preloaded Real-Cover Book Showcase */}
                <div
                  data-ob-carousel="1"
                  className="ob-carousel-scroll"
                  onWheel={handleCarouselWheel}
                  onPointerDown={handleCarouselPointerDown}
                  onPointerMove={handleCarouselPointerMove}
                  onPointerUp={handleCarouselPointerEnd}
                  onPointerCancel={handleCarouselPointerEnd}
                  onClickCapture={handleCarouselClickCapture}
                  style={{
                    display: 'flex',
                    gap: 11,
                    overflowX: 'auto',
                    touchAction: 'pan-x',
                    overscrollBehaviorX: 'contain',
                    WebkitOverflowScrolling: 'touch',
                    padding: '4px 2px 6px'
                  }}
                >
                  {searchResults.length > 0
                    ? searchResults.map((res, idx) => {
                        const displayCover =
                          (res.coverUrl && searchCoverDataMap[res.coverUrl]) || res.coverUrl;
                        return (
                          <button
                            key={`${res.isbn || res.title}-${idx}`}
                            type="button"
                            disabled={isSavingBook}
                            onClick={() => void handleChooseSearchResult(res)}
                            className="hig-press"
                            style={{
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
                                height: 98,
                                borderRadius: '2px 5px 5px 2px',
                                background: '#3d3028',
                                transform: 'perspective(540px) rotateY(-12deg)',
                                boxShadow: '-4px 6px 12px rgba(0,0,0,0.34), 4px 2px 0 #f2e9d8',
                                overflow: 'hidden'
                              }}
                            >
                              {displayCover ? (
                                <img
                                  src={displayCover}
                                  alt={res.title}
                                  draggable={false}
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    display: 'block'
                                  }}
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
                                {step === 'second-book' ? 'Use Arrows →' : 'Hold & Drag →'}
                              </div>
                            </div>
                          </button>
                        );
                      })
                    : STARTER_CLASSICS.map((classic) => {
                        const alreadyPlaced = placedStarterIds.includes(classic.id);
                        const coverEntry = starterCovers[classic.id];
                        return (
                          <button
                            key={classic.id}
                            type="button"
                            disabled={isSavingBook || alreadyPlaced}
                            onClick={() => void handleChooseStarterClassic(classic)}
                            className="hig-press"
                            style={{
                              flexShrink: 0,
                              width: 106,
                              padding: '9px 7px 8px',
                              borderRadius: 16,
                              border: alreadyPlaced
                                ? '1px solid rgba(132, 169, 140, 0.45)'
                                : '1px solid rgba(var(--lg-ink), 0.12)',
                              background: alreadyPlaced
                                ? 'rgba(132, 169, 140, 0.12)'
                                : 'rgba(var(--lg-ink), 0.045)',
                              color: 'var(--lg-label)',
                              cursor: alreadyPlaced ? 'default' : 'pointer',
                              opacity: alreadyPlaced ? 0.68 : 1,
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              gap: 7,
                              textAlign: 'center'
                            }}
                          >
                            {/* Preloaded Real Book Cover in 3D Tilted Hardcover Frame */}
                            <div
                              style={{
                                position: 'relative',
                                width: 66,
                                height: 98,
                                borderRadius: '2px 6px 6px 2px',
                                background: `linear-gradient(155deg, ${classic.spineColor} 0%, ${classic.coverGradEnd} 100%)`,
                                transform: 'perspective(540px) rotateY(-13deg)',
                                boxShadow:
                                  '-4px 7px 14px rgba(0,0,0,0.36), 5px 2px 0 #efe5d2, 6px 3px 6px rgba(0,0,0,0.22)',
                                overflow: 'hidden'
                              }}
                            >
                              {coverEntry?.displaySrc && (
                                <img
                                  src={coverEntry.displaySrc}
                                  alt={classic.title}
                                  draggable={false}
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    display: 'block'
                                  }}
                                />
                              )}
                              <div
                                style={{
                                  position: 'absolute',
                                  inset: '0 auto 0 0',
                                  width: 6,
                                  background:
                                    'linear-gradient(90deg, rgba(0,0,0,0.38) 0%, rgba(255,255,255,0.22) 55%, transparent 100%)',
                                  pointerEvents: 'none'
                                }}
                              />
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
                                  color: alreadyPlaced
                                    ? 'var(--lg-accent-label)'
                                    : step === 'second-book'
                                    ? 'var(--lg-warm-label)'
                                    : 'var(--lg-accent-label)',
                                  fontWeight: 700,
                                  marginTop: 1
                                }}
                              >
                                {alreadyPlaced
                                  ? '✓ On Shelf'
                                  : step === 'second-book'
                                  ? 'Use Arrows →'
                                  : 'Hold & Drag →'}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                </div>
              </>
            )}

            {/* =============================================================
                ACT V: COMPACT TOP-DOCKED 3D SHELF SCROLLER TOUR (ZERO COVER OVERLAP)
                ============================================================= */}
            {step === 'browse-tour' && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8
                    }}
                  >
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        letterSpacing: '0.07em',
                        textTransform: 'uppercase',
                        color: hasTriedBrowseScroll
                          ? 'var(--lg-accent-label)'
                          : 'var(--lg-warm-label)'
                      }}
                    >
                      {hasTriedBrowseScroll ? '✓ Shelf Scroller Active' : '3D Shelf Scroller'}
                    </span>

                    {isBrowseMode && (
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: 999,
                          background: 'rgba(132, 169, 140, 0.18)',
                          border: '1px solid rgba(132, 169, 140, 0.38)',
                          color: 'var(--lg-accent-label)',
                          fontSize: 11,
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums'
                        }}
                      >
                        {booksCount > 0 ? `${activeBrowseIndex + 1} / ${booksCount}` : '0 / 0'}
                      </span>
                    )}
                  </div>

                  <div
                    style={{
                      fontSize: 16.5,
                      fontWeight: 700,
                      letterSpacing: '-0.018em',
                      lineHeight: 1.2
                    }}
                  >
                    Scroll Across Your Books
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--lg-label-2)',
                      lineHeight: 1.3
                    }}
                  >
                    {booksCount < 2 ? (
                      <>
                        Place at least <strong style={{ color: 'var(--lg-label)' }}>two books</strong>{' '}
                        on your shelf to glide between volumes.
                      </>
                    ) : (
                      <>
                        Swipe across the shelf, drag the bottom slider, or tap{' '}
                        <strong style={{ color: 'var(--lg-label)' }}>‹ ›</strong> to glide between volumes.
                      </>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      minHeight: 40,
                      padding: '0 11px',
                      borderRadius: 13,
                      background: 'rgba(var(--lg-ink), 0.055)',
                      border: '1px solid rgba(var(--lg-ink), 0.11)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {booksCount < 2
                        ? booksCount === 1
                          ? `${browsedBookTitle || '1 Book'} · Add 1 more`
                          : 'Shelf Empty · Add 2 books'
                        : isBrowseMode
                        ? browsedBookTitle || 'Your Shelf'
                        : 'Scroller Paused'}
                    </span>

                    {booksCount < 2 ? (
                      <button
                        type="button"
                        onClick={() => {
                          audioManager.playButtonHum();
                          navigateToStep(booksCount === 0 ? 'first-book' : 'second-book');
                        }}
                        className="hig-press"
                        style={{
                          height: 26,
                          padding: '0 9px',
                          borderRadius: 999,
                          border: '1px solid rgba(223, 180, 106, 0.45)',
                          background: 'rgba(223, 180, 106, 0.2)',
                          color: 'var(--lg-warm-label)',
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer',
                          flexShrink: 0
                        }}
                      >
                        + Book
                      </button>
                    ) : !isBrowseMode ? (
                      <button
                        type="button"
                        onClick={() => {
                          audioManager.playButtonHum();
                          onSetBrowseMode(true);
                        }}
                        className="hig-press"
                        style={{
                          height: 26,
                          padding: '0 9px',
                          borderRadius: 999,
                          border: '1px solid rgba(132, 169, 140, 0.45)',
                          background: 'rgba(132, 169, 140, 0.2)',
                          color: 'var(--lg-accent-label)',
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer',
                          flexShrink: 0
                        }}
                      >
                        Show
                      </button>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      audioManager.playButtonHum();
                      navigateToStep('ready');
                    }}
                    className="hig-press"
                    style={{
                      minHeight: 40,
                      padding: '0 16px',
                      borderRadius: 13,
                      border: '1px solid rgba(132, 169, 140, 0.52)',
                      background: hasTriedBrowseScroll
                        ? 'rgba(132, 169, 140, 0.28)'
                        : 'rgba(132, 169, 140, 0.22)',
                      color: 'var(--lg-accent-label)',
                      fontSize: 13.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                      flexShrink: 0,
                      whiteSpace: 'nowrap'
                    }}
                  >
                    Continue →
                  </button>
                </div>
              </>
            )}

            {/* =============================================================
                ACT VI: HERO PORTRAIT FINALE + OPTIONAL CREATE AN ACCOUNT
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

                {/* Optional Create an Account & Cross-Device Cloud Sync Card */}
                {!isSignedIn ? (
                  <div
                    style={{
                      padding: '10px 11px',
                      borderRadius: 15,
                      background: isLight
                        ? 'linear-gradient(135deg, rgba(132, 169, 140, 0.14) 0%, rgba(227, 168, 97, 0.12) 100%)'
                        : 'linear-gradient(135deg, rgba(132, 169, 140, 0.15) 0%, rgba(227, 168, 97, 0.1) 100%)',
                      border: '1px solid rgba(132, 169, 140, 0.34)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap' }}>
                        <span style={{ fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' }}>
                          Create an Account
                        </span>
                        <span
                          style={{
                            fontSize: 9.5,
                            fontWeight: 700,
                            letterSpacing: '0.04em',
                            textTransform: 'uppercase',
                            padding: '1.5px 6px',
                            borderRadius: 999,
                            background: 'rgba(var(--lg-ink), 0.08)',
                            color: 'var(--lg-label-2)'
                          }}
                        >
                          Optional
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: 'var(--lg-label-2)',
                          marginTop: 2,
                          lineHeight: 1.3
                        }}
                      >
                        Sync &amp; back up your books across devices with Email or Google.
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        audioManager.playButtonHum();
                        onOpenAccountSignUp();
                      }}
                      className="hig-press"
                      style={{
                        minHeight: 36,
                        padding: '0 12px',
                        borderRadius: 11,
                        border: '1px solid rgba(132, 169, 140, 0.52)',
                        background: 'rgba(132, 169, 140, 0.24)',
                        color: 'var(--lg-accent-label)',
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                        flexShrink: 0,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      Create Account
                    </button>
                  </div>
                ) : (
                  <div
                    style={{
                      padding: '9px 11px',
                      borderRadius: 14,
                      background: 'rgba(132, 169, 140, 0.14)',
                      border: '1px solid rgba(132, 169, 140, 0.36)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 12.5,
                          fontWeight: 700,
                          color: 'var(--lg-accent-label)'
                        }}
                      >
                        ✓ Signed in{signedInDisplayName ? ` as ${signedInDisplayName}` : ''}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--lg-label-2)', marginTop: 1 }}>
                        Cloud backup &amp; cross-device sync active.
                      </div>
                    </div>
                  </div>
                )}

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
                    onSetBrowseMode(false);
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
                  Enter My Library
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
