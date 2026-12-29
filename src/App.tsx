import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useSyncExternalStore
} from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  type BookPageEntry,
  type BookReadingSession,
  type ReadingStatus,
  type SavedBook,
  type ShelfCollection
} from './db';
import { audioManager } from './audio/SoundSystem';
import {
  BOOKS_PER_SHELF,
  SHELF_HEIGHT_GAP,
  SHELF_THICKNESS,
  SHELF_WIDTH,
  BOOK_GAP,
  backfillMissingBookDimensions,
  computeAdaptiveShelfFraming,
  formatStarRatingValue,
  getBookDimensions,
  getInstantCoverSrc,
  extractRichCoverColor,
  cacheBookCoverLocally,
  prewarmBookCovers,
  type ResolvedBookData
} from './books/bookUtils';
import {
  SceneThemeController,
  CameraController,
  DarkFocusCurtain,
  NeutralLibraryLightingRig,
  ArchitecturalBookcase,
  ShelfBookend,
  GlidedPlacementPlane,
  GhostBookPreview,
  type LampMood,
  type LampPullPhase,
  type OnboardingCameraStage
} from './scene/LibraryEnvironment';
import {
  BookMesh,
  type LiveBookPose,
  type SceneBookInteractionState
} from './scene/BookMesh';
import {
  AddBookModal,
  type AddBookSavePayload,
  type EditBookSavePayload
} from './scanner/IsbnScannerModal';
import { OpenBookStudio } from './components/OpenBookStudio';
import {
  ReadingRoomView,
  type ReadingRoomFocusTarget
} from './views/ReadingRoomView';
import { ShelvesView } from './views/ShelvesView';
import {
  TrashcanDeleteDirector,
  type TrashcanDeleteRunSpec
} from './scene/TrashcanDeleteDirector';
import {
  ReadingTableDirector,
  type ChronometerMode,
  type ReadingTableSessionSpec,
  type ReadingTableStage
} from './scene/ReadingTableDirector';
import { FestiveHolidaySkin } from './scene/FestiveHolidaySkin';
import {
  persistFestiveSkinEnabled,
  readInitialFestiveSkinEnabled
} from './scene/festiveSkinUtils';
import {
  AdaptivePerformanceGovernor,
  FastModeFrameDirector,
  detectHardwareQualityTier,
  getQualityProfile,
  loadGraphicsPreference,
  saveGraphicsPreference,
  setGlobalActiveQualityTier,
  type GraphicsPreference,
  type QualityTier
} from './scene/devicePerformance';
import {
  cancelBackgroundReadingTimerPush,
  computeReadingStreakStats,
  detectUnlockedMilestone,
  disableSmartPushSubscription,
  enableAndSubscribeSmartPush,
  fireLocalSystemNotification,
  formatBookReminderSummary,
  hasAnyEnabledPushReminder,
  loadNotificationPrefs,
  sanitizeBookReminderRules,
  saveNotificationPrefs,
  scheduleBackgroundReadingTimerPush,
  syncSmartPushMetadata,
  triggerTestSmartPush,
  type BookReminderRule,
  type NotificationPrefs
} from './notifications/notificationManager';
import {
  BookReminderModal,
  type BookReminderDraft
} from './components/BookReminderModal';
import {
  UserAccountModal,
  UserProfileAvatarButton
} from './components/UserAccountModal';
import {
  LibraryOnboardingFlow,
  ONBOARDING_STORAGE_KEY
} from './components/LibraryOnboardingFlow';
import { WelcomeBackRitualOverlay } from './components/WelcomeBackRitualOverlay';
import {
  LAMP_FULL_PULL_PX,
  LAMP_MAX_PULL_WORLD,
  LAMP_RELEASE_LATCH_MIN_PX,
  WELCOME_AWAY_THRESHOLD_MS,
  WELCOME_LAST_HIDDEN_KEY,
  createInitialDirectLampChainInput,
  hasPulledCordToday,
  markCordPulledToday,
  pickNextWelcomeBookPhrase,
  resolveWelcomeReaderName,
  type DirectLampChainInput,
  type SameDayIsoIntroPhase,
  type WelcomeRitualPhase
} from './components/welcomeRitualUtils';
import {
  cloudSyncManager,
  generateEntitySyncId
} from './sync/cloudSyncManager';
import {
  clearPersistedReadingSession,
  liveReadingActivity,
  loadPersistedReadingSession,
  savePersistedReadingSession
} from './notifications/liveReadingActivity';
import {
  RepositionBookModal,
  type ShelfTransferMode
} from './components/RepositionBookModal';
import {
  AppLogoBadge,
  SplashBooksLogo,
  HigCloseButton,
  HigStarRatingDisplay,
  HigStarRatingInput,
  HigSwipeSheet,
  HigSwitch,
  IconBell,
  IconBookClosed,
  IconBookOpen,
  IconChartBar,
  IconChevronLeft,
  IconChevronRight,
  IconFlame,
  IconImportRestore,
  IconInfo,
  IconMovePosition,
  IconPencil,
  IconPlus,
  IconSearch,
  IconShareExport,
  IconShelf3D,
  IconShelvesStack,
  IconSparkles,
  IconSpeaker,
  IconSyncUpdate,
  IconTrash,
  IconXMark,
  KineticCounter
} from './components/HigPrimitives';

function toLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatChronometerDigits(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

const APP_BUILD_VERSION = 'v3.6.9';

const USER_SETTING_KEYS = {
  theme: 'books_v3_theme',
  lampMood: 'books_v3_lamp_mood',
  relaxedRows: 'books_v3_relaxed_rows',
  chronoMode: 'books_v3_chrono_mode',
  timerGoalSeconds: 'books_v3_timer_goal_sec',
  placementMode: 'books_v3_placement_mode'
} as const;

type BootOpeningMode = 'direct-deep-link' | 'daily-cord-ritual' | 'isometric-far-intro';

function resolveBootOpeningMode(): BootOpeningMode {
  if (typeof window === 'undefined') return 'direct-deep-link';
  if (new URLSearchParams(window.location.search).has('focusBookId')) return 'direct-deep-link';
  if (loadPersistedReadingSession() !== null) return 'direct-deep-link';
  if (hasPulledCordToday()) return 'isometric-far-intro';
  return 'daily-cord-ritual';
}

async function readBackupFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    try {
      const directText = await file.text();
      if (typeof directText === 'string' && directText.length > 0) {
        return directText.replace(/^\uFEFF/, '').trim();
      }
    } catch {
      // Fall back to FileReader for iOS WebKit / Files security-scoped handles
    }
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      resolve(res.replace(/^\uFEFF/, '').trim());
    };
    reader.onerror = () => reject(reader.error || new Error('Could not read backup file'));
    reader.readAsText(file, 'utf-8');
  });
}

interface NormalizedShelfBackup {
  shelves: ShelfCollection[];
  books: SavedBook[];
  entries: BookPageEntry[];
  sessions: BookReadingSession[];
  prefs: Record<string, unknown> | null;
  targetShelfId: number;
}

function normalizeShelfBackupPayload(
  rawParsed: unknown,
  restoreTs: number
): NormalizedShelfBackup | null {
  let rootObj: Record<string, unknown> | null = null;
  let rawBooksList: unknown[] | null = null;

  if (Array.isArray(rawParsed)) {
    rawBooksList = rawParsed;
  } else if (rawParsed && typeof rawParsed === 'object') {
    const candidate = rawParsed as Record<string, unknown>;
    if (Array.isArray(candidate.books)) {
      rootObj = candidate;
      rawBooksList = candidate.books;
    } else if (
      candidate.data &&
      typeof candidate.data === 'object' &&
      Array.isArray((candidate.data as Record<string, unknown>).books)
    ) {
      rootObj = candidate.data as Record<string, unknown>;
      rawBooksList = rootObj.books as unknown[];
    }
  }

  if (!rawBooksList) return null;

  const rawShelvesList = Array.isArray(rootObj?.shelves) ? (rootObj!.shelves as unknown[]) : [];
  const rawEntriesList = Array.isArray(rootObj?.entries) ? (rootObj!.entries as unknown[]) : [];
  const rawSessionsList = Array.isArray(rootObj?.sessions)
    ? (rootObj!.sessions as unknown[])
    : [];
  const prefsObj =
    rootObj?.prefs && typeof rootObj.prefs === 'object'
      ? (rootObj.prefs as Record<string, unknown>)
      : null;

  // 1. Normalize shelves (preserving v2/v3 numeric IDs and ensuring at least 1 valid shelf exists)
  const usedShelfIds = new Set<number>();
  const shelves: ShelfCollection[] = [];
  let nextShelfAutoId = 1;

  for (const item of rawShelvesList) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    let sid = Number(s.id);
    if (!Number.isInteger(sid) || sid <= 0 || usedShelfIds.has(sid)) {
      while (usedShelfIds.has(nextShelfAutoId)) nextShelfAutoId += 1;
      sid = nextShelfAutoId;
    }
    usedShelfIds.add(sid);
    nextShelfAutoId = Math.max(nextShelfAutoId, sid + 1);

    const name = String(s.name || 'Main Shelf').trim() || 'Main Shelf';
    const createdAt = Number(s.createdAt) > 0 ? Number(s.createdAt) : restoreTs;
    const syncId =
      typeof s.syncId === 'string' && s.syncId.trim().length > 0
        ? s.syncId.trim()
        : generateEntitySyncId();

    shelves.push({
      id: sid,
      name,
      createdAt,
      syncId,
      updatedAt: restoreTs
    });
  }

  if (shelves.length === 0) {
    shelves.push({
      id: 1,
      name: 'Main Shelf',
      createdAt: restoreTs,
      syncId: generateEntitySyncId(),
      updatedAt: restoreTs
    });
    usedShelfIds.add(1);
  }

  const defaultRestoredShelfId = shelves[0].id ?? 1;

  // 2. Normalize books (mapping missing or orphaned v2 shelfCollectionIds cleanly onto valid shelves)
  const usedBookIds = new Set<number>();
  const oldBookIdToNewId = new Map<number, number>();
  const bookCountByShelf = new Map<number, number>();
  const books: SavedBook[] = [];
  let nextBookAutoId = 1;

  for (const item of rawBooksList) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Record<string, unknown>;
    const rawId = Number(b.id);
    let bid = rawId;
    if (!Number.isInteger(bid) || bid <= 0 || usedBookIds.has(bid)) {
      while (usedBookIds.has(nextBookAutoId)) nextBookAutoId += 1;
      bid = nextBookAutoId;
    }
    usedBookIds.add(bid);
    nextBookAutoId = Math.max(nextBookAutoId, bid + 1);
    if (Number.isInteger(rawId) && rawId > 0) {
      oldBookIdToNewId.set(rawId, bid);
    }

    const rawShelfId = Number(b.shelfCollectionId);
    const resolvedShelfId =
      Number.isInteger(rawShelfId) && usedShelfIds.has(rawShelfId)
        ? rawShelfId
        : defaultRestoredShelfId;
    bookCountByShelf.set(resolvedShelfId, (bookCountByShelf.get(resolvedShelfId) ?? 0) + 1);

    const syncId =
      typeof b.syncId === 'string' && b.syncId.trim().length > 0
        ? b.syncId.trim()
        : generateEntitySyncId();

    const normalizedBook: SavedBook = {
      ...(b as unknown as SavedBook),
      id: bid,
      shelfCollectionId: resolvedShelfId,
      title: String(b.title ?? 'Untitled'),
      author: String(b.author ?? 'Unknown Author'),
      isbn: String(b.isbn ?? ''),
      coverUrl: String(b.coverUrl ?? ''),
      color: String(b.color || '#3d3028'),
      rating: Number.isFinite(Number(b.rating)) ? Number(b.rating) : 0,
      review: String(b.review ?? ''),
      dateAdded: Number(b.dateAdded) > 0 ? Number(b.dateAdded) : restoreTs,
      syncId,
      updatedAt: restoreTs
    };
    books.push(normalizedBook);
  }

  // 3. Normalize saved page entries & reading sessions, preserving exact links to restored book IDs
  const usedEntryIds = new Set<number>();
  const entries: BookPageEntry[] = [];
  let nextEntryAutoId = 1;

  for (const item of rawEntriesList) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const rawBookId = Number(e.bookId);
    const mappedBookId = oldBookIdToNewId.get(rawBookId) ?? rawBookId;
    if (!Number.isInteger(mappedBookId) || !usedBookIds.has(mappedBookId)) continue;

    let eid = Number(e.id);
    if (!Number.isInteger(eid) || eid <= 0 || usedEntryIds.has(eid)) {
      while (usedEntryIds.has(nextEntryAutoId)) nextEntryAutoId += 1;
      eid = nextEntryAutoId;
    }
    usedEntryIds.add(eid);
    nextEntryAutoId = Math.max(nextEntryAutoId, eid + 1);

    const syncId =
      typeof e.syncId === 'string' && e.syncId.trim().length > 0
        ? e.syncId.trim()
        : generateEntitySyncId();

    entries.push({
      ...(e as unknown as BookPageEntry),
      id: eid,
      bookId: mappedBookId,
      rawText: String(e.rawText ?? ''),
      blocks: Array.isArray(e.blocks) ? (e.blocks as BookPageEntry['blocks']) : [],
      createdAt: Number(e.createdAt) > 0 ? Number(e.createdAt) : restoreTs,
      syncId,
      updatedAt: restoreTs
    });
  }

  const usedSessionIds = new Set<number>();
  const sessions: BookReadingSession[] = [];
  let nextSessionAutoId = 1;

  for (const item of rawSessionsList) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const rawBookId = Number(s.bookId);
    const mappedBookId = oldBookIdToNewId.get(rawBookId) ?? rawBookId;
    if (!Number.isInteger(mappedBookId) || !usedBookIds.has(mappedBookId)) continue;

    let sid = Number(s.id);
    if (!Number.isInteger(sid) || sid <= 0 || usedSessionIds.has(sid)) {
      while (usedSessionIds.has(nextSessionAutoId)) nextSessionAutoId += 1;
      sid = nextSessionAutoId;
    }
    usedSessionIds.add(sid);
    nextSessionAutoId = Math.max(nextSessionAutoId, sid + 1);

    const createdAt = Number(s.createdAt) > 0 ? Number(s.createdAt) : restoreTs;
    const syncId =
      typeof s.syncId === 'string' && s.syncId.trim().length > 0
        ? s.syncId.trim()
        : generateEntitySyncId();
    const rawMode = s.mode;
    const mode: BookReadingSession['mode'] =
      rawMode === 'timer' || rawMode === 'stopwatch' || rawMode === 'manual'
        ? rawMode
        : 'timer';

    sessions.push({
      id: sid,
      bookId: mappedBookId,
      durationSeconds: Math.max(0, Number(s.durationSeconds) || 0),
      dateKey:
        typeof s.dateKey === 'string' && s.dateKey.trim().length > 0
          ? s.dateKey.trim()
          : toLocalDateKey(createdAt),
      mode,
      createdAt,
      syncId,
      updatedAt: restoreTs
    });
  }

  // 4. Select active shelf so restored books are immediately visible on screen
  const prefActiveId = Number(prefsObj?.activeShelfId);
  const firstPopulatedShelfId =
    shelves.find((s) => s.id !== undefined && (bookCountByShelf.get(s.id) ?? 0) > 0)?.id ??
    defaultRestoredShelfId;

  let targetShelfId = firstPopulatedShelfId;
  if (Number.isInteger(prefActiveId) && usedShelfIds.has(prefActiveId)) {
    if (books.length === 0 || (bookCountByShelf.get(prefActiveId) ?? 0) > 0) {
      targetShelfId = prefActiveId;
    }
  }

  return {
    shelves,
    books,
    entries,
    sessions,
    prefs: prefsObj,
    targetShelfId
  };
}

function getRemainingSplashMotionMs(): number {
  if (typeof window === 'undefined') return 0;
  const prefersReduced =
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const targetMs = prefersReduced ? 160 : 2100;
  const startMs =
    (window as Window & { __SHELF_SPLASH_START__?: number }).__SHELF_SPLASH_START__ ?? 0;
  const elapsed = Math.max(0, performance.now() - startMs);
  return Math.max(0, Math.round(targetMs - elapsed));
}

function SceneFirstFramesNotifier({ onPainted }: { onPainted: () => void }) {
  const firedRef = useRef(false);
  const compiledRef = useRef(false);
  const framesRef = useRef(0);
  useFrame((state) => {
    if (firedRef.current) return;
    if (!compiledRef.current) {
      compiledRef.current = true;
      // Pre-compile 100% of scene shaders (including off-frustum books & lower shelves!) behind the opaque splash screen
      try {
        state.gl.compile(state.scene, state.camera);
      } catch {
        // ignore
      }
    }
    framesRef.current += 1;
    if (framesRef.current >= 2) {
      firedRef.current = true;
      requestAnimationFrame(() => {
        onPainted();
      });
    }
  });
  return null;
}

function DirectLampChainTouchZone({
  inputRef,
  onPullPhaseChange,
  onIgniteLamp
}: {
  inputRef: React.MutableRefObject<DirectLampChainInput>;
  onPullPhaseChange?: (phase: LampPullPhase) => void;
  onIgniteLamp: () => void;
}) {
  const zoneRef = useRef<HTMLDivElement>(null);
  const onPhaseRef = useRef(onPullPhaseChange);
  const onIgniteRef = useRef(onIgniteLamp);

  useEffect(() => {
    onPhaseRef.current = onPullPhaseChange;
    onIgniteRef.current = onIgniteLamp;
  }, [onPullPhaseChange, onIgniteLamp]);

  useEffect(() => {
    const el = zoneRef.current;
    const state = inputRef.current;
    if (!el) return;

    let activeSource: 'touch' | 'pointer' | null = null;
    let activePointerId = -1;
    let startX = 0;
    let startY = 0;
    let currentDy = 0;
    let hasTickedThird = false;
    let hasTickedTwoThirds = false;
    let hasLatchedFull = false;
    let reportedPhase: LampPullPhase = 'idle';

    const reportPhase = (next: LampPullPhase) => {
      if (reportedPhase !== next) {
        reportedPhase = next;
        onPhaseRef.current?.(next);
      }
    };

    const beginPull = (x: number, y: number) => {
      startX = x;
      startY = y;
      currentDy = 0;
      hasTickedThird = false;
      hasTickedTwoThirds = false;
      hasLatchedFull = false;

      state.isHeld = true;
      state.pullDispWorld = 0.026;
      state.sideNorm = 0;
      state.progress = 0.05;
      state.armed = false;

      reportPhase('pulling');
      audioManager.playSpineTick();
    };

    const movePull = (x: number, y: number) => {
      const dx = x - startX;
      const dy = y - startY;
      currentDy = dy;

      state.sideNorm = THREE.MathUtils.clamp(dx / 150, -0.75, 0.75);
      const rawRatio = dy / LAMP_FULL_PULL_PX;
      const normProg = THREE.MathUtils.clamp(rawRatio, 0, 1);
      const overPull = rawRatio > 1 ? Math.tanh((rawRatio - 1) * 1.15) * 0.11 : 0;
      state.progress = normProg;
      state.pullDispWorld = THREE.MathUtils.clamp(
        0.026 + normProg * (LAMP_MAX_PULL_WORLD - 0.09) + overPull,
        -0.015,
        LAMP_MAX_PULL_WORLD + 0.03
      );

      if (normProg >= 0.34 && !hasTickedThird) {
        hasTickedThird = true;
        audioManager.playSpineTick();
      }
      if (normProg >= 0.68 && !hasTickedTwoThirds) {
        hasTickedTwoThirds = true;
        audioManager.playSpineTick();
      }

      if (dy >= LAMP_FULL_PULL_PX) {
        if (!hasLatchedFull) {
          hasLatchedFull = true;
          audioManager.playSpineTick();
        }
        state.armed = true;
        reportPhase('armed');
      } else if (hasLatchedFull && dy < LAMP_RELEASE_LATCH_MIN_PX) {
        state.armed = false;
        reportPhase('pulling');
      } else if (!state.armed) {
        reportPhase('pulling');
      }
    };

    const endPull = () => {
      if (!state.isHeld) return;
      const stretched = state.pullDispWorld;
      const wasArmedOnRelease =
        hasLatchedFull && state.armed && currentDy >= LAMP_RELEASE_LATCH_MIN_PX;

      activeSource = null;
      activePointerId = -1;
      state.isHeld = false;
      state.pullDispWorld = 0;
      state.sideNorm = 0;
      state.progress = 0;
      state.armed = false;
      reportPhase('idle');

      if (wasArmedOnRelease) {
        state.releaseStretchWorld = Math.max(0.32, stretched);
        state.igniteNonce += 1;
        audioManager.playLampSwitch();
        onIgniteRef.current();
      } else {
        state.releaseStretchWorld = Math.max(0.04, stretched);
        state.recoilNonce += 1;
        audioManager.playSpineTick();
      }
    };

    const onTouchStart = (ev: TouchEvent) => {
      if (ev.touches.length === 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      activeSource = 'touch';
      const t = ev.touches[0];
      beginPull(t.clientX, t.clientY);
    };

    const onTouchMove = (ev: TouchEvent) => {
      if (activeSource !== 'touch' || ev.touches.length === 0) return;
      ev.preventDefault();
      const t = ev.touches[0];
      movePull(t.clientX, t.clientY);
    };

    const onTouchEnd = () => {
      if (activeSource !== 'touch') return;
      endPull();
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (activeSource === 'touch' || ev.pointerType === 'touch') return;
      ev.stopPropagation();
      activeSource = 'pointer';
      activePointerId = ev.pointerId;
      try {
        el.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      beginPull(ev.clientX, ev.clientY);
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (activeSource !== 'pointer' || ev.pointerId !== activePointerId) return;
      movePull(ev.clientX, ev.clientY);
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (activeSource !== 'pointer' || ev.pointerId !== activePointerId) return;
      endPull();
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      state.isHeld = false;
      state.pullDispWorld = 0;
      state.sideNorm = 0;
      state.progress = 0;
      state.armed = false;
    };
  }, [inputRef]);

  return (
    <div
      ref={zoneRef}
      aria-label="Pull down brass lamp chain"
      style={{
        position: 'fixed',
        top: '8%',
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'min(360px, 94vw)',
        height: '62vh',
        zIndex: 155,
        touchAction: 'none',
        cursor: 'grab',
        background: 'transparent',
        WebkitTapHighlightColor: 'transparent'
      }}
    />
  );
}

function detectIsIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator?.userAgent || '';
  if (/Android/i.test(ua)) return false;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (window.navigator?.platform === 'MacIntel' && window.navigator?.maxTouchPoints > 1) ||
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window.navigator as any)?.standalone === true
  );
}

function detectIsIOSStandalone(): boolean {
  if (typeof window === 'undefined' || !detectIsIOSDevice()) return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window.navigator as any)?.standalone === true
  );
}

function computeExactViewportHeight(): number {
  if (typeof window === 'undefined') return 844;
  const innerH = window.innerHeight || document.documentElement.clientHeight || 844;
  const innerW = window.innerWidth || document.documentElement.clientWidth || 390;

  // ONLY on iOS Home Screen standalone mode: WebKit intermittently reports innerHeight 59pt short
  // (793 instead of 852 = screen.height - safe-area-inset-top) on reload/launch. Never apply this on
  // Android standalone, where window.screen.height includes Android's opaque top status & bottom nav bars!
  if (detectIsIOSStandalone() && window.screen) {
    const scrW = window.screen.width || 0;
    const scrH = window.screen.height || 0;
    const isLandscape = innerW > innerH;
    const fullLogicalH = isLandscape ? Math.min(scrW, scrH) : Math.max(scrW, scrH);
    if (fullLogicalH > innerH && fullLogicalH - innerH <= 120) {
      return fullLogicalH;
    }
  }

  const isIOS = detectIsIOSDevice();
  let visibleH = innerH;
  const clientH = document.documentElement?.clientHeight || 0;
  if (!isIOS && clientH > 200 && clientH < visibleH) {
    visibleH = clientH;
  }
  const vv = window.visualViewport;
  if (!isIOS && vv && (!vv.scale || vv.scale <= 1.05)) {
    const vvH = Math.round(vv.height);
    // Ignore soft-keyboard shrink (> 160px drop), but honor Android browser/OS bar insets (<= 160px)
    if (vvH > 200 && vvH < visibleH && innerH - vvH <= 160) {
      visibleH = vvH;
    }
  }

  return visibleH;
}

type AppTab = 'shelf' | 'shelves' | 'reading-room';

const FluidBrowseSlider = React.memo(function FluidBrowseSlider({
  value,
  max,
  onChange
}: {
  value: number;
  max: number;
  onChange: (nextVal: number) => void;
}) {
  const trackZoneRef = useRef<HTMLDivElement>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const activeSourceRef = useRef<'touch' | 'pointer' | null>(null);
  const activePointerIdRef = useRef<number>(-1);
  const onChangeRef = useRef(onChange);
  const maxRef = useRef(max);

  useEffect(() => {
    onChangeRef.current = onChange;
    maxRef.current = max;
  }, [onChange, max]);

  const computeAndEmit = useCallback((clientX: number) => {
    const el = trackZoneRef.current;
    const curMax = maxRef.current;
    if (!el || curMax <= 0) return;
    const rect = el.getBoundingClientRect();
    const thumbRadius = 12;
    const usableW = Math.max(1, rect.width - thumbRadius * 2);
    const ratio = THREE.MathUtils.clamp((clientX - (rect.left + thumbRadius)) / usableW, 0, 1);
    onChangeRef.current(ratio * curMax);
  }, []);

  useEffect(() => {
    const el = trackZoneRef.current;
    if (!el) return;

    const onTouchStart = (ev: TouchEvent) => {
      if (ev.touches.length === 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      activeSourceRef.current = 'touch';
      setIsScrubbing(true);
      computeAndEmit(ev.touches[0].clientX);
    };

    const onTouchMove = (ev: TouchEvent) => {
      if (activeSourceRef.current !== 'touch' || ev.touches.length === 0) return;
      ev.preventDefault();
      computeAndEmit(ev.touches[0].clientX);
    };

    const onTouchEnd = () => {
      if (activeSourceRef.current !== 'touch') return;
      activeSourceRef.current = null;
      setIsScrubbing(false);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [computeAndEmit]);

  const safeRatio = max > 0 ? THREE.MathUtils.clamp(value / max, 0, 1) : 0;

  return (
    <div
      ref={trackZoneRef}
      role="slider"
      tabIndex={0}
      aria-label="Scroll across shelf books"
      aria-valuemin={1}
      aria-valuemax={Math.max(1, max + 1)}
      aria-valuenow={Math.min(max + 1, Math.round(value) + 1)}
      className="browse-scrubber"
      onPointerDown={(e) => {
        if (activeSourceRef.current === 'touch' || e.pointerType === 'touch') return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();
        activeSourceRef.current = 'pointer';
        activePointerIdRef.current = e.pointerId;
        setIsScrubbing(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        computeAndEmit(e.clientX);
      }}
      onPointerMove={(e) => {
        if (activeSourceRef.current !== 'pointer' || e.pointerId !== activePointerIdRef.current) {
          return;
        }
        computeAndEmit(e.clientX);
      }}
      onPointerUp={(e) => {
        if (activeSourceRef.current !== 'pointer' || e.pointerId !== activePointerIdRef.current) {
          return;
        }
        activeSourceRef.current = null;
        activePointerIdRef.current = -1;
        setIsScrubbing(false);
      }}
      onPointerCancel={(e) => {
        if (activeSourceRef.current !== 'pointer' || e.pointerId !== activePointerIdRef.current) {
          return;
        }
        activeSourceRef.current = null;
        activePointerIdRef.current = -1;
        setIsScrubbing(false);
      }}
      onKeyDown={(e) => {
        if (max <= 0) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          onChange(Math.max(0, Math.round(value) - 1));
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          onChange(Math.min(max, Math.round(value) + 1));
        } else if (e.key === 'Home') {
          e.preventDefault();
          onChange(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          onChange(max);
        }
      }}
      style={{
        position: 'relative',
        flex: 1,
        minWidth: 0,
        height: 38,
        display: 'flex',
        alignItems: 'center',
        cursor: max > 0 ? 'pointer' : 'default',
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none'
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: 'relative',
          width: '100%',
          height: 6,
          borderRadius: 999,
          background: 'rgba(var(--lg-ink), 0.16)',
          overflow: 'hidden'
        }}
      >
        <div
          style={{
            width: `${(safeRatio * 100).toFixed(2)}%`,
            height: '100%',
            borderRadius: 999,
            background: 'rgba(var(--lg-ink), 0.28)'
          }}
        />
      </div>

      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: '50%',
          left: `calc(12px + (100% - 24px) * ${safeRatio.toFixed(4)})`,
          width: 24,
          height: 24,
          borderRadius: '50%',
          background: '#ffffff',
          boxShadow: '0 2px 7px rgba(0,0,0,0.26), 0 0 0 0.5px rgba(0,0,0,0.12)',
          transform: isScrubbing
            ? 'translate3d(-50%, -50%, 0) scale(1.16)'
            : 'translate3d(-50%, -50%, 0) scale(1)',
          transition: 'transform 0.16s cubic-bezier(0.22, 1, 0.36, 1)',
          pointerEvents: 'none',
          backfaceVisibility: 'hidden'
        }}
      />
    </div>
  );
});

const FluidVolumeSlider = React.memo(function FluidVolumeSlider({
  value,
  disabled,
  ariaLabel,
  onLiveChange,
  onCommit
}: {
  value: number;
  disabled: boolean;
  ariaLabel: string;
  onLiveChange: (val: number) => void;
  onCommit: (val: number) => void;
}) {
  const [localVal, setLocalVal] = useState(value);
  const draggingRef = useRef(false);
  const latestRef = useRef(value);

  useEffect(() => {
    if (!draggingRef.current) {
      setLocalVal(value);
      latestRef.current = value;
    }
  }, [value]);

  const flushCommit = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    onCommit(latestRef.current);
  }, [onCommit]);

  const pct = Math.max(0, Math.min(100, localVal * 100));

  return (
    <div
      className="lg-capsule-slider-wrap"
      style={{
        flex: 1,
        minWidth: 0,
        padding: 0,
        opacity: disabled ? 0.36 : 1,
        transition: 'opacity 0.18s ease'
      }}
    >
      <input
        type="range"
        className="hig-inline-vol-slider"
        aria-label={ariaLabel}
        min="0"
        max="1"
        step="0.01"
        disabled={disabled}
        value={localVal}
        style={
          {
            '--vol-pct': `${pct.toFixed(1)}%`
          } as React.CSSProperties
        }
        onPointerDown={() => {
          draggingRef.current = true;
        }}
        onChange={(e) => {
          const next = parseFloat(e.target.value);
          latestRef.current = next;
          setLocalVal(next);
          onLiveChange(next);
          if (!draggingRef.current) {
            onCommit(next);
          }
        }}
        onPointerUp={flushCommit}
        onPointerCancel={flushCommit}
        onTouchEnd={flushCommit}
        onBlur={flushCommit}
      />
    </div>
  );
});

const DropdownBookItem = React.memo(function DropdownBookItem({
  book,
  entryCount,
  isHighlighted,
  onHover,
  onLeave,
  onClick
}: {
  book: SavedBook;
  entryCount: number;
  isHighlighted: boolean;
  onHover: () => void;
  onLeave: () => void;
  onClick: () => void;
}) {
  const [asyncColor, setAsyncColor] = useState<string | null>(null);
  const spineColor = book.extractedColor || asyncColor || book.color || '#3d3028';

  useEffect(() => {
    if (book.extractedColor || !book.coverUrl) return;
    let mounted = true;
    extractRichCoverColor(book.coverUrl, book.color || '#3d3028', book.id).then((hex) => {
      if (mounted) setAsyncColor(hex);
    });
    return () => {
      mounted = false;
    };
  }, [book.coverUrl, book.extractedColor, book.color, book.id]);

  return (
    <div
      onMouseEnter={onHover}
      onMouseLeave={onLeave}
      onClick={onClick}
      className="hig-press"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 11,
        minHeight: 48,
        padding: '9px 12px',
        borderRadius: 12,
        cursor: 'pointer',
        background: isHighlighted ? 'rgba(var(--lg-ink), 0.12)' : 'rgba(var(--lg-ink), 0.04)',
        border: '1px solid',
        borderColor: isHighlighted ? 'rgba(var(--lg-ink), 0.18)' : 'transparent',
        marginBottom: 4
      }}
    >
      <div
        style={{
          width: 10,
          height: 32,
          borderRadius: 3,
          background: book.spineUrl
            ? `url(${book.spineUrl}) center / cover no-repeat`
            : spineColor,
          flexShrink: 0
        }}
      />
      <div style={{ overflow: 'hidden', flex: 1 }}>
        <div
          style={{
            color: 'var(--lg-label)',
            fontSize: 13.5,
            fontWeight: 600,
            letterSpacing: '-0.01em',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {book.title}
        </div>
        <div
          style={{
            color: 'var(--lg-label-2)',
            fontSize: 12,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {book.author}
          {entryCount > 0 ? ` · ${entryCount} saved` : ''}
        </div>
      </div>
      {(book.rating || 0) > 0 && (
        <span
          style={{
            fontSize: 12,
            color: 'var(--lg-warm-label)',
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
            flexShrink: 0
          }}
        >
          ★ {formatStarRatingValue(book.rating)}
        </span>
      )}
    </div>
  );
});

export default function App() {
  return <MainShelfApp />;
}

function MainShelfApp() {
  const rawShelves = useLiveQuery(() => db.shelves.orderBy('createdAt').toArray());
  const rawBooks = useLiveQuery(() => db.books.toArray());
  const rawEntries = useLiveQuery(() => db.entries.orderBy('createdAt').toArray());
  const rawSessions = useLiveQuery(() => db.sessions.orderBy('createdAt').toArray());

  const shelves = useMemo(() => rawShelves ?? [], [rawShelves]);
  const allBooks = useMemo(() => rawBooks ?? [], [rawBooks]);
  const allEntries = useMemo(() => rawEntries ?? [], [rawEntries]);
  const allSessions = useMemo(() => rawSessions ?? [], [rawSessions]);

  const seedingShelfRef = useRef(false);
  useEffect(() => {
    if (rawShelves !== undefined && rawShelves.length === 0 && !seedingShelfRef.current) {
      seedingShelfRef.current = true;
      db.shelves
        .add({ name: 'Main Shelf', createdAt: Date.now() })
        .finally(() => {
          seedingShelfRef.current = false;
        });
    }
  }, [rawShelves]);

  const [storedShelfId, setStoredShelfId] = useState<number>(() => {
    const saved = typeof window !== 'undefined' ? Number(localStorage.getItem('books_v3_active_shelf_id')) : 0;
    return saved > 0 ? saved : 1;
  });

  const defaultShelfId = shelves[0]?.id ?? 1;
  const activeShelfId = useMemo(() => {
    if (shelves.length === 0) return storedShelfId || 1;
    if (shelves.some((s) => s.id === storedShelfId)) return storedShelfId;
    return shelves[0].id ?? 1;
  }, [shelves, storedShelfId]);

  const activeShelfObj = useMemo(
    () => shelves.find((s) => s.id === activeShelfId) ?? shelves[0] ?? null,
    [shelves, activeShelfId]
  );

  const [pendingDeletedIds, setPendingDeletedIds] = useState<number[]>([]);

  const books = useMemo(
    () =>
      allBooks.filter(
        (b) =>
          (b.shelfCollectionId ?? defaultShelfId) === activeShelfId &&
          (b.id === undefined || !pendingDeletedIds.includes(b.id))
      ),
    [allBooks, activeShelfId, defaultShelfId, pendingDeletedIds]
  );

  const entries = useMemo(() => {
    const activeBookIds = new Set<number>();
    for (const b of books) {
      if (b.id !== undefined) activeBookIds.add(b.id);
    }
    return allEntries.filter((e) => activeBookIds.has(e.bookId));
  }, [allEntries, books]);

  const readingSessions = useMemo(() => {
    const activeBookIds = new Set<number>();
    for (const b of books) {
      if (b.id !== undefined) activeBookIds.add(b.id);
    }
    return allSessions.filter((s) => activeBookIds.has(s.bookId));
  }, [allSessions, books]);

  const [lastSeenSavedAt, setLastSeenSavedAt] = useState<number>(() => {
    if (typeof window === 'undefined') return 0;
    return Number(localStorage.getItem('books_v3_last_seen_saved_at') || '0');
  });

  const unseenSavedCount = useMemo(
    () => entries.filter((e) => e.createdAt > lastSeenSavedAt).length,
    [entries, lastSeenSavedAt]
  );

  const handleMarkSavedPagesSeen = useCallback(() => {
    const maxTs = allEntries.reduce((m, e) => Math.max(m, e.createdAt), Date.now());
    setLastSeenSavedAt(maxTs);
    try {
      localStorage.setItem('books_v3_last_seen_saved_at', String(maxTs));
    } catch {
      // ignore storage quota errors
    }
  }, [allEntries]);

  const [isPageModalExpanded, setIsPageModalExpanded] = useState(false);

  const [activeTab, setActiveTab] = useState<AppTab>('shelf');
  // Liquid Glass: navigation layer minimizes while content scrolls (tab bar shrink)
  const [navCompactState, setNavCompactState] = useState<{ tab: AppTab; compact: boolean }>({
    tab: 'shelf',
    compact: false
  });
  const isNavCompact = navCompactState.tab === activeTab && navCompactState.compact;
  const setIsNavCompact = useCallback(
    (compact: boolean) => {
      setNavCompactState((prev) =>
        prev.tab === activeTab && prev.compact === compact ? prev : { tab: activeTab, compact }
      );
    },
    [activeTab]
  );
  const [roomInitialFocus, setRoomInitialFocus] = useState<ReadingRoomFocusTarget | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof window === 'undefined') return 'dark';
    try {
      return localStorage.getItem(USER_SETTING_KEYS.theme) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [lampMood, setLampMood] = useState<LampMood>(() => {
    if (typeof window === 'undefined') return 'warm';
    try {
      const saved = localStorage.getItem(USER_SETTING_KEYS.lampMood);
      if (saved === 'warm' || saved === 'bright' || saved === 'candle') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'warm';
  });
  const [hasHtmlInitialLoader] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.getElementById('initial-loader'))
  );
  const [isSplashMotionDone, setIsSplashMotionDone] = useState<boolean>(
    () => getRemainingSplashMotionMs() <= 0
  );
  const [dbWaitTimedOut, setDbWaitTimedOut] = useState(false);
  const [isFirstSceneFramePainted, setIsFirstSceneFramePainted] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const [graphicsPref, setGraphicsPref] = useState<GraphicsPreference>(() => loadGraphicsPreference());
  const [autoQualityTier, setAutoQualityTier] = useState<QualityTier>(() => {
    if (getRemainingSplashMotionMs() <= 0) {
      const detected = detectHardwareQualityTier();
      const initialPref = loadGraphicsPreference();
      setGlobalActiveQualityTier(initialPref === 'auto' ? detected : initialPref);
      return detected;
    }
    return 'high';
  });
  const effectiveQualityTier: QualityTier =
    graphicsPref === 'auto' ? autoQualityTier : graphicsPref;
  setGlobalActiveQualityTier(effectiveQualityTier);

  const handleAutoDowngradeTier = useCallback((nextTier: QualityTier) => {
    setGlobalActiveQualityTier(nextTier);
    setAutoQualityTier((prev) => {
      if (prev === 'low') return prev;
      if (prev === 'balanced' && nextTier === 'high') return prev;
      return nextTier;
    });
  }, []);
  // Book tilt next to the bookend is OFF by default and controlled from Settings!
  const [bookTiltEnabled, setBookTiltEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('books_v3_tilt_enabled') === '1';
  });
  // Seasonal Festive Holiday Skin: automatically ON Dec 1 – Jan 7, auto-reverts OFF after Jan 7, with manual Settings switch!
  const [isFestiveSkin, setIsFestiveSkin] = useState<boolean>(() =>
    readInitialFestiveSkinEnabled()
  );
  const [relaxedRows, setRelaxedRows] = useState<Record<number, boolean>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem(USER_SETTING_KEYS.relaxedRows);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const clean: Record<number, boolean> = {};
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            const idx = Number(k);
            if (Number.isInteger(idx) && idx >= 0 && typeof v === 'boolean') {
              clean[idx] = v;
            }
          }
          return clean;
        }
      }
    } catch {
      // ignore
    }
    return {};
  });
  const [bootOpeningMode] = useState<BootOpeningMode>(() => resolveBootOpeningMode());
  const bootStartsInLampRitual = bootOpeningMode === 'daily-cord-ritual';
  const themeProgressRef = useRef<number>(
    !bootStartsInLampRitual && theme === 'light' ? 1 : 0
  );
  const [isDocHidden, setIsDocHidden] = useState(false);

  // 1. Let the GPU-composited splash tilt finish & settle before probing WebGL or mounting <Canvas>
  useEffect(() => {
    if (isSplashMotionDone) return;
    const finishMotion = () => {
      const detected = detectHardwareQualityTier();
      setAutoQualityTier(detected);
      setIsSplashMotionDone(true);
    };
    const remainMs = getRemainingSplashMotionMs();
    if (remainMs <= 0) {
      finishMotion();
      return;
    }
    const timer = window.setTimeout(finishMotion, remainMs);
    return () => window.clearTimeout(timer);
  }, [isSplashMotionDone]);

  // 2. Cap IndexedDB wait to 220ms after splash motion settles so books mount with frame 1
  useEffect(() => {
    if (!isSplashMotionDone || rawBooks !== undefined || dbWaitTimedOut) return;
    const timer = window.setTimeout(() => setDbWaitTimedOut(true), 220);
    return () => window.clearTimeout(timer);
  }, [isSplashMotionDone, rawBooks, dbWaitTimedOut]);

  const isSceneMounted = isSplashMotionDone && (rawBooks !== undefined || dbWaitTimedOut);

  const handleSceneFirstFramesPainted = useCallback(() => {
    setIsFirstSceneFramePainted(true);
  }, []);

  // 3. Safety fallback so splash always dismisses even if tab is hidden or WebGL is unavailable
  useEffect(() => {
    if (!isSceneMounted || isFirstSceneFramePainted) return;
    const timer = window.setTimeout(() => {
      setIsFirstSceneFramePainted(true);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [isSceneMounted, isFirstSceneFramePainted]);

  const loadingFadeOut = isSceneMounted && isFirstSceneFramePainted;

  // 4. Fade out #initial-loader smoothly on the GPU compositor once 3D shaders & first 2 frames have painted
  useEffect(() => {
    if (!loadingFadeOut) return;
    const loaderEl = document.getElementById('initial-loader');
    if (loaderEl) {
      loaderEl.classList.add('is-fading-out');
    }
    const timer = window.setTimeout(() => {
      if (loaderEl) {
        loaderEl.style.display = 'none';
      }
      setIsLoading(false);
      if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
        navigator.storage.persist().catch(() => {});
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [loadingFadeOut]);

  // Keep SoundSystem's active Night/Day soundscape synced immediately at boot and across theme toggles
  useEffect(() => {
    audioManager.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    const onVis = () => setIsDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isBookOpen, setIsBookOpen] = useState(false);
  const [openPageIndex, setOpenPageIndex] = useState(0);
  const [pageTurnSignal, setPageTurnSignal] = useState(0);
  const [showDetailsSheet, setShowDetailsSheet] = useState(false);
  const [isActionMenuOpen, setIsActionMenuOpen] = useState(false);
  const [modalEditingBook, setModalEditingBook] = useState<SavedBook | null>(null);
  const [activeDeleteRun, setActiveDeleteRun] = useState<TrashcanDeleteRunSpec | null>(null);
  const deleteRunCounterRef = useRef(1);
  const isDeletingBook = activeDeleteRun !== null;

  // 3D Reading Table Timer / Stopwatch Choreography State
  const [tableSession, setTableSession] = useState<ReadingTableSessionSpec | null>(null);
  const [tableStage, setTableStage] = useState<ReadingTableStage>('idle');
  const [chronoMode, setChronoMode] = useState<ChronometerMode>(() => {
    if (typeof window === 'undefined') return 'timer';
    try {
      return localStorage.getItem(USER_SETTING_KEYS.chronoMode) === 'stopwatch'
        ? 'stopwatch'
        : 'timer';
    } catch {
      return 'timer';
    }
  });
  const [timerGoalSeconds, setTimerGoalSeconds] = useState<number>(() => {
    if (typeof window === 'undefined') return 25 * 60;
    try {
      const saved = Number(localStorage.getItem(USER_SETTING_KEYS.timerGoalSeconds));
      if (Number.isFinite(saved) && saved >= 60 && saved <= 12 * 3600) {
        return Math.round(saved);
      }
    } catch {
      // ignore
    }
    return 25 * 60;
  });
  const [isPickingTimerDuration, setIsPickingTimerDuration] = useState<boolean>(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [isChronoRunning, setIsChronoRunning] = useState<boolean>(false);
  const [timerAlarmTriggered, setTimerAlarmTriggered] = useState<boolean>(false);
  const [finishPageDraft, setFinishPageDraft] = useState<string>('');
  const [isTableMinimized, setIsTableMinimized] = useState<boolean>(false);
  const [isSceneChronoMinimized, setIsSceneChronoMinimized] = useState<boolean>(false);
  const tableSessionCounterRef = useRef(1);
  const lastChronoWallMsRef = useRef<number>(0);
  const elapsedSecondsRef = useRef<number>(0);
  const isTableActive = tableStage !== 'idle' && !isTableMinimized;

  useEffect(() => {
    elapsedSecondsRef.current = elapsedSeconds;
  }, [elapsedSeconds]);

  // Notifications, Timer Alarms, Book Reminders & Streak/Goal Milestones State
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(() => loadNotificationPrefs());
  const [pushStatusMsg, setPushStatusMsg] = useState<string>('');
  const [isPushBusy, setIsPushBusy] = useState<boolean>(false);
  const [bookReminderModalState, setBookReminderModalState] = useState<{
    open: boolean;
    initialBook: SavedBook | null;
    existingRule: BookReminderRule | null;
  }>({
    open: false,
    initialBook: null,
    existingRule: null
  });
  const [bookReminderStatusMsg, setBookReminderStatusMsg] = useState<string>('');
  const [floatingAlertBanner, setFloatingAlertBanner] = useState<{
    title: string;
    subtitle: string;
    tone: 'alarm' | 'milestone';
  } | null>(null);
  const floatingAlertTimerRef = useRef<number | null>(null);

  const showFloatingAlert = useCallback(
    (
      payload: {
        title: string;
        subtitle: string;
        tone: 'alarm' | 'milestone';
      },
      durationMs = 6800
    ) => {
      if (floatingAlertTimerRef.current !== null) {
        window.clearTimeout(floatingAlertTimerRef.current);
      }
      setFloatingAlertBanner(payload);
      floatingAlertTimerRef.current = window.setTimeout(() => {
        setFloatingAlertBanner(null);
        floatingAlertTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (floatingAlertTimerRef.current !== null) {
        window.clearTimeout(floatingAlertTimerRef.current);
      }
    };
  }, []);

  const streakStats = useMemo(() => computeReadingStreakStats(allSessions), [allSessions]);

  const activeReadingBookTitle = useMemo(() => {
    const readingOnActive = books.find((b) => (b.readingStatus ?? 'reading') === 'reading');
    if (readingOnActive?.title) return readingOnActive.title;
    const readingAny = allBooks.find((b) => (b.readingStatus ?? 'reading') === 'reading');
    if (readingAny?.title) return readingAny.title;
    return books[0]?.title || allBooks[0]?.title || '';
  }, [books, allBooks]);

  useEffect(() => {
    const hasAnyPushRule =
      notifPrefs.streakReminderEnabled ||
      (notifPrefs.bookReminders && notifPrefs.bookReminders.length > 0);
    if (!hasAnyPushRule) return;
    void syncSmartPushMetadata({
      prefs: notifPrefs,
      stats: streakStats,
      activeBookTitle: activeReadingBookTitle,
      books: allBooks,
      sessions: allSessions
    });
  }, [notifPrefs, streakStats, activeReadingBookTitle, allBooks, allSessions]);

  const handleUpdateNotifPrefs = useCallback((patch: Partial<NotificationPrefs>) => {
    setNotifPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveNotificationPrefs(next);
      return next;
    });
  }, []);

  const handleToggleStreakPush = useCallback(async () => {
    if (isPushBusy) return;
    audioManager.playButtonHum();
    if (notifPrefs.streakReminderEnabled) {
      const next = { ...notifPrefs, streakReminderEnabled: false };
      setNotifPrefs(next);
      saveNotificationPrefs(next);
      setPushStatusMsg('Daily push reminders paused.');
      if (hasAnyEnabledPushReminder(next, allBooks)) {
        await syncSmartPushMetadata({
          prefs: next,
          stats: streakStats,
          activeBookTitle: activeReadingBookTitle,
          books: allBooks,
          sessions: allSessions
        });
      } else {
        await disableSmartPushSubscription();
      }
      return;
    }

    setIsPushBusy(true);
    setPushStatusMsg('Connecting push reminder…');
    const nextPrefs = { ...notifPrefs, streakReminderEnabled: true };
    const res = await enableAndSubscribeSmartPush({
      prefs: nextPrefs,
      stats: streakStats,
      activeBookTitle: activeReadingBookTitle,
      books: allBooks,
      sessions: allSessions
    });
    setIsPushBusy(false);
    setPushStatusMsg(res.message);

    if (res.ok) {
      setNotifPrefs(nextPrefs);
      saveNotificationPrefs(nextPrefs);
    }
  }, [isPushBusy, notifPrefs, streakStats, activeReadingBookTitle, allBooks, allSessions]);

  const handleSendTestPush = useCallback(async () => {
    if (isPushBusy) return;
    audioManager.playButtonHum();
    setIsPushBusy(true);
    setPushStatusMsg('Scheduling 6s lock-screen test push…');
    const res = await triggerTestSmartPush(activeReadingBookTitle, 6000);
    setIsPushBusy(false);
    setPushStatusMsg(res.message);
  }, [isPushBusy, activeReadingBookTitle]);

  const handleOpenBookReminderForBook = useCallback(
    (book: SavedBook) => {
      if (book.id === undefined) return;
      const existing =
        (notifPrefs.bookReminders || []).find((r) => r.bookId === book.id) || null;
      setBookReminderStatusMsg('');
      setBookReminderModalState({
        open: true,
        initialBook: book,
        existingRule: existing
      });
    },
    [notifPrefs.bookReminders]
  );

  const handleOpenAddBookReminderFromSettings = useCallback(() => {
    setBookReminderStatusMsg('');
    setBookReminderModalState({
      open: true,
      initialBook: null,
      existingRule: null
    });
  }, []);

  const handleOpenEditBookReminder = useCallback(
    (rule: BookReminderRule) => {
      const targetBook = allBooks.find((b) => b.id === rule.bookId) || null;
      setBookReminderStatusMsg('');
      setBookReminderModalState({
        open: true,
        initialBook: targetBook,
        existingRule: rule
      });
    },
    [allBooks]
  );

  const handleSaveBookReminder = useCallback(
    async (draft: BookReminderDraft) => {
      if (isPushBusy) return;
      audioManager.playButtonHum();
      const ruleId =
        draft.id ||
        (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `br-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

      const nextRule: BookReminderRule = {
        id: ruleId,
        bookId: draft.bookId,
        enabled: true,
        scheduleType: draft.scheduleType,
        time: draft.time,
        daysOfWeek: draft.daysOfWeek,
        ...(draft.onceDateKey ? { onceDateKey: draft.onceDateKey } : {}),
        ...(draft.note ? { note: draft.note } : {}),
        skipIfReadToday: draft.skipIfReadToday,
        updatedAt: Date.now()
      };

      const prevList = notifPrefs.bookReminders || [];
      const existsIdx = prevList.findIndex((r) => r.id === ruleId);
      const nextList =
        existsIdx >= 0
          ? prevList.map((r, i) => (i === existsIdx ? nextRule : r))
          : [...prevList, nextRule];
      const nextPrefs: NotificationPrefs = {
        ...notifPrefs,
        bookReminders: nextList
      };

      setNotifPrefs(nextPrefs);
      saveNotificationPrefs(nextPrefs);

      const targetBook = allBooks.find((b) => b.id === draft.bookId);
      const summary = formatBookReminderSummary(nextRule);

      setIsPushBusy(true);
      const res = await enableAndSubscribeSmartPush(
        {
          prefs: nextPrefs,
          stats: streakStats,
          activeBookTitle: activeReadingBookTitle,
          books: allBooks,
          sessions: allSessions
        },
        {
          successMessage: `✓ ${targetBook?.title || 'Book'} reminder set (${summary})`
        }
      );
      setIsPushBusy(false);
      setPushStatusMsg(res.message);
      setBookReminderModalState({ open: false, initialBook: null, existingRule: null });

      showFloatingAlert(
        {
          title: targetBook?.title || 'Reminder Saved',
          subtitle: res.ok ? `Reminder active · ${summary}` : `Saved locally · ${res.message}`,
          tone: 'alarm'
        },
        5200
      );
    },
    [
      isPushBusy,
      notifPrefs,
      allBooks,
      allSessions,
      streakStats,
      activeReadingBookTitle,
      showFloatingAlert
    ]
  );

  const handleToggleBookReminderRule = useCallback(
    async (ruleId: string) => {
      if (isPushBusy) return;
      audioManager.playButtonHum();
      const prevList = notifPrefs.bookReminders || [];
      const target = prevList.find((r) => r.id === ruleId);
      if (!target) return;
      const nextEnabled = !target.enabled;
      const nextList = prevList.map((r) =>
        r.id === ruleId ? { ...r, enabled: nextEnabled, updatedAt: Date.now() } : r
      );
      const nextPrefs: NotificationPrefs = {
        ...notifPrefs,
        bookReminders: nextList
      };
      setNotifPrefs(nextPrefs);
      saveNotificationPrefs(nextPrefs);

      if (nextEnabled) {
        setIsPushBusy(true);
        const res = await enableAndSubscribeSmartPush(
          {
            prefs: nextPrefs,
            stats: streakStats,
            activeBookTitle: activeReadingBookTitle,
            books: allBooks,
            sessions: allSessions
          },
          { successMessage: `✓ Reminder active (${formatBookReminderSummary(target)})` }
        );
        setIsPushBusy(false);
        setPushStatusMsg(res.message);
      } else if (hasAnyEnabledPushReminder(nextPrefs, allBooks)) {
        await syncSmartPushMetadata({
          prefs: nextPrefs,
          stats: streakStats,
          activeBookTitle: activeReadingBookTitle,
          books: allBooks,
          sessions: allSessions
        });
      } else {
        await disableSmartPushSubscription();
      }
    },
    [isPushBusy, notifPrefs, streakStats, activeReadingBookTitle, allBooks, allSessions]
  );

  const handleDeleteBookReminder = useCallback(
    async (ruleId: string) => {
      audioManager.playButtonHum();
      const nextList = (notifPrefs.bookReminders || []).filter((r) => r.id !== ruleId);
      const nextPrefs: NotificationPrefs = {
        ...notifPrefs,
        bookReminders: nextList
      };
      setNotifPrefs(nextPrefs);
      saveNotificationPrefs(nextPrefs);
      setBookReminderModalState({ open: false, initialBook: null, existingRule: null });
      setPushStatusMsg('Book reminder removed.');

      if (hasAnyEnabledPushReminder(nextPrefs, allBooks)) {
        await syncSmartPushMetadata({
          prefs: nextPrefs,
          stats: streakStats,
          activeBookTitle: activeReadingBookTitle,
          books: allBooks,
          sessions: allSessions
        });
      } else {
        await disableSmartPushSubscription();
      }
    },
    [notifPrefs, allBooks, streakStats, activeReadingBookTitle, allSessions]
  );

  const handleTestBookReminderPush = useCallback(
    async (target: { bookId: number; bookTitle: string; note?: string }) => {
      if (isPushBusy) return;
      audioManager.playButtonHum();
      setIsPushBusy(true);
      setBookReminderStatusMsg('Scheduling 6s lock-screen test push…');
      if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
        await enableAndSubscribeSmartPush({
          prefs: notifPrefs,
          stats: streakStats,
          activeBookTitle: activeReadingBookTitle,
          books: allBooks,
          sessions: allSessions
        });
      }
      const res = await triggerTestSmartPush(target.bookTitle, 6000, target);
      setIsPushBusy(false);
      setBookReminderStatusMsg(res.message);
    },
    [isPushBusy, notifPrefs, streakStats, activeReadingBookTitle, allBooks, allSessions]
  );

  // Restore any active background Timer or Stopwatch session if the app was closed or reloaded!
  const hasRestoredReadingSessionRef = useRef(false);
  useEffect(() => {
    if (hasRestoredReadingSessionRef.current) return;
    hasRestoredReadingSessionRef.current = true;

    const hasFocusBookDeepLink =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('focusBookId');

    const restored = loadPersistedReadingSession();
    if (!restored) return;

    void db.books.get(restored.session.bookId).then((targetBook) => {
      if (!targetBook || targetBook.id === undefined) {
        clearPersistedReadingSession();
        return;
      }

      if (
        !hasFocusBookDeepLink &&
        typeof targetBook.shelfCollectionId === 'number' &&
        targetBook.shelfCollectionId > 0
      ) {
        setStoredShelfId(targetBook.shelfCollectionId);
        try {
          localStorage.setItem('books_v3_active_shelf_id', String(targetBook.shelfCollectionId));
        } catch {
          // ignore
        }
      }

      const dim = getBookDimensions(targetBook);
      const shelfWorldPos: [number, number, number] = [
        0,
        -1.25 + SHELF_THICKNESS / 2 + dim.height / 2,
        0
      ];
      const q = new THREE.Quaternion();

      tableSessionCounterRef.current += 1;
      setTableSession({
        sessionId: tableSessionCounterRef.current,
        book: targetBook,
        shelfPos: shelfWorldPos,
        shelfLeanZ: 0,
        startPos: shelfWorldPos,
        startQuat: [q.x, q.y, q.z, q.w],
        startScale: 1.0
      });

      const mode = restored.session.chronoMode;
      const goalSec = Math.max(60, restored.session.timerGoalSeconds || 25 * 60);
      setChronoMode(mode);
      setTimerGoalSeconds(goalSec);
      setIsPickingTimerDuration(false);

      if (mode === 'timer' && restored.computedElapsedSeconds >= goalSec) {
        elapsedSecondsRef.current = goalSec;
        setElapsedSeconds(goalSec);
        setIsChronoRunning(false);
        setTimerAlarmTriggered(true);
        setIsTableMinimized(hasFocusBookDeepLink ? true : false);
        setIsSceneChronoMinimized(false);
        setActiveTab('shelf');
        setTableStage('confirm-stop');
      } else {
        elapsedSecondsRef.current = restored.computedElapsedSeconds;
        setElapsedSeconds(restored.computedElapsedSeconds);
        setIsChronoRunning(restored.session.isRunning);
        setTimerAlarmTriggered(false);
        setIsTableMinimized(
          hasFocusBookDeepLink ? true : Boolean(restored.session.isMinimized)
        );
        setTableStage('reading-active');
      }
    });
  }, []);

  // Persist active Timer / Stopwatch session with wall-clock timestamp (zero 200ms thrashing!)
  useEffect(() => {
    const isSessionStarted =
      tableSession?.book.id !== undefined &&
      ((tableStage === 'reading-active' && !(chronoMode === 'timer' && isPickingTimerDuration)) ||
        tableStage === 'confirm-stop');

    if (!isSessionStarted || tableSession?.book.id === undefined) {
      if (tableStage === 'idle' || tableStage === 'flying-to-shelf') {
        clearPersistedReadingSession();
      }
      return;
    }

    const runningNow = isChronoRunning && tableStage === 'reading-active';
    savePersistedReadingSession({
      bookId: tableSession.book.id,
      chronoMode,
      timerGoalSeconds,
      isRunning: runningNow,
      accumulatedSeconds: elapsedSecondsRef.current,
      lastStartedWallMs: runningNow ? Date.now() : null,
      isMinimized: isTableMinimized,
      updatedAtMs: Date.now()
    });
  }, [
    tableStage,
    tableSession?.book.id,
    chronoMode,
    timerGoalSeconds,
    isChronoRunning,
    isPickingTimerDuration,
    isTableMinimized
  ]);

  // Sync iOS Lock Screen / Dynamic Island & Android Material You + Ongoing Live Progress Card
  useEffect(() => {
    const isLiveEligible =
      tableSession !== null &&
      tableStage === 'reading-active' &&
      !(chronoMode === 'timer' && isPickingTimerDuration);

    if (!isLiveEligible) {
      liveReadingActivity.stop();
      return;
    }

    liveReadingActivity.sync({
      enabled: notifPrefs.liveActivityEnabled !== false,
      book: tableSession.book,
      mode: chronoMode,
      isRunning: isChronoRunning,
      elapsedSeconds,
      timerGoalSeconds,
      onRemoteToggleRun: (shouldRun) => {
        setIsChronoRunning(shouldRun);
      }
    });
  }, [
    tableSession,
    tableStage,
    chronoMode,
    isPickingTimerDuration,
    notifPrefs.liveActivityEnabled,
    isChronoRunning,
    elapsedSeconds,
    timerGoalSeconds
  ]);

  // Arm / cancel server-side APNs push wakeup for Reading Table countdown timers
  // so locking the iPhone or closing the app still delivers the 00:00 alarm!
  useEffect(() => {
    if (
      tableStage === 'reading-active' &&
      isChronoRunning &&
      chronoMode === 'timer' &&
      notifPrefs.timerAlarmEnabled
    ) {
      const remainSec = Math.max(1, timerGoalSeconds - elapsedSecondsRef.current);
      const dueAtMs = Date.now() + Math.round(remainSec * 1000);
      const totalMins = Math.max(1, Math.round(timerGoalSeconds / 60));
      void scheduleBackgroundReadingTimerPush(
        dueAtMs,
        totalMins,
        tableSession?.book.title || 'your book',
        tableSession?.book.id
      );
      return;
    }
    void cancelBackgroundReadingTimerPush();
  }, [
    tableStage,
    isChronoRunning,
    chronoMode,
    timerGoalSeconds,
    notifPrefs.timerAlarmEnabled,
    tableSession?.book.title,
    tableSession?.book.id
  ]);

  useEffect(() => {
    if (tableStage !== 'reading-active' || !isChronoRunning) return;
    lastChronoWallMsRef.current = Date.now();
    const id = window.setInterval(() => {
      const nowWall = Date.now();
      const dtSec = Math.min(14400, Math.max(0, (nowWall - lastChronoWallMsRef.current) / 1000));
      lastChronoWallMsRef.current = nowWall;

      const next = elapsedSecondsRef.current + dtSec;
      if (chronoMode === 'timer' && next >= timerGoalSeconds) {
        elapsedSecondsRef.current = timerGoalSeconds;
        setElapsedSeconds(timerGoalSeconds);
        setIsChronoRunning(false);
        setTimerAlarmTriggered(true);
        setIsTableMinimized(false);
        setIsSceneChronoMinimized(false);
        setActiveTab('shelf');
        setTableStage('confirm-stop');

        if (notifPrefs.timerAlarmEnabled !== false) {
          audioManager.startTimerAlarm();
          if (typeof document !== 'undefined' && document.hidden) {
            const minsLabel = Math.max(1, Math.round(timerGoalSeconds / 60));
            const bookLabel = tableSession?.book.title || 'your book';
            void fireLocalSystemNotification(
              "Time's Up",
              `${minsLabel}m read in "${bookLabel}". Tap to save or extend.`,
              'books-app-v3-timer-complete'
            );
          }
        } else {
          audioManager.playButtonHum();
        }
        return;
      }

      const prevDisplaySec =
        chronoMode === 'timer'
          ? Math.max(0, Math.ceil(timerGoalSeconds - elapsedSecondsRef.current))
          : Math.floor(elapsedSecondsRef.current);
      const nextDisplaySec =
        chronoMode === 'timer'
          ? Math.max(0, Math.ceil(timerGoalSeconds - next))
          : Math.floor(next);

      elapsedSecondsRef.current = next;
      // Only trigger full React UI & Lock Screen reconciliation when the visible whole second changes (1Hz instead of 5Hz!)
      if (nextDisplaySec !== prevDisplaySec) {
        setElapsedSeconds(next);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [
    tableStage,
    isChronoRunning,
    chronoMode,
    timerGoalSeconds,
    notifPrefs.timerAlarmEnabled,
    tableSession?.book.title,
    showFloatingAlert
  ]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [repositionModalBook, setRepositionModalBook] = useState<SavedBook | null>(null);
  const [overlayChoiceHighlight, setOverlayChoiceHighlight] = useState<ChronometerMode | null>(null);
  const [editingBook, setEditingBook] = useState<SavedBook | null>(null);
  const [hoveredPlacement, setHoveredPlacement] = useState<{ row: number; slot: number } | null>(null);

  useEffect(() => {
    if (tableStage !== 'choosing-mode') {
      setOverlayChoiceHighlight(null);
    }
  }, [tableStage]);

  const isTimerAlarmRinging = useSyncExternalStore(
    audioManager.subscribeTimerAlarm,
    () => audioManager.isTimerAlarmRinging(),
    () => false
  );

  useEffect(() => {
    if (tableStage !== 'confirm-stop') {
      audioManager.stopTimerAlarm();
    }
  }, [tableStage]);
  const [placementMode, setPlacementMode] = useState<'glide' | 'dpad'>(() => {
    if (typeof window === 'undefined') return 'glide';
    try {
      return localStorage.getItem(USER_SETTING_KEYS.placementMode) === 'dpad' ? 'dpad' : 'glide';
    } catch {
      return 'glide';
    }
  });
  const [isDraggingShelf, setIsDraggingShelf] = useState(false);

  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [dropdownSearch, setDropdownSearch] = useState('');
  const [highlightedBookId, setHighlightedBookId] = useState<number | null>(null);
  const [hoveredBookId, setHoveredBookId] = useState<number | null>(null);

  const [isBrowseMode, setIsBrowseMode] = useState(false);
  const [browseFloat, setBrowseFloat] = useState(0);
  const browseRafRef = useRef<number>(0);
  const pendingBrowseValRef = useRef<number>(0);
  const browseFloatLiveRef = useRef<number>(0);
  const browseDragRef = useRef<{
    source: 'touch' | 'pointer' | null;
    pointerId: number | null;
    startX: number;
    startY: number;
    startBrowse: number;
    dragging: boolean;
  }>({
    source: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    startBrowse: 0,
    dragging: false
  });
  const handleBrowseSliderInput = useCallback((nextVal: number) => {
    browseFloatLiveRef.current = nextVal;
    pendingBrowseValRef.current = nextVal;
    if (browseRafRef.current) return;
    browseRafRef.current = window.requestAnimationFrame(() => {
      browseRafRef.current = 0;
      setBrowseFloat(pendingBrowseValRef.current);
    });
  }, []);
  useEffect(() => {
    return () => {
      if (browseRafRef.current) window.cancelAnimationFrame(browseRafRef.current);
    };
  }, []);
  const isUserInteracting = useRef(false);

  const [isIdle, setIsIdle] = useState(false);
  const lastActivityRef = useRef(0);
  const lastPointerCoords = useRef({ x: 0, y: 0 });

  // Settings & Audio States
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [accountModalInitialTab, setAccountModalInitialTab] = useState<'signin' | 'signup'>(
    'signup'
  );
  const [placementConfirmedNonce, setPlacementConfirmedNonce] = useState(0);
  const onboardingDraftBookIdRef = useRef<number | null>(null);
  const [isGraphicsExpanded, setIsGraphicsExpanded] = useState(false);
  const [settingsPopup, setSettingsPopup] = useState<'notifications' | 'data-update' | null>(null);
  const [bgMusicEnabled, setBgMusicEnabled] = useState<boolean>(
    () => audioManager.getPreferences().bgEnabled
  );
  const [bgMusicVolume, setBgMusicVolume] = useState<number>(
    () => audioManager.getPreferences().bgVolume
  );
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(
    () => audioManager.getPreferences().sfxEnabled
  );
  const [sfxVolume, setSfxVolume] = useState<number>(
    () => audioManager.getPreferences().sfxVolume
  );

  // Persist user preferences in localStorage whenever modified so refreshes/reopens restore exact state
  useEffect(() => {
    try {
      localStorage.setItem(USER_SETTING_KEYS.lampMood, lampMood);
    } catch {
      // ignore
    }
  }, [lampMood]);

  useEffect(() => {
    try {
      localStorage.setItem(USER_SETTING_KEYS.relaxedRows, JSON.stringify(relaxedRows));
    } catch {
      // ignore
    }
  }, [relaxedRows]);

  useEffect(() => {
    try {
      localStorage.setItem(USER_SETTING_KEYS.chronoMode, chronoMode);
    } catch {
      // ignore
    }
  }, [chronoMode]);

  useEffect(() => {
    try {
      localStorage.setItem(USER_SETTING_KEYS.timerGoalSeconds, String(timerGoalSeconds));
    } catch {
      // ignore
    }
  }, [timerGoalSeconds]);

  useEffect(() => {
    try {
      localStorage.setItem(USER_SETTING_KEYS.placementMode, placementMode);
    } catch {
      // ignore
    }
  }, [placementMode]);
  const [dataSyncStatus, setDataSyncStatus] = useState<string | null>(null);
  const [isForceUpdating, setIsForceUpdating] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const graphicsSectionRef = useRef<HTMLDivElement>(null);

  const cloudAuth = useSyncExternalStore(
    cloudSyncManager.subscribe,
    cloudSyncManager.getSnapshot
  );
  useEffect(() => {
    void cloudSyncManager.init();
  }, []);

  // First-Time Interactive 3D Library Onboarding (derived state — zero setState-in-effect cascading renders!)
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [isOnboardingSessionActive, setIsOnboardingSessionActive] = useState(false);
  const [isOnboardingReplay, setIsOnboardingReplay] = useState(false);
  const [onboardingNonce, setOnboardingNonce] = useState(0);
  const [onboardingLitNonce, setOnboardingLitNonce] = useState(-1);
  const [onboardingCameraStage, setOnboardingCameraStage] =
    useState<OnboardingCameraStage>(null);
  const [onboardingLivePlaqueTitle, setOnboardingLivePlaqueTitle] = useState<string | null>(
    null
  );
  const [lampPullSignal, setLampPullSignal] = useState(0);
  const [lampPullPhase, setLampPullPhase] = useState<LampPullPhase>('idle');
  const directChainInputRef = useRef<DirectLampChainInput>(
    createInitialDirectLampChainInput()
  );

  // Returning-Reader "Welcome Back" Acorn Pull Ritual (once per calendar day; same-day refreshes open in faraway isometric view!)
  const [welcomePhase, setWelcomePhase] = useState<WelcomeRitualPhase>(() =>
    bootStartsInLampRitual ? 'awaiting-pull' : 'inactive'
  );
  const [sameDayIsoPhase, setSameDayIsoPhase] = useState<SameDayIsoIntroPhase>(() =>
    bootOpeningMode === 'isometric-far-intro' ? 'holding-far' : 'inactive'
  );
  const [welcomeBookPhrase, setWelcomeBookPhrase] = useState<string>(() =>
    pickNextWelcomeBookPhrase()
  );
  const lastHiddenWallTsRef = useRef<number>(0);

  const isAutoFirstTimeOnboarding =
    !isLoading &&
    rawBooks !== undefined &&
    rawShelves !== undefined &&
    !onboardingDismissed &&
    (isOnboardingSessionActive || (cloudAuth.user === null && rawBooks.length === 0));

  const isOnboardingOpen = isOnboardingReplay || isAutoFirstTimeOnboarding;
  const isOnboardingStudyLit = !isOnboardingOpen || onboardingLitNonce === onboardingNonce;

  const isWelcomeRitualActive =
    isSceneMounted && !isOnboardingOpen && welcomePhase !== 'inactive';
  // Stay in the distant right-side isometric view across UI interactions (theme toggle, settings, tabs,
  // book counter popover, modals) until the user touches the 3D screen itself or taps the Scroll control!
  const isSameDayIsoActive =
    isSceneMounted &&
    !isOnboardingOpen &&
    !isWelcomeRitualActive &&
    sameDayIsoPhase !== 'inactive' &&
    selectedId === null &&
    editingBook === null &&
    !isBrowseMode &&
    tableStage === 'idle' &&
    activeDeleteRun === null;
  const isHoldingFarIsometric = isSameDayIsoActive && sameDayIsoPhase === 'holding-far';
  const isStudyDimmedForLampPull =
    (isOnboardingOpen && !isOnboardingStudyLit) ||
    (isWelcomeRitualActive && welcomePhase === 'awaiting-pull');
  const isSceneForcedDarkForRitual =
    (isOnboardingOpen && !isOnboardingStudyLit) ||
    (isWelcomeRitualActive &&
      (welcomePhase === 'awaiting-pull' || welcomePhase === 'igniting-closeup'));
  const effectiveSceneTheme: 'dark' | 'light' = isSceneForcedDarkForRitual ? 'dark' : theme;
  const isCinemaDawnTransition =
    (isWelcomeRitualActive && welcomePhase === 'craning-lit') ||
    (isOnboardingOpen && isOnboardingStudyLit);
  const activeCameraStage: OnboardingCameraStage = isOnboardingOpen
    ? onboardingCameraStage
    : isWelcomeRitualActive
    ? welcomePhase === 'awaiting-pull'
      ? 'welcome-unlit'
      : welcomePhase === 'igniting-closeup'
      ? 'lamp-igniting'
      : 'welcome-lit'
    : isSameDayIsoActive
    ? sameDayIsoPhase === 'holding-far'
      ? 'isometric-far-intro'
      : 'isometric-glide-in'
    : null;
  const welcomeReaderName = useMemo(
    () => resolveWelcomeReaderName(cloudAuth.user),
    [cloudAuth.user]
  );

  // Defer background cover caching & ISBN dimension backfilling until AFTER splash, daily lamp pull, or isometric opening!
  useEffect(() => {
    if (
      isLoading ||
      isWelcomeRitualActive ||
      isSameDayIsoActive ||
      isOnboardingOpen ||
      allBooks.length === 0
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      prewarmBookCovers(allBooks);
      backfillMissingBookDimensions(allBooks);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [allBooks, isLoading, isWelcomeRitualActive, isSameDayIsoActive, isOnboardingOpen]);

  // Clear stale last-hidden timestamp on fresh load since fresh load itself runs the Welcome Back sequence
  useEffect(() => {
    try {
      localStorage.removeItem(WELCOME_LAST_HIDDEN_KEY);
    } catch {
      // ignore
    }
  }, []);

  // Pace the two-stage Welcome Back illumination after the user pulls completely & releases the brass chain:
  // 0.00s..1.15s: close-up amber filament warm-up in dark twilight while white greeting & cursive quote dissolve
  // 1.15s..4.30s: sweeping crane pullback to books (lighting dark shelf OR smoothly dawning into Light Mode!)
  useEffect(() => {
    if (isOnboardingOpen) return;
    if (welcomePhase === 'igniting-closeup') {
      const timer = window.setTimeout(() => {
        setWelcomePhase('craning-lit');
      }, 1150);
      return () => window.clearTimeout(timer);
    }
    if (welcomePhase === 'craning-lit') {
      const timer = window.setTimeout(() => {
        setWelcomePhase('inactive');
      }, 3150);
      return () => window.clearTimeout(timer);
    }
  }, [isOnboardingOpen, welcomePhase]);

  // Same-Day Refresh Distant Right-Side Isometric View:
  // Never auto-exits on a timer — remains in 'holding-far' until the 3D screen or Scroll control is touched,
  // then smoothly settles into the active shelf over 3.2s once 'gliding-in' begins!
  useEffect(() => {
    if (!isSameDayIsoActive || sameDayIsoPhase !== 'gliding-in') return;
    const timer = window.setTimeout(() => {
      setSameDayIsoPhase('inactive');
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [isSameDayIsoActive, sameDayIsoPhase]);

  // Re-activate the Welcome Back acorn pull sequence ONLY when returning on a NEW calendar day after >= 15 minutes away
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const recordDepartureTimestamp = () => {
      const now = Date.now();
      lastHiddenWallTsRef.current = now;
      try {
        localStorage.setItem(WELCOME_LAST_HIDDEN_KEY, String(now));
      } catch {
        // ignore
      }
    };

    const checkReturnFromAway = () => {
      if (document.visibilityState === 'hidden') return;
      let storedTs = lastHiddenWallTsRef.current;
      try {
        const raw = localStorage.getItem(WELCOME_LAST_HIDDEN_KEY);
        if (raw) {
          const parsed = Number(raw);
          if (Number.isFinite(parsed) && parsed > 0) {
            storedTs = storedTs > 0 ? Math.min(storedTs, parsed) : parsed;
          }
        }
        localStorage.removeItem(WELCOME_LAST_HIDDEN_KEY);
      } catch {
        // ignore
      }
      lastHiddenWallTsRef.current = 0;

      // Enforce once-per-calendar-day cord pull rule!
      if (hasPulledCordToday()) return;
      if (!storedTs || Date.now() - storedTs < WELCOME_AWAY_THRESHOLD_MS) return;
      if (
        isOnboardingOpen ||
        welcomePhase !== 'inactive' ||
        tableStage !== 'idle' ||
        editingBook !== null ||
        activeDeleteRun !== null ||
        isModalOpen ||
        modalEditingBook !== null
      ) {
        return;
      }

      setSameDayIsoPhase('inactive');
      setSelectedId(null);
      setIsFlipped(false);
      setIsBookOpen(false);
      setShowDetailsSheet(false);
      setIsActionMenuOpen(false);
      setIsDropdownOpen(false);
      setIsSettingsOpen(false);
      setIsAccountModalOpen(false);
      setIsBrowseMode(false);
      setActiveTab('shelf');
      setLampPullPhase('idle');
      setWelcomeBookPhrase(pickNextWelcomeBookPhrase());
      setWelcomePhase('awaiting-pull');
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        recordDepartureTimestamp();
      } else {
        checkReturnFromAway();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', recordDepartureTimestamp);
    window.addEventListener('pageshow', checkReturnFromAway);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', recordDepartureTimestamp);
      window.removeEventListener('pageshow', checkReturnFromAway);
    };
  }, [
    isOnboardingOpen,
    welcomePhase,
    tableStage,
    editingBook,
    activeDeleteRun,
    isModalOpen,
    modalEditingBook
  ]);

  // Persist completion flag silently to external localStorage for pre-existing users with books or cloud accounts
  useEffect(() => {
    if (onboardingDismissed || isOnboardingSessionActive || isOnboardingReplay) return;
    if (rawBooks === undefined || rawShelves === undefined) return;
    if (rawBooks.length > 0 || cloudAuth.user !== null) {
      try {
        localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
      } catch {
        // ignore
      }
    }
  }, [
    onboardingDismissed,
    isOnboardingSessionActive,
    isOnboardingReplay,
    rawBooks,
    rawShelves,
    cloudAuth.user
  ]);

  const handleOnboardingSetBrowseMode = useCallback((active: boolean) => {
    setIsBrowseMode(active);
    if (active) setBrowseFloat(0);
  }, []);

  const handleCompleteOnboarding = useCallback(() => {
    onboardingDraftBookIdRef.current = null;
    markCordPulledToday();
    setOnboardingLitNonce(onboardingNonce);
    setWelcomePhase('inactive');
    setSameDayIsoPhase('inactive');
    setLampPullPhase('idle');
    setOnboardingCameraStage(null);
    setOnboardingLivePlaqueTitle(null);
    setIsBrowseMode(false);
    setIsOnboardingSessionActive(false);
    setIsOnboardingReplay(false);
    setOnboardingDismissed(true);
    try {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    } catch {
      // ignore
    }
  }, [onboardingNonce]);

  const handleStartOnboardingReplay = useCallback(() => {
    audioManager.playButtonHum();
    setIsSettingsOpen(false);
    setIsGraphicsExpanded(false);
    setSettingsPopup(null);
    setIsDropdownOpen(false);
    setIsBrowseMode(false);
    setSelectedId(null);
    setIsFlipped(false);
    setIsBookOpen(false);
    setShowDetailsSheet(false);
    setIsActionMenuOpen(false);
    setActiveTab('shelf');
    setWelcomePhase('inactive');
    setSameDayIsoPhase('inactive');
    setLampPullPhase('idle');
    setIsOnboardingReplay(true);
    setIsOnboardingSessionActive(true);
    setOnboardingNonce((n) => n + 1);
  }, []);

  const handleExportShelfBackup = useCallback(async () => {
    audioManager.playButtonHum();
    setDataSyncStatus(null);
    try {
      const [shelvesDump, booksDump, entriesDump, sessionsDump] = await Promise.all([
        db.shelves.toArray(),
        db.books.toArray(),
        db.entries.toArray(),
        db.sessions.toArray()
      ]);

      const payload = {
        app: 'Shelf',
        backupFormatVersion: 1,
        appVersion: APP_BUILD_VERSION,
        exportedAt: Date.now(),
        prefs: {
          theme,
          bookTiltEnabled,
          isFestiveSkin,
          graphicsPref,
          bgMusicEnabled,
          bgMusicVolume,
          sfxEnabled,
          sfxVolume,
          chronoMode,
          timerGoalSeconds,
          placementMode,
          activeShelfId,
          bookReminders: notifPrefs.bookReminders || []
        },
        shelves: shelvesDump,
        books: booksDump,
        entries: entriesDump,
        sessions: sessionsDump
      };

      const jsonStr = JSON.stringify(payload);
      const dateStamp = toLocalDateKey(Date.now());
      const fileName = `books-app-v3-backup-${dateStamp}.json`;
      const blob = new Blob([jsonStr], { type: 'application/json' });

      // Prefer native iOS Share Sheet ("Save to Files") when available so Home Screen PWAs export reliably
      let sharedViaNative = false;
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          const shareFile = new File([blob], fileName, { type: 'application/json' });
          if (navigator.canShare?.({ files: [shareFile] })) {
            await navigator.share({
              files: [shareFile],
              title: 'Shelf Library Backup'
            });
            sharedViaNative = true;
          }
        } catch (err) {
          // If user simply dismissed the iOS share sheet, stop cleanly without double-downloading
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
        }
      }

      if (!sharedViaNative) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      }

      setDataSyncStatus(`✓ Backed up ${booksDump.length} book${booksDump.length === 1 ? '' : 's'}`);
    } catch {
      setDataSyncStatus('Could not export backup');
    }
  }, [
    theme,
    bookTiltEnabled,
    isFestiveSkin,
    graphicsPref,
    bgMusicEnabled,
    bgMusicVolume,
    sfxEnabled,
    sfxVolume,
    chronoMode,
    timerGoalSeconds,
    placementMode,
    activeShelfId,
    notifPrefs.bookReminders
  ]);

  const handleImportShelfBackup = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const inputEl = e.target;
      const file = inputEl.files?.[0];
      if (!file) {
        inputEl.value = '';
        return;
      }

      audioManager.playButtonHum();
      setDataSyncStatus('Restoring backup…');
      try {
        // Read file BEFORE clearing inputEl.value so iOS Safari / Home Screen PWA security-scoped File handles stay valid!
        const rawText = await readBackupFileText(file);
        if (!rawText) {
          setDataSyncStatus('Backup file is empty');
          return;
        }

        const parsed: unknown = JSON.parse(rawText);
        const restoreTs = Date.now();
        const normalized = normalizeShelfBackupPayload(parsed, restoreTs);
        if (!normalized) {
          setDataSyncStatus('Invalid backup file');
          return;
        }

        const {
          shelves: nextShelves,
          books: nextBooks,
          entries: nextEntries,
          sessions: nextSessions,
          prefs: restoredPrefs,
          targetShelfId
        } = normalized;

        await cloudSyncManager.replaceLocalLibraryFromBackup({
          shelves: nextShelves,
          books: nextBooks,
          entries: nextEntries,
          sessions: nextSessions,
          restoreTs
        });

        setPendingDeletedIds([]);
        setStoredShelfId(targetShelfId);
        try {
          localStorage.setItem('books_v3_active_shelf_id', String(targetShelfId));
          localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
        } catch {
          // ignore
        }
        markCordPulledToday(restoreTs);
        setOnboardingDismissed(true);
        setIsOnboardingSessionActive(false);
        setIsOnboardingReplay(false);
        setWelcomePhase('inactive');
        setSameDayIsoPhase('inactive');

        if (typeof restoredPrefs?.bookTiltEnabled === 'boolean') {
          setBookTiltEnabled(restoredPrefs.bookTiltEnabled);
          try {
            localStorage.setItem(
              'books_v3_tilt_enabled',
              restoredPrefs.bookTiltEnabled ? '1' : '0'
            );
          } catch {
            // ignore
          }
        }
        if (restoredPrefs?.theme === 'light' || restoredPrefs?.theme === 'dark') {
          setTheme(restoredPrefs.theme);
          audioManager.setTheme(restoredPrefs.theme);
          try {
            localStorage.setItem(USER_SETTING_KEYS.theme, restoredPrefs.theme);
          } catch {
            // ignore
          }
        }
        if (typeof restoredPrefs?.isFestiveSkin === 'boolean') {
          setIsFestiveSkin(restoredPrefs.isFestiveSkin);
          persistFestiveSkinEnabled(restoredPrefs.isFestiveSkin);
        }
        if (
          restoredPrefs?.graphicsPref === 'auto' ||
          restoredPrefs?.graphicsPref === 'low' ||
          restoredPrefs?.graphicsPref === 'balanced' ||
          restoredPrefs?.graphicsPref === 'high'
        ) {
          setGraphicsPref(restoredPrefs.graphicsPref);
          saveGraphicsPreference(restoredPrefs.graphicsPref);
        }
        if (typeof restoredPrefs?.bgMusicEnabled === 'boolean') {
          setBgMusicEnabled(restoredPrefs.bgMusicEnabled);
          audioManager.setBgEnabled(restoredPrefs.bgMusicEnabled);
        }
        if (
          typeof restoredPrefs?.bgMusicVolume === 'number' &&
          Number.isFinite(restoredPrefs.bgMusicVolume)
        ) {
          const v = Math.max(0, Math.min(1, restoredPrefs.bgMusicVolume));
          setBgMusicVolume(v);
          audioManager.setBgVolume(v);
        }
        if (typeof restoredPrefs?.sfxEnabled === 'boolean') {
          setSfxEnabled(restoredPrefs.sfxEnabled);
          audioManager.setSfxEnabled(restoredPrefs.sfxEnabled);
        }
        if (
          typeof restoredPrefs?.sfxVolume === 'number' &&
          Number.isFinite(restoredPrefs.sfxVolume)
        ) {
          const v = Math.max(0, Math.min(1, restoredPrefs.sfxVolume));
          setSfxVolume(v);
          audioManager.setSfxVolume(v);
        }
        if (restoredPrefs?.chronoMode === 'timer' || restoredPrefs?.chronoMode === 'stopwatch') {
          setChronoMode(restoredPrefs.chronoMode);
        }
        if (
          typeof restoredPrefs?.timerGoalSeconds === 'number' &&
          Number.isFinite(restoredPrefs.timerGoalSeconds) &&
          restoredPrefs.timerGoalSeconds >= 60
        ) {
          setTimerGoalSeconds(Math.round(restoredPrefs.timerGoalSeconds));
        }
        if (restoredPrefs?.placementMode === 'glide' || restoredPrefs?.placementMode === 'dpad') {
          setPlacementMode(restoredPrefs.placementMode);
        }
        if (Array.isArray(restoredPrefs?.bookReminders)) {
          const restoredRules = sanitizeBookReminderRules(restoredPrefs.bookReminders);
          setNotifPrefs((prev) => {
            const next = { ...prev, bookReminders: restoredRules };
            saveNotificationPrefs(next);
            return next;
          });
        }

        setSelectedId(null);
        setEditingBook(null);
        setHoveredPlacement(null);
        setIsBrowseMode(false);
        setActiveTab('shelf');

        const countLabel = `${nextBooks.length} book${nextBooks.length === 1 ? '' : 's'}`;
        const shelfSuffix =
          nextShelves.length > 1 ? ` across ${nextShelves.length} shelves` : '';
        setDataSyncStatus(`✓ Restored ${countLabel}${shelfSuffix}`);

        showFloatingAlert(
          {
            title: 'Library Restored',
            subtitle: `Loaded ${countLabel}${shelfSuffix}`,
            tone: 'milestone'
          },
          5600
        );

        // Smoothly dismiss the modal so <Canvas frameloop="always"> immediately renders the restored 3D shelf!
        window.setTimeout(() => {
          setSettingsPopup((curr) => (curr === 'data-update' ? null : curr));
        }, 380);
      } catch (err) {
        console.error('Shelf backup restore failed:', err);
        setDataSyncStatus('Restore failed — invalid JSON file');
      } finally {
        try {
          inputEl.value = '';
        } catch {
          // ignore
        }
      }
    },
    [showFloatingAlert]
  );

  const handleForceAppUpdate = useCallback(async () => {
    audioManager.playButtonHum();
    setIsForceUpdating(true);
    setDataSyncStatus('Fetching latest update…');
    try {
      const cleanPath = `${window.location.origin}${window.location.pathname}`;
      const baseDir = cleanPath.endsWith('/')
        ? cleanPath
        : cleanPath.replace(/\/[^/]*$/, '/');
      const explicitIndex = `${baseDir}index.html`;

      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(
          keys
            .filter((k) => k.startsWith('books-app-v3-'))
            .map((k) => window.caches.delete(k))
        );
      }

      // Overwrite WebKit's HTTP disk cache directly under the EXACT canonical start_url keys (no ?v= query!)
      // so closing & reopening the Home Screen icon never reverts to an older max-age=600 cached index.html!
      const [resBase] = await Promise.all([
        fetch(baseDir, {
          cache: 'reload',
          headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' }
        }).catch(() => null),
        fetch(explicitIndex, {
          cache: 'reload',
          headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' }
        }).catch(() => null)
      ]);

      if (resBase && resBase.ok) {
        if (typeof window !== 'undefined' && 'caches' in window) {
          const shellCache = await window.caches.open('books-app-v3-shell-v38');
          await shellCache.put(baseDir, resBase.clone()).catch(() => {});
        }
        const htmlText = await resBase.text().catch(() => '');
        const assetMatches = htmlText.match(/(?:src|href)="(\.\/assets\/[^"]+)"/g) || [];
        await Promise.all(
          assetMatches.map((m) => {
            const rel = m.replace(/^(?:src|href)="\.\//, '').replace(/"$/, '');
            return fetch(`${baseDir}${rel}`, { cache: 'reload' }).catch(() => null);
          })
        );
      }

      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }

      if (window.location.search || window.location.hash) {
        window.history.replaceState(null, '', baseDir);
      }
      window.location.reload();
    } catch {
      window.location.reload();
    }
  }, []);

  const shellRef = useRef<HTMLDivElement>(null);
  const isIOSDevice = useMemo(() => detectIsIOSDevice(), []);
  const isIOSStandalone = useMemo(() => detectIsIOSStandalone(), []);
  const [windowWidth, setWindowWidth] = useState(
    typeof window !== 'undefined' ? window.innerWidth : 1200
  );
  const [windowHeight, setWindowHeight] = useState(() => computeExactViewportHeight());

  useEffect(() => {
    // Normalize any lingering ?v=... cache-buster back to the canonical manifest start_url
    // and silently refresh WebKit's underlying HTTP disk cache for the bare start_url in production!
    if (typeof window !== 'undefined') {
      const cleanPath = `${window.location.origin}${window.location.pathname}`;
      const baseDir = cleanPath.endsWith('/')
        ? cleanPath
        : cleanPath.replace(/\/[^/]*$/, '/');
      if (window.location.search.startsWith('?v=')) {
        window.history.replaceState(null, '', baseDir);
      }
      if (import.meta.env.PROD) {
        window.setTimeout(() => {
          fetch(baseDir, { cache: 'reload' }).catch(() => {});
        }, 2600);
      }
    }

    const isTextEditableElement = (el: Element | null): el is HTMLElement => {
      if (!el) return false;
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

    const scrollActiveFieldAboveKeyboard = () => {
      const activeEl = document.activeElement;
      if (!isTextEditableElement(activeEl)) return;
      try {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      } catch {
        activeEl.scrollIntoView();
      }
    };

    // Updates live visualViewport / virtual-keyboard CSS metrics (--kb-inset, --vv-top, --vv-height)
    // WITHOUT ever shrinking --app-height or resizing the 3D WebGL <Canvas>!
    const syncKeyboardViewportOverlay = () => {
      const vv = window.visualViewport;
      const fullH =
        Number.parseInt(
          document.documentElement.style.getPropertyValue('--app-height') || '0',
          10
        ) ||
        computeExactViewportHeight() ||
        window.innerHeight ||
        800;

      const editingNow = isTextEditableElement(document.activeElement);
      if (vv) {
        const vvTop = Math.max(0, Math.round(vv.offsetTop || 0));
        const vvHeight = Math.max(180, Math.round(vv.height || fullH));
        const rawKb = Math.max(0, Math.round(fullH - (vv.height + (vv.offsetTop || 0))));
        const kbInset = rawKb > 95 || (editingNow && rawKb > 45) ? rawKb : 0;

        document.documentElement.style.setProperty('--kb-inset', `${kbInset}px`);
        document.documentElement.style.setProperty('--vv-top', `${kbInset > 0 ? vvTop : 0}px`);
        document.documentElement.style.setProperty(
          '--vv-height',
          `${kbInset > 0 ? vvHeight : fullH}px`
        );
        if (kbInset > 0 && editingNow) {
          scrollActiveFieldAboveKeyboard();
        }
      } else {
        document.documentElement.style.setProperty('--kb-inset', '0px');
        document.documentElement.style.setProperty('--vv-top', '0px');
        document.documentElement.style.setProperty('--vv-height', `${fullH}px`);
      }
    };

    const syncViewportMetrics = () => {
      if (isTextEditableElement(document.activeElement)) {
        syncKeyboardViewportOverlay();
        return;
      }

      const iosStandalone = detectIsIOSStandalone();
      const iosDevice = detectIsIOSDevice();
      const shellRect = !iosStandalone ? shellRef.current?.getBoundingClientRect() : null;
      const exactW = Math.round(
        (shellRect && shellRect.width > 100 ? shellRect.width : 0) ||
          window.innerWidth ||
          document.documentElement.clientWidth ||
          1200
      );
      const measuredH = computeExactViewportHeight();
      const exactH =
        !iosStandalone && shellRect && shellRect.height > 200
          ? Math.round(Math.min(shellRect.height, measuredH))
          : measuredH;

      setWindowWidth(exactW);
      setWindowHeight(exactH);
      document.documentElement.style.setProperty('--app-height', `${exactH}px`);

      // If an Android browser overlays a floating bottom toolbar without shrinking position:fixed inset:0,
      // lift bottom controls cleanly above that bar via --vv-bottom-offset!
      let vvBottomOverlap = 0;
      const vv = window.visualViewport;
      if (!iosDevice && vv && (!vv.scale || vv.scale <= 1.05)) {
        const containerH =
          (shellRect && shellRect.height > 200 ? shellRect.height : 0) ||
          window.innerHeight ||
          exactH;
        const visibleBottom = Math.round(vv.height + (vv.offsetTop || 0));
        const diff = Math.round(containerH - visibleBottom);
        if (diff > 0 && diff <= 150) {
          vvBottomOverlap = diff;
        }
      }
      document.documentElement.style.setProperty('--vv-bottom-offset', `${vvBottomOverlap}px`);

      if (iosStandalone) {
        document.documentElement.classList.add('ios-standalone');
        document.documentElement.style.height = `${exactH}px`;
        document.body.style.height = `${exactH}px`;
        const rootEl = document.getElementById('root');
        if (rootEl) rootEl.style.height = `${exactH}px`;
      } else {
        document.documentElement.classList.remove('ios-standalone');
        document.documentElement.style.height = '';
        document.body.style.height = '';
        const rootEl = document.getElementById('root');
        if (rootEl) rootEl.style.height = '';
      }

      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
      syncKeyboardViewportOverlay();
    };

    syncViewportMetrics();
    const t1 = window.setTimeout(syncViewportMetrics, 100);
    const t2 = window.setTimeout(syncViewportMetrics, 350);

    let ro: ResizeObserver | null = null;
    if (!detectIsIOSStandalone() && typeof ResizeObserver !== 'undefined' && shellRef.current) {
      ro = new ResizeObserver(() => {
        syncViewportMetrics();
      });
      ro.observe(shellRef.current);
    }

    const onOrientation = () => {
      syncViewportMetrics();
      window.setTimeout(syncViewportMetrics, 120);
      window.setTimeout(syncViewportMetrics, 350);
    };
    const onScrollGuard = () => {
      if (isTextEditableElement(document.activeElement)) {
        syncKeyboardViewportOverlay();
        return;
      }
      if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    };

    let focusTimerA = 0;
    let focusTimerB = 0;
    const onFocusIn = (e: FocusEvent) => {
      if (isTextEditableElement(e.target as Element | null)) {
        syncKeyboardViewportOverlay();
        window.clearTimeout(focusTimerA);
        window.clearTimeout(focusTimerB);
        focusTimerA = window.setTimeout(() => {
          syncKeyboardViewportOverlay();
          scrollActiveFieldAboveKeyboard();
        }, 120);
        focusTimerB = window.setTimeout(() => {
          syncKeyboardViewportOverlay();
          scrollActiveFieldAboveKeyboard();
        }, 340);
      }
    };
    const onFocusOut = () => {
      window.clearTimeout(focusTimerA);
      window.clearTimeout(focusTimerB);
      focusTimerA = window.setTimeout(() => {
        if (!isTextEditableElement(document.activeElement)) {
          document.documentElement.style.setProperty('--kb-inset', '0px');
          document.documentElement.style.setProperty('--vv-top', '0px');
          if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
          syncViewportMetrics();
        }
      }, 90);
    };

    window.addEventListener('resize', syncViewportMetrics);
    window.visualViewport?.addEventListener('resize', syncViewportMetrics);
    window.visualViewport?.addEventListener('scroll', syncViewportMetrics);
    window.addEventListener('orientationchange', onOrientation);
    window.addEventListener('pageshow', syncViewportMetrics);
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('focusout', onFocusOut);
    window.addEventListener('scroll', onScrollGuard, { passive: true });
    return () => {
      ro?.disconnect();
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(focusTimerA);
      window.clearTimeout(focusTimerB);
      window.removeEventListener('resize', syncViewportMetrics);
      window.visualViewport?.removeEventListener('resize', syncViewportMetrics);
      window.visualViewport?.removeEventListener('scroll', syncViewportMetrics);
      window.removeEventListener('orientationchange', onOrientation);
      window.removeEventListener('pageshow', syncViewportMetrics);
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('scroll', onScrollGuard);
    };
  }, []);

  const activeShellFogHex = effectiveSceneTheme === 'light' ? '#ffffff' : '#0e0b09';

  useEffect(() => {
    try {
      localStorage.setItem('books_v3_theme', theme);
    } catch {
      // ignore storage errors
    }
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-splash-theme', theme);
    }
    const shellHex = activeShellFogHex;
    const bgHex = isLoading
      ? theme === 'light'
        ? '#ffffff'
        : '#0e0b09'
      : shellHex;
    const metaEl = document.getElementById('theme-color-meta');
    if (metaEl) metaEl.setAttribute('content', bgHex);
    document.documentElement.style.backgroundColor = shellHex;
    document.body.style.backgroundColor = shellHex;
  }, [theme, activeShellFogHex, isLoading]);

  const isMobile = windowWidth <= 680;
  const qualityProfile = useMemo(
    () => getQualityProfile(effectiveQualityTier, isMobile),
    [effectiveQualityTier, isMobile]
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const controlsRef = useRef<any>(null);
  const pointerPos = useRef({ x: 0, y: 0 });
  const liveBookPosesRef = useRef<Map<number, LiveBookPose>>(new Map());

  const activeBook = useMemo(
    () => books.find((b) => b.id === selectedId) ?? null,
    [books, selectedId]
  );

  const entriesCountMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const e of entries) {
      map.set(e.bookId, (map.get(e.bookId) || 0) + 1);
    }
    return map;
  }, [entries]);

  const activeBookEntries = useMemo<BookPageEntry[]>(() => {
    if (selectedId === null) return [];
    return entries.filter((e) => e.bookId === selectedId);
  }, [entries, selectedId]);

  const isSelected = selectedId !== null;
  const isEditingOrAdding = isModalOpen || editingBook !== null;
  const isHoldingPlacingBook = editingBook !== null && !isModalOpen;
  const totalShelves = Math.max(3, Math.ceil((books.length || 1) / BOOKS_PER_SHELF));

  useEffect(() => {
    const startAudio = () => {
      audioManager.resume();
      audioManager.setTheme(theme);
    };
    window.addEventListener('pointerdown', startAudio, { once: true });
    window.addEventListener('keydown', startAudio, { once: true });
    return () => {
      window.removeEventListener('pointerdown', startAudio);
      window.removeEventListener('keydown', startAudio);
    };
  }, [theme]);

  const prevBrowseIndexRef = useRef(Math.round(browseFloat));
  useEffect(() => {
    const curIdx = Math.round(browseFloat);
    if (isBrowseMode && prevBrowseIndexRef.current !== curIdx) {
      audioManager.playDeepSoftWhoosh();
      prevBrowseIndexRef.current = curIdx;
    }
  }, [isBrowseMode, browseFloat]);

  useEffect(() => {
    if (lastActivityRef.current === 0) {
      lastActivityRef.current = Date.now();
    }
    const resetIdleTimer = (e?: Event) => {
      if (e && e.type === 'pointermove') {
        const pe = e as PointerEvent;
        const dx = Math.abs(pe.clientX - lastPointerCoords.current.x);
        const dy = Math.abs(pe.clientY - lastPointerCoords.current.y);
        if (dx < 3 && dy < 3) return;
        lastPointerCoords.current = { x: pe.clientX, y: pe.clientY };
      }

      lastActivityRef.current = Date.now();
      setIsIdle((prev) => (prev ? false : prev));
    };

    const events = ['pointerdown', 'pointermove', 'touchstart', 'touchmove', 'keydown', 'wheel'];
    events.forEach((ev) => window.addEventListener(ev, resetIdleTimer, { passive: true }));

    const checkInterval = setInterval(() => {
      const activeInteracting =
        activeTab !== 'shelf' ||
        isSelected ||
        isDeletingBook ||
        isTableActive ||
        isModalOpen ||
        isHoldingPlacingBook ||
        isBrowseMode ||
        isDocHidden;
      if (activeInteracting) {
        lastActivityRef.current = Date.now();
        setIsIdle((prev) => (prev ? false : prev));
      } else if (Date.now() - lastActivityRef.current > 14000) {
        setIsIdle((prev) => (prev ? prev : true));
      }
    }, 800);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, resetIdleTimer));
      clearInterval(checkInterval);
    };
  }, [
    activeTab,
    isSelected,
    isDeletingBook,
    isTableActive,
    isModalOpen,
    isHoldingPlacingBook,
    isBrowseMode,
    isDocHidden
  ]);

  const startPlacingBook = useCallback(
    (bookToPlace: SavedBook, defaultOverride?: { row: number; slot: number }) => {
      setEditingBook(bookToPlace);
      setHoveredPlacement(
        defaultOverride ?? {
          row: bookToPlace.shelfRow ?? Math.floor(totalShelves / 2),
          slot: bookToPlace.shelfIndex ?? 0
        }
      );
    },
    [totalShelves]
  );

  const handleDPadMove = (dRow: number, dSlot: number) => {
    audioManager.playSpineTick();
    setHoveredPlacement((curr) => {
      const curRow = curr?.row ?? Math.floor(totalShelves / 2);
      const curSlot = curr?.slot ?? 0;

      const newRow = THREE.MathUtils.clamp(curRow + dRow, 0, totalShelves - 1);
      const rowBooks = books.filter((b) => (b.shelfRow ?? 0) === newRow && b.id !== editingBook?.id);
      const maxSlot = rowBooks.length;

      const newSlot =
        dRow !== 0
          ? Math.min(curSlot, maxSlot)
          : THREE.MathUtils.clamp(curSlot + dSlot, 0, maxSlot);
      return { row: newRow, slot: newSlot };
    });
  };

  const sortedBooks = useMemo(() => {
    return [...books].sort((a, b) => {
      if ((a.shelfRow ?? 0) !== (b.shelfRow ?? 0)) {
        return (a.shelfRow ?? 0) - (b.shelfRow ?? 0);
      }
      return (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0);
    });
  }, [books]);

  const clampedBrowseFloat =
    sortedBooks.length > 0 ? Math.min(browseFloat, sortedBooks.length - 1) : 0;
  useLayoutEffect(() => {
    browseFloatLiveRef.current = clampedBrowseFloat;
  }, [clampedBrowseFloat]);
  const activeBrowseIndex = Math.round(clampedBrowseFloat);
  const browsedBook = sortedBooks[activeBrowseIndex] ?? null;

  const filteredBooks = useMemo(() => {
    if (!dropdownSearch.trim()) return books;
    const q = dropdownSearch.toLowerCase().trim();
    return books.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.isbn.toLowerCase().includes(q)
    );
  }, [books, dropdownSearch]);

  const shelfLayout = useMemo(() => {
    const positionsMap = new Map<
      number,
      { x: number; row: number; leanZ: number; prevId?: number; nextId?: number }
    >();
    const bookends: Array<{ row: number; rightEdgeX: number }> = [];

    for (let r = 0; r < totalShelves; r++) {
      const rowBooks = books
        .filter(
          (b) =>
            (b.shelfRow ?? 0) === r &&
            b.id !== editingBook?.id &&
            b.id !== activeDeleteRun?.book.id
        )
        .sort((a, b) => (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0));

      const isHoveredRow = isEditingOrAdding && hoveredPlacement?.row === r;
      const insertIdx = isHoveredRow ? hoveredPlacement.slot : -1;
      const ghostW = editingBook ? getBookDimensions(editingBook).thickness : 0.35;

      const thicknesses = rowBooks.map((b) => getBookDimensions(b).thickness);
      let totalW =
        thicknesses.reduce((acc, t) => acc + t, 0) + Math.max(0, rowBooks.length - 1) * BOOK_GAP;
      if (isHoveredRow) {
        totalW += ghostW + (rowBooks.length > 0 ? BOOK_GAP : 0);
      }

      const isRowRelaxed =
        bookTiltEnabled && (relaxedRows[r] ?? true) && !isHoveredRow;

      let runX = -totalW / 2;
      for (let i = 0; i <= rowBooks.length; i++) {
        if (isHoveredRow && i === insertIdx) {
          runX += ghostW + BOOK_GAP;
        }
        if (i < rowBooks.length) {
          const b = rowBooks[i];
          const t = thicknesses[i];
          let leanZ = 0;
          let extraShift = 0;
          if (isRowRelaxed && rowBooks.length >= 2 && i === rowBooks.length - 1) {
            leanZ = -0.105;
            extraShift = 0.085;
          }
          const bookX = runX + t / 2 + extraShift;
          if (b.id !== undefined) {
            positionsMap.set(b.id, {
              x: bookX,
              row: r,
              leanZ,
              prevId: i > 0 ? rowBooks[i - 1].id : undefined,
              nextId: i < rowBooks.length - 1 ? rowBooks[i + 1].id : undefined
            });
          }
          runX += t + BOOK_GAP;
        }
      }

      if (rowBooks.length > 0 && !isHoveredRow) {
        bookends.push({
          row: r,
          rightEdgeX: totalW / 2
        });
      }
    }

    return { positionsMap, bookends };
  }, [
    books,
    totalShelves,
    isEditingOrAdding,
    hoveredPlacement,
    editingBook,
    activeDeleteRun,
    relaxedRows,
    bookTiltEnabled
  ]);

  const bookShelfPositions = shelfLayout.positionsMap;

  const adaptiveNeutralShelfCamZ = useMemo(() => {
    const aspect = Math.max(0.32, windowWidth / Math.max(1, windowHeight));
    return computeAdaptiveShelfFraming(
      books,
      bookShelfPositions,
      totalShelves,
      aspect,
      isFestiveSkin ? 0.64 : 0.36
    ).camZ;
  }, [books, bookShelfPositions, totalShelves, windowWidth, windowHeight, isFestiveSkin]);

  const ghostNormPos = useMemo(() => {
    if (!isHoldingPlacingBook || !hoveredPlacement) return null;
    const r = hoveredPlacement.row;
    const slot = hoveredPlacement.slot;

    const rowBooks = books
      .filter((b) => (b.shelfRow ?? 0) === r && b.id !== editingBook?.id)
      .sort((a, b) => (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0));

    const thicknesses = rowBooks.map((b) => getBookDimensions(b).thickness);
    const ghostW = editingBook ? getBookDimensions(editingBook).thickness : 0.35;
    const totalW =
      thicknesses.reduce((acc, t) => acc + t, 0) +
      Math.max(0, rowBooks.length - 1) * BOOK_GAP +
      ghostW;

    let runX = -totalW / 2;
    let gx = 0;
    for (let i = 0; i <= rowBooks.length; i++) {
      if (i === slot) {
        gx = runX + ghostW / 2;
        break;
      }
      if (i < rowBooks.length) {
        runX += thicknesses[i] + BOOK_GAP;
      }
    }

    const normX = THREE.MathUtils.clamp(gx / (SHELF_WIDTH / 2), -1, 1);
    const normY = THREE.MathUtils.clamp((r - (totalShelves - 1) / 2) / (totalShelves / 2), -1, 1);
    return { x: normX, y: normY };
  }, [isHoldingPlacingBook, hoveredPlacement, books, editingBook, totalShelves]);

  const browsedTargetPos = useMemo(() => {
    if (sortedBooks.length === 0) return null;
    const i0 = Math.floor(clampedBrowseFloat);
    const i1 = Math.min(i0 + 1, sortedBooks.length - 1);
    const frac = clampedBrowseFloat - i0;

    const b0 = sortedBooks[i0];
    const b1 = sortedBooks[i1];
    if (!b0 || !b1 || b0.id === undefined || b1.id === undefined) return null;

    const pos0 = bookShelfPositions.get(b0.id) || { x: 0, row: 0 };
    const pos1 = bookShelfPositions.get(b1.id) || { x: 0, row: 0 };

    const shelfTopY0 =
      (pos0.row - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 + SHELF_THICKNESS / 2;
    const shelfTopY1 =
      (pos1.row - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 + SHELF_THICKNESS / 2;

    const dim0 = getBookDimensions(b0);
    const dim1 = getBookDimensions(b1);
    const lift0 = Math.min(
      0.44,
      Math.max(0.03, SHELF_HEIGHT_GAP - SHELF_THICKNESS - dim0.height - 0.47)
    );
    const lift1 = Math.min(
      0.44,
      Math.max(0.03, SHELF_HEIGHT_GAP - SHELF_THICKNESS - dim1.height - 0.47)
    );

    const y0 = shelfTopY0 + dim0.height / 2 + lift0;
    const y1 = shelfTopY1 + dim1.height / 2 + lift1;

    return {
      x: THREE.MathUtils.lerp(pos0.x, pos1.x, frac),
      y: THREE.MathUtils.lerp(y0, y1, frac),
      height: THREE.MathUtils.lerp(dim0.height, dim1.height, frac)
    };
  }, [sortedBooks, clampedBrowseFloat, bookShelfPositions, totalShelves]);

  const effectiveHoveredId =
    isBrowseMode && browsedBook && !isSelected ? browsedBook.id : hoveredBookId;

  const isBrowseRef = useRef(isBrowseMode);
  const isPlacingRef = useRef(isHoldingPlacingBook);
  const isDeletingRef = useRef(isDeletingBook || isTableActive);
  const isRitualLockedRef = useRef(
    isOnboardingOpen || isWelcomeRitualActive || isHoldingFarIsometric
  );
  const selectedIdLiveRef = useRef<number | null>(selectedId);
  const sceneInteractionRef = useRef<SceneBookInteractionState>({
    hasSelection: selectedId !== null,
    isBlocked:
      isEditingOrAdding ||
      isDeletingBook ||
      isTableActive ||
      isOnboardingOpen ||
      isWelcomeRitualActive ||
      isHoldingFarIsometric
  });
  // Sync live selection/block state synchronously in useLayoutEffect so all 60 BookMeshes read it in useFrame
  // WITHOUT invalidating React.memo(BookMesh) across the entire library when selecting a book or starting Timer!
  useLayoutEffect(() => {
    selectedIdLiveRef.current = selectedId;
    isRitualLockedRef.current =
      isOnboardingOpen || isWelcomeRitualActive || isHoldingFarIsometric;
    sceneInteractionRef.current.hasSelection = selectedId !== null;
    sceneInteractionRef.current.isBlocked =
      isEditingOrAdding ||
      isDeletingBook ||
      isTableActive ||
      isOnboardingOpen ||
      isWelcomeRitualActive ||
      isHoldingFarIsometric;
  }, [
    selectedId,
    isEditingOrAdding,
    isDeletingBook,
    isTableActive,
    isOnboardingOpen,
    isWelcomeRitualActive,
    isHoldingFarIsometric
  ]);

  const lastHoverTickRef = useRef(0);
  useEffect(() => {
    isBrowseRef.current = isBrowseMode;
    isPlacingRef.current = isHoldingPlacingBook;
    isDeletingRef.current = isDeletingBook || isTableActive;
  }, [isBrowseMode, isHoldingPlacingBook, isDeletingBook, isTableActive]);

  const handleBookHover = useCallback((id: number) => {
    if (
      !isBrowseRef.current &&
      !isPlacingRef.current &&
      !isDeletingRef.current &&
      !isRitualLockedRef.current &&
      selectedIdLiveRef.current === null
    ) {
      setHoveredBookId((prev) => {
        if (prev !== id) {
          const now = performance.now();
          if (now - lastHoverTickRef.current > 75) {
            lastHoverTickRef.current = now;
            audioManager.playSpineTick();
          }
        }
        return id;
      });
      document.body.style.cursor = 'pointer';
    }
  }, []);

  const handleBookUnhover = useCallback((id: number) => {
    if (
      !isBrowseRef.current &&
      !isPlacingRef.current &&
      !isDeletingRef.current &&
      !isRitualLockedRef.current
    ) {
      setHoveredBookId((curr) => (curr === id ? null : curr));
      document.body.style.cursor = 'default';
    }
  }, []);

  const handleBookSelect = useCallback((id: number) => {
    if (isPlacingRef.current || isDeletingRef.current || isRitualLockedRef.current) return;
    if (selectedIdLiveRef.current === id) return;
    audioManager.playDeepSoftWhoosh();
    setSameDayIsoPhase('inactive');
    setHoveredBookId(null);
    setIsFlipped(false);
    setIsBookOpen(false);
    setOpenPageIndex(0);
    setShowDetailsSheet(false);
    setIsActionMenuOpen(false);
    setIsDropdownOpen(false);
    setIsSettingsOpen(false);
    setSelectedId(id);
  }, []);

  // Open a specific book in 3D Spotlight when launching or focusing from a Book Reminder notification!
  const openBookInSpotlightById = useCallback((targetBookId: number) => {
    if (!Number.isFinite(targetBookId) || targetBookId <= 0) return;
    void db.books.get(targetBookId).then((targetBook) => {
      if (!targetBook || targetBook.id === undefined) return;
      if (typeof targetBook.shelfCollectionId === 'number' && targetBook.shelfCollectionId > 0) {
        setStoredShelfId(targetBook.shelfCollectionId);
        try {
          localStorage.setItem('books_v3_active_shelf_id', String(targetBook.shelfCollectionId));
        } catch {
          // ignore
        }
      }
      setSettingsPopup(null);
      setIsSettingsOpen(false);
      setIsAccountModalOpen(false);
      setIsModalOpen(false);
      setModalEditingBook(null);
      setBookReminderModalState({ open: false, initialBook: null, existingRule: null });
      setIsDropdownOpen(false);
      setIsBrowseMode(false);
      setIsTableMinimized(true);
      setActiveTab('shelf');
      setIsFlipped(false);
      setIsBookOpen(false);
      setOpenPageIndex(0);
      setShowDetailsSheet(false);
      setIsActionMenuOpen(false);
      setSelectedId(targetBook.id);
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawFocus = params.get('focusBookId');
    if (rawFocus) {
      const parsedId = Number(rawFocus);
      const cleanPath = `${window.location.origin}${window.location.pathname}`;
      const baseDir = cleanPath.endsWith('/') ? cleanPath : cleanPath.replace(/\/[^/]*$/, '/');
      window.history.replaceState(null, '', baseDir);
      if (Number.isFinite(parsedId) && parsedId > 0) {
        openBookInSpotlightById(parsedId);
      }
    }

    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; bookId?: number } | null;
      if (data?.type === 'SHELF_NOTIFICATION_OPEN_BOOK' && typeof data.bookId === 'number') {
        audioManager.playDeepSoftWhoosh();
        openBookInSpotlightById(data.bookId);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [openBookInSpotlightById]);

  const handleToggleLampMood = useCallback(() => {
    if (isOnboardingOpen && onboardingLitNonce !== onboardingNonce) {
      // First-time ignition of the unlit onboarding study: reveal in warm golden tungsten candlelight!
      markCordPulledToday();
      setOnboardingLitNonce(onboardingNonce);
      setLampMood('warm');
      return;
    }
    if (!isOnboardingOpen && welcomePhase === 'awaiting-pull') {
      // Returning-reader daily Welcome Back ignition: stamp today's date & illuminate Night or Day shelf!
      markCordPulledToday();
      setLampMood('warm');
      setWelcomePhase('igniting-closeup');
      audioManager.setTheme(theme);
      return;
    }
    setOnboardingLitNonce(onboardingNonce);
    setLampMood((curr) => (curr === 'warm' ? 'bright' : curr === 'bright' ? 'candle' : 'warm'));
  }, [isOnboardingOpen, onboardingLitNonce, onboardingNonce, welcomePhase, theme]);

  const handleToggleRowLean = useCallback(
    (row: number) => {
      if (!bookTiltEnabled) return;
      setRelaxedRows((prev) => ({ ...prev, [row]: !(prev[row] ?? true) }));
    },
    [bookTiltEnabled]
  );

  const handleSelectShelfCollection = useCallback((shelfId: number) => {
    setStoredShelfId(shelfId);
    try {
      localStorage.setItem('books_v3_active_shelf_id', String(shelfId));
    } catch {
      // ignore
    }
    setSelectedId(null);
    setEditingBook(null);
    setHoveredPlacement(null);
    setIsBrowseMode(false);
    setBrowseFloat(0);
    setTableStage('idle');
    setTableSession(null);
    setIsChronoRunning(false);
    setActiveTab('shelf');
  }, []);

  const handleCreateShelfCollection = useCallback(
    async (name: string) => {
      const newShelfId = await db.shelves.add({
        name,
        createdAt: Date.now()
      });
      handleSelectShelfCollection(newShelfId);
    },
    [handleSelectShelfCollection]
  );

  const handleCreateShelfInlineForTransfer = useCallback(async (name: string): Promise<number> => {
    const newShelfId = await db.shelves.add({
      name,
      createdAt: Date.now()
    });
    return newShelfId;
  }, []);

  const bookCountByShelfMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const s of shelves) {
      if (s.id !== undefined) map.set(s.id, 0);
    }
    for (const b of allBooks) {
      if (b.id !== undefined && pendingDeletedIds.includes(b.id)) continue;
      const sid = b.shelfCollectionId ?? defaultShelfId;
      map.set(sid, (map.get(sid) ?? 0) + 1);
    }
    return map;
  }, [shelves, allBooks, defaultShelfId, pendingDeletedIds]);

  const repositionBookSessionStats = useMemo(() => {
    if (!repositionModalBook || repositionModalBook.id === undefined) {
      return { count: 0, totalSeconds: 0 };
    }
    let count = 0;
    let totalSeconds = 0;
    for (const s of allSessions) {
      if (s.bookId === repositionModalBook.id && s.durationSeconds > 0) {
        count += 1;
        totalSeconds += s.durationSeconds;
      }
    }
    return { count, totalSeconds };
  }, [repositionModalBook, allSessions]);

  const handleTransferBookToShelf = useCallback(
    async ({
      book: srcBook,
      mode,
      targetShelfId,
      includeTimestamps
    }: {
      book: SavedBook;
      mode: ShelfTransferMode;
      targetShelfId: number;
      includeTimestamps: boolean;
    }) => {
      const dbBooks = await db.books.toArray();
      const destBooks = dbBooks.filter(
        (b) =>
          (b.shelfCollectionId ?? defaultShelfId) === targetShelfId &&
          (mode === 'duplicate' || b.id !== srcBook.id)
      );
      const destTotalShelves = Math.max(3, Math.ceil((destBooks.length + 1) / BOOKS_PER_SHELF));
      const destCenterRow = Math.floor(destTotalShelves / 2);
      const destRowBooks = destBooks
        .filter((b) => (b.shelfRow ?? 0) === destCenterRow)
        .sort((a, b) => (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0));
      const destCenterSlot =
        destRowBooks.length === 1 ? 1 : Math.floor(destRowBooks.length / 2);
      const targetShelfName =
        shelves.find((s) => s.id === targetShelfId)?.name || 'Selected Shelf';

      if (mode === 'move') {
        if (srcBook.id === undefined) return;
        const movingId = srcBook.id;
        const oldShelfId = srcBook.shelfCollectionId ?? defaultShelfId;
        const oldRow = srcBook.shelfRow ?? 0;

        await db.transaction('rw', db.books, db.sessions, async () => {
          const orderedDest = [...destRowBooks];
          orderedDest.splice(destCenterSlot, 0, srcBook);
          for (let i = 0; i < orderedDest.length; i++) {
            const b = orderedDest[i];
            if (b.id === movingId) {
              await db.books.update(movingId, {
                shelfCollectionId: targetShelfId,
                shelfRow: destCenterRow,
                shelfIndex: i
              });
            } else if (b.id !== undefined && b.shelfIndex !== i) {
              await db.books.update(b.id, { shelfIndex: i });
            }
          }

          if (oldShelfId !== targetShelfId || oldRow !== destCenterRow) {
            const oldRowBooks = dbBooks
              .filter(
                (b) =>
                  b.id !== movingId &&
                  (b.shelfCollectionId ?? defaultShelfId) === oldShelfId &&
                  (b.shelfRow ?? 0) === oldRow
              )
              .sort((a, b) => (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0));
            for (let i = 0; i < oldRowBooks.length; i++) {
              if (oldRowBooks[i].id !== undefined && oldRowBooks[i].shelfIndex !== i) {
                await db.books.update(oldRowBooks[i].id!, { shelfIndex: i });
              }
            }
          }

          if (!includeTimestamps) {
            await db.sessions.where('bookId').equals(movingId).delete();
          }
        });

        const movedBook = await db.books.get(movingId);
        setRepositionModalBook(null);
        handleSelectShelfCollection(targetShelfId);
        if (movedBook) {
          startPlacingBook(movedBook, { row: destCenterRow, slot: destCenterSlot });
        }
        showFloatingAlert(
          {
            title: `Moved to "${targetShelfName}"`,
            subtitle: includeTimestamps
              ? 'Reading timestamps preserved · Choose a spot on shelf.'
              : 'Reading timestamps cleared · Choose a spot on shelf.',
            tone: 'milestone'
          },
          4200
        );
        return;
      }

      // Duplicate mode: mint fresh SavedBook (without id/syncId so cloudSyncManager assigns a new syncId!)
      const clonedBook: SavedBook = {
        ...srcBook,
        shelfCollectionId: targetShelfId,
        shelfRow: destCenterRow,
        shelfIndex: destCenterSlot,
        dateAdded: Date.now()
      };
      delete clonedBook.id;
      delete clonedBook.syncId;
      delete clonedBook.updatedAt;

      let createdBookId = 0;
      await db.transaction('rw', db.books, db.entries, db.sessions, async () => {
        createdBookId = await db.books.add(clonedBook);
        for (let i = 0; i < destRowBooks.length; i++) {
          const desiredIdx = i >= destCenterSlot ? i + 1 : i;
          if (destRowBooks[i].id !== undefined && destRowBooks[i].shelfIndex !== desiredIdx) {
            await db.books.update(destRowBooks[i].id!, { shelfIndex: desiredIdx });
          }
        }

        if (srcBook.id !== undefined) {
          const srcEntries = await db.entries.where('bookId').equals(srcBook.id).toArray();
          for (const entry of srcEntries) {
            const clonedEntry = { ...entry, bookId: createdBookId };
            delete clonedEntry.id;
            delete clonedEntry.syncId;
            delete clonedEntry.updatedAt;
            await db.entries.add(clonedEntry);
          }

          if (includeTimestamps) {
            const srcSessions = await db.sessions.where('bookId').equals(srcBook.id).toArray();
            for (const sess of srcSessions) {
              await db.sessions.add({
                bookId: createdBookId,
                durationSeconds: sess.durationSeconds,
                dateKey: sess.dateKey,
                mode: sess.mode,
                createdAt: sess.createdAt
              });
            }
          }
        }
      });

      const duplicatedBook = await db.books.get(createdBookId);
      setRepositionModalBook(null);
      handleSelectShelfCollection(targetShelfId);
      if (duplicatedBook) {
        startPlacingBook(duplicatedBook, { row: destCenterRow, slot: destCenterSlot });
      }
      showFloatingAlert(
        {
          title: `Duplicated to "${targetShelfName}"`,
          subtitle: includeTimestamps
            ? 'Copied with reading timestamps · Choose a spot on shelf.'
            : 'Copied without reading timestamps · Choose a spot on shelf.',
          tone: 'milestone'
        },
        4200
      );
    },
    [
      defaultShelfId,
      shelves,
      handleSelectShelfCollection,
      startPlacingBook,
      showFloatingAlert
    ]
  );

  const handleRenameShelfCollection = useCallback(async (shelfId: number, newName: string) => {
    await db.shelves.update(shelfId, { name: newName });
  }, []);

  const handleDeleteShelfCollection = useCallback(
    async (shelfId: number) => {
      if (shelves.length <= 1) return;
      const fallback = shelves.find((s) => s.id !== shelfId)?.id ?? 1;
      const booksInShelf = await db.books.toArray();
      const targetBooks = booksInShelf.filter(
        (b) => (b.shelfCollectionId ?? defaultShelfId) === shelfId
      );
      const deletedBookIdSet = new Set<number>();
      for (const b of targetBooks) {
        if (b.id !== undefined) deletedBookIdSet.add(b.id);
      }
      await db.transaction('rw', db.shelves, db.books, db.entries, db.sessions, async () => {
        for (const b of targetBooks) {
          if (b.id !== undefined) {
            await db.entries.where('bookId').equals(b.id).delete();
            await db.sessions.where('bookId').equals(b.id).delete();
            await db.books.delete(b.id);
          }
        }
        await db.shelves.delete(shelfId);
      });
      if (deletedBookIdSet.size > 0) {
        setNotifPrefs((prev) => {
          if (!prev.bookReminders?.some((r) => deletedBookIdSet.has(r.bookId))) return prev;
          const next = {
            ...prev,
            bookReminders: prev.bookReminders.filter((r) => !deletedBookIdSet.has(r.bookId))
          };
          saveNotificationPrefs(next);
          return next;
        });
      }
      if (activeShelfId === shelfId) {
        setStoredShelfId(fallback);
        try {
          localStorage.setItem('books_v3_active_shelf_id', String(fallback));
        } catch {
          // ignore
        }
      }
    },
    [shelves, defaultShelfId, activeShelfId]
  );

  const handleChangeOpenPageIndex = useCallback((nextIdx: number) => {
    setOpenPageIndex((curr) => {
      if (nextIdx !== curr) {
        setPageTurnSignal((s) => s + (nextIdx > curr ? 1 : -1));
      }
      return nextIdx;
    });
  }, []);

  const handleTurn3DOpenPage = useCallback(
    (delta: number) => {
      if (activeBookEntries.length <= 1) return;
      const safe = Math.min(openPageIndex, activeBookEntries.length - 1);
      const next = THREE.MathUtils.clamp(safe + delta, 0, activeBookEntries.length - 1);
      if (next !== safe) {
        audioManager.playPageTurn();
        handleChangeOpenPageIndex(next);
      }
    },
    [activeBookEntries.length, openPageIndex, handleChangeOpenPageIndex]
  );

  // Default newly added books to the CENTER shelf & middle slot!
  const handleSaveNewBook = async (payload: AddBookSavePayload) => {
    audioManager.playButtonHum();
    const {
      resolvedBook,
      pageCount,
      format,
      bindingFinish,
      readingStatus,
      rating,
      personalNotes,
      spineUrl,
      spineDominantColor
    } = payload;

    const centerRow = Math.floor(totalShelves / 2);
    const centerRowBooks = books
      .filter((b) => (b.shelfRow ?? 0) === centerRow)
      .sort((a, b) => (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0));
    const centerSlot =
      centerRowBooks.length === 1 ? 1 : Math.floor(centerRowBooks.length / 2);

    const newId = await db.books.add({
      shelfCollectionId: activeShelfId,
      title: resolvedBook.title,
      author: resolvedBook.author,
      isbn: resolvedBook.isbn,
      coverUrl: resolvedBook.coverUrl,
      ...(resolvedBook.coverDataUrl ? { coverDataUrl: resolvedBook.coverDataUrl } : {}),
      ...(spineUrl ? { spineUrl } : {}),
      ...(spineDominantColor ? { extractedColor: spineDominantColor } : {}),
      color: spineDominantColor || (theme === 'light' ? '#8a5c38' : '#4a372c'),
      rating,
      review: resolvedBook.blurb || '',
      personalNotes: personalNotes || '',
      pageCount,
      format,
      bindingFinish,
      readingStatus,
      shelfRow: centerRow,
      shelfIndex: centerSlot,
      dateAdded: Date.now(),
      ...(resolvedBook.customHeight ? { customHeight: resolvedBook.customHeight } : {}),
      ...(resolvedBook.customDepth ? { customDepth: resolvedBook.customDepth } : {}),
      ...(resolvedBook.customThickness ? { customThickness: resolvedBook.customThickness } : {})
    });

    if ((resolvedBook.coverUrl || resolvedBook.isbn) && !resolvedBook.coverDataUrl) {
      cacheBookCoverLocally(
        resolvedBook.coverUrl || '',
        newId,
        resolvedBook.isbn,
        resolvedBook.coverCandidates
      ).catch(() => {});
    }

    const newlyAdded = await db.books.get(newId);
    setIsModalOpen(false);
    setActiveTab('shelf');

    if (newlyAdded) {
      startPlacingBook(newlyAdded, { row: centerRow, slot: centerSlot });
    }
    return newId;
  };

  const handleUpdateExistingBook = useCallback(async (payload: EditBookSavePayload) => {
    audioManager.playButtonHum();
    const existing = await db.books.get(payload.bookId);
    await db.books.update(payload.bookId, {
      title: payload.title,
      author: payload.author,
      isbn: payload.isbn,
      pageCount: payload.pageCount,
      ...(payload.currentPage !== undefined ? { currentPage: payload.currentPage } : {}),
      format: payload.format,
      readingStatus: payload.readingStatus,
      rating: payload.rating,
      personalNotes: payload.personalNotes,
      review: payload.review,
      spineUrl: payload.spineUrl,
      ...(payload.spineDominantColor && !existing?.extractedColor
        ? { extractedColor: payload.spineDominantColor }
        : {})
    });
    setModalEditingBook(null);
  }, []);

  const handleMoveBook = async (bookToMove: SavedBook, newRow: number, newSlot: number) => {
    if (!bookToMove.id) return;
    const oldRow = bookToMove.shelfRow ?? 0;
    const targetShelfCollId = bookToMove.shelfCollectionId ?? defaultShelfId;
    const dbBooks = await db.books.toArray();
    const sameCollectionBooks = dbBooks.filter(
      (b) => (b.shelfCollectionId ?? defaultShelfId) === targetShelfCollId
    );

    const targetOtherBooks = sameCollectionBooks
      .filter((b) => b.id !== bookToMove.id && (b.shelfRow ?? 0) === newRow)
      .sort((a, b) => (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0));

    targetOtherBooks.splice(newSlot, 0, bookToMove);

    const movingId = bookToMove.id;
    await db.transaction('rw', db.books, async () => {
      for (let i = 0; i < targetOtherBooks.length; i++) {
        const b = targetOtherBooks[i];
        if (b.id === movingId) {
          await db.books.update(movingId, { shelfRow: newRow, shelfIndex: i });
        } else if (b.id !== undefined && (b.shelfIndex !== i || b.shelfRow !== newRow)) {
          await db.books.update(b.id, { shelfIndex: i });
        }
      }

      if (oldRow !== newRow) {
        const oldShelfBooks = sameCollectionBooks
          .filter((b) => b.id !== bookToMove.id && (b.shelfRow ?? 0) === oldRow)
          .sort((a, b) => (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0));
        for (let i = 0; i < oldShelfBooks.length; i++) {
          if (oldShelfBooks[i].shelfIndex !== i) {
            await db.books.update(oldShelfBooks[i].id!, { shelfIndex: i });
          }
        }
      }
    });

    setHoveredPlacement(null);
  };

  const handleConfirmPlacement = async (row: number, slot: number) => {
    if (editingBook) {
      audioManager.playThump();
      const bookToMove = editingBook;
      if (onboardingDraftBookIdRef.current === bookToMove.id) {
        onboardingDraftBookIdRef.current = null;
      }
      setEditingBook(null);
      await handleMoveBook(bookToMove, row, slot);
      setPlacementConfirmedNonce((n) => n + 1);
    }
  };

  const handleDeleteBook = useCallback(
    (id?: number) => {
      if (!id || activeDeleteRun) return;
      const targetBook = books.find((b) => b.id === id);
      if (!targetBook) return;

      const fallbackRow = THREE.MathUtils.clamp(targetBook.shelfRow ?? 0, 0, totalShelves - 1);
      const pos = bookShelfPositions.get(id) ?? { x: 0, row: fallbackRow, leanZ: 0 };
      const dim = getBookDimensions(targetBook);
      const shelfTopY =
        (pos.row - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 + SHELF_THICKNESS / 2;
      const shelfBookY = shelfTopY + dim.height / 2;
      const canTargetX = THREE.MathUtils.clamp(pos.x, -4.2, 4.2);

      audioManager.playButtonHum();
      setSelectedId(null);
      setIsFlipped(false);
      setIsBookOpen(false);
      setShowDetailsSheet(false);
      setIsActionMenuOpen(false);
      setIsBrowseMode(false);
      setHoveredBookId(null);
      setHighlightedBookId(null);

      deleteRunCounterRef.current += 1;
      setActiveDeleteRun({
        runId: deleteRunCounterRef.current,
        book: targetBook,
        shelfRow: pos.row,
        startPos: [pos.x, shelfBookY, 0],
        startLeanZ: pos.leanZ,
        canTargetX
      });
    },
    [activeDeleteRun, books, totalShelves, bookShelfPositions]
  );

  const handleFinishDeleteRun = useCallback(async (deletedId: number) => {
    setPendingDeletedIds((prev) => (prev.includes(deletedId) ? prev : [...prev, deletedId]));
    setActiveDeleteRun(null);
    try {
      await db.transaction('rw', db.books, db.entries, db.sessions, async () => {
        await db.books.delete(deletedId);
        await db.entries.where('bookId').equals(deletedId).delete();
        await db.sessions.where('bookId').equals(deletedId).delete();
      });
      setNotifPrefs((prev) => {
        if (!prev.bookReminders?.some((r) => r.bookId === deletedId)) return prev;
        const next = {
          ...prev,
          bookReminders: prev.bookReminders.filter((r) => r.bookId !== deletedId)
        };
        saveNotificationPrefs(next);
        return next;
      });
    } finally {
      setTimeout(() => {
        setPendingDeletedIds((prev) => prev.filter((id) => id !== deletedId));
      }, 350);
    }
  }, []);

  const handleLaunchReadingTable = useCallback(
    (targetBook: SavedBook, fromSpotlight: boolean) => {
      if (targetBook.id === undefined || activeDeleteRun || isTableActive) return;

      // If this exact book already has an active background session minimized, expand right back into it!
      if (isTableMinimized && tableStage !== 'idle' && tableSession?.book.id === targetBook.id) {
        audioManager.playButtonHum();
        setActiveTab('shelf');
        setSelectedId(null);
        setIsFlipped(false);
        setIsBookOpen(false);
        setShowDetailsSheet(false);
        setIsActionMenuOpen(false);
        setIsTableMinimized(false);
        return;
      }

      const fallbackRow = THREE.MathUtils.clamp(targetBook.shelfRow ?? 0, 0, totalShelves - 1);
      const pos = bookShelfPositions.get(targetBook.id) ?? {
        x: 0,
        row: fallbackRow,
        leanZ: 0
      };
      const dim = getBookDimensions(targetBook);
      const shelfTopY =
        (pos.row - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 + SHELF_THICKNESS / 2;
      const shelfBookY = shelfTopY + dim.height / 2;
      const shelfWorldPos: [number, number, number] = [pos.x, shelfBookY, 0];

      const livePose = fromSpotlight ? liveBookPosesRef.current.get(targetBook.id) : undefined;
      let startPos: [number, number, number];
      let startQuat: [number, number, number, number];
      let startScale: number;

      if (livePose) {
        startPos = [livePose.pos[0], livePose.pos[1], livePose.pos[2]];
        startQuat = [livePose.quat[0], livePose.quat[1], livePose.quat[2], livePose.quat[3]];
        startScale = livePose.scale;
      } else {
        startPos = [pos.x, shelfBookY, 0];
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, pos.leanZ));
        startQuat = [q.x, q.y, q.z, q.w];
        startScale = 1.0;
      }

      audioManager.playDeepSoftWhoosh();
      setActiveTab('shelf');
      setSelectedId(null);
      setIsFlipped(false);
      setIsBookOpen(false);
      setShowDetailsSheet(false);
      setIsActionMenuOpen(false);
      setIsBrowseMode(false);
      setHoveredBookId(null);
      setHighlightedBookId(null);
      elapsedSecondsRef.current = 0;
      setElapsedSeconds(0);
      setTimerAlarmTriggered(false);
      setIsTableMinimized(false);
      setIsSceneChronoMinimized(false);
      setIsChronoRunning(false);
      setIsPickingTimerDuration(false);

      tableSessionCounterRef.current += 1;
      setTableSession({
        sessionId: tableSessionCounterRef.current,
        book: targetBook,
        shelfPos: shelfWorldPos,
        shelfLeanZ: pos.leanZ,
        startPos,
        startQuat,
        startScale
      });
      setTableStage('flying-to-table');
    },
    [
      activeDeleteRun,
      isTableActive,
      isTableMinimized,
      tableStage,
      tableSession?.book.id,
      totalShelves,
      bookShelfPositions
    ]
  );

  const handleChooseChronoMode = useCallback(
    (mode: ChronometerMode) => {
      setChronoMode(mode);
      elapsedSecondsRef.current = 0;
      setElapsedSeconds(0);
      setTimerAlarmTriggered(false);
      setIsTableMinimized(false);
      setIsSceneChronoMinimized(false);
      if (mode === 'timer') {
        setIsPickingTimerDuration(true);
        setIsChronoRunning(false);
      } else {
        liveReadingActivity.unlockFromUserGesture(notifPrefs.liveActivityEnabled !== false);
        setIsPickingTimerDuration(false);
        setIsChronoRunning(true);
      }
      setTableStage('reading-active');
    },
    [notifPrefs.liveActivityEnabled]
  );

  const handleExtendReadingTimer = useCallback(
    (extraMinutes: number) => {
      audioManager.stopTimerAlarm();
      audioManager.playButtonHum();
      audioManager.primeTimerAlarmFromGesture();
      liveReadingActivity.unlockFromUserGesture(notifPrefs.liveActivityEnabled !== false);
      setTimerGoalSeconds((prev) => prev + extraMinutes * 60);
      setTimerAlarmTriggered(false);
      setFloatingAlertBanner(null);
      setTableStage('reading-active');
      setIsChronoRunning(true);
    },
    [notifPrefs.liveActivityEnabled]
  );

  const recordSessionAndCheckMilestones = useCallback(
    async (newSession: BookReadingSession) => {
      const prevStats = computeReadingStreakStats(allSessions);
      await db.sessions.add(newSession);
      const nextStats = computeReadingStreakStats([...allSessions, newSession]);

      const unlocked = detectUnlockedMilestone(prevStats, nextStats, notifPrefs);
      if (unlocked) {
        audioManager.playMilestoneChime();
        showFloatingAlert(
          {
            title: unlocked.title,
            subtitle: unlocked.subtitle,
            tone: 'milestone'
          },
          7800
        );
        void fireLocalSystemNotification(
          unlocked.title,
          unlocked.subtitle,
          `books-app-v3-milestone-${unlocked.id}`
        );
      }

      if (hasAnyEnabledPushReminder(notifPrefs, allBooks)) {
        void syncSmartPushMetadata({
          prefs: notifPrefs,
          stats: nextStats,
          activeBookTitle: activeReadingBookTitle,
          books: allBooks,
          sessions: [...allSessions, newSession]
        });
      }
    },
    [allSessions, allBooks, notifPrefs, showFloatingAlert, activeReadingBookTitle]
  );

  const handleUpdateBookCurrentPage = useCallback(
    async (bookId: number, nextPage: number) => {
      const existing = await db.books.get(bookId);
      if (!existing) return;
      const maxPages = existing.pageCount && existing.pageCount > 0 ? existing.pageCount : 0;
      const clamped =
        maxPages > 0
          ? Math.min(maxPages, Math.max(0, Math.round(nextPage)))
          : Math.max(0, Math.round(nextPage));
      const statusPatch: Partial<SavedBook> = {};
      if (maxPages > 0 && clamped >= maxPages && existing.readingStatus !== 'finished') {
        statusPatch.readingStatus = 'finished';
      } else if (
        clamped > 0 &&
        (!existing.readingStatus || existing.readingStatus === 'unread')
      ) {
        statusPatch.readingStatus = 'reading';
      }
      await db.books.update(bookId, {
        currentPage: clamped,
        updatedAt: Date.now(),
        ...statusPatch
      });
    },
    []
  );

  const handleConfirmFinishReading = useCallback(async () => {
    audioManager.stopTimerAlarm();
    const bookId = tableSession?.book.id;
    const loggedSec = Math.round(elapsedSecondsRef.current || elapsedSeconds);
    const trimmedPage = finishPageDraft.trim();
    const parsedPage = trimmedPage !== '' ? parseInt(trimmedPage, 10) : NaN;

    setIsChronoRunning(false);
    setIsPickingTimerDuration(false);
    setTimerAlarmTriggered(false);
    setFinishPageDraft('');
    setIsTableMinimized(false);
    setFloatingAlertBanner(null);
    clearPersistedReadingSession();
    liveReadingActivity.stop();
    audioManager.playPageTurn();
    audioManager.playDeepSoftWhoosh();
    setTableStage('flying-to-shelf');

    if (bookId !== undefined && Number.isFinite(parsedPage) && parsedPage >= 0) {
      await handleUpdateBookCurrentPage(bookId, parsedPage);
    }

    if (bookId !== undefined && loggedSec >= 1) {
      await recordSessionAndCheckMilestones({
        bookId,
        durationSeconds: loggedSec,
        dateKey: toLocalDateKey(Date.now()),
        mode: chronoMode,
        createdAt: Date.now()
      });
    }
  }, [
    tableSession,
    elapsedSeconds,
    finishPageDraft,
    chronoMode,
    handleUpdateBookCurrentPage,
    recordSessionAndCheckMilestones
  ]);

  const handleAddManualReadingTime = useCallback(
    async (bookId: number, durationMinutes: number, dateKey: string) => {
      const cleanMins = Math.max(1, Math.min(720, Math.round(durationMinutes)));
      audioManager.playButtonHum();
      await recordSessionAndCheckMilestones({
        bookId,
        durationSeconds: cleanMins * 60,
        dateKey: dateKey || toLocalDateKey(Date.now()),
        mode: 'manual',
        createdAt: Date.now()
      });
    },
    [recordSessionAndCheckMilestones]
  );

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isHoldingPlacingBook) return;
    const w = windowWidth || window.innerWidth || 1;
    const h = windowHeight || window.innerHeight || 1;
    pointerPos.current = {
      x: (e.clientX / w) * 2 - 1,
      y: -(e.clientY / h) * 2 + 1
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!isHoldingPlacingBook) return;
    if (e.touches.length > 0) {
      const touch = e.touches[0];
      const w = windowWidth || window.innerWidth || 1;
      const h = windowHeight || window.innerHeight || 1;
      pointerPos.current = {
        x: (touch.clientX / w) * 2 - 1,
        y: -(touch.clientY / h) * 2 + 1
      };
    }
  };

  // Liquid Glass materials: adaptive regular glass for the floating controls layer
  // (frosted near-opaque fallback on low-tier GPUs, Reduce Transparency honored via :root attrs)
  const isLight = theme === 'light';
  const isLowGlass = qualityProfile.glassBackdropFilter === 'none';
  const uiBackdropFilter = isLowGlass ? 'none' : 'var(--lg-backdrop)';
  const uiPillBg = 'var(--lg-gloss-pill)';
  const uiPillBorder = isFestiveSkin
    ? isLight
      ? '0.5px solid rgba(52, 102, 66, 0.16)'
      : '0.5px solid rgba(223, 180, 106, 0.2)'
    : 'var(--lg-border)';
  const uiPillShadow = 'var(--lg-shadow)';

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-lg-theme', theme);
    if (isLowGlass) root.setAttribute('data-lg-low', '1');
    else root.removeAttribute('data-lg-low');
  }, [theme, isLowGlass]);

  const glossyRoundBtnStyle: React.CSSProperties = {
    width: 52,
    height: 52,
    borderRadius: '50%',
    background: uiPillBg,
    backdropFilter: uiBackdropFilter,
    WebkitBackdropFilter: uiBackdropFilter,
    border: uiPillBorder,
    boxShadow: uiPillShadow,
    color: 'var(--lg-label)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    transition:
      'transform 0.22s cubic-bezier(0.32, 0.72, 0, 1), background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease',
    padding: 0
  };

  // Preserves the exact byte-for-byte iOS safe-area calculation while lifting Android controls
  // cleanly above any floating visualViewport / gesture bar!
  const mobileBottomInset = (extraPx: number) =>
    isIOSDevice
      ? `calc(env(safe-area-inset-bottom, 16px) + ${extraPx}px)`
      : `calc(env(safe-area-inset-bottom, 0px) + var(--vv-bottom-offset, 0px) + ${extraPx + 4}px)`;

  const safeOpenIdx =
    activeBookEntries.length > 0 ? Math.min(openPageIndex, activeBookEntries.length - 1) : 0;
  const openRightEntry = activeBookEntries[safeOpenIdx];
  const openLeftEntry = safeOpenIdx > 0 ? activeBookEntries[safeOpenIdx - 1] : undefined;

  // Top bar is inaccessible & hidden while a book is displayed in spotlight, being placed, being thrown away, at the reading table, during onboarding / welcome ritual, or a saved page is expanded!
  const isTopBarLocked =
    isSelected ||
    isHoldingPlacingBook ||
    isPageModalExpanded ||
    isDeletingBook ||
    isTableActive ||
    isOnboardingOpen ||
    isWelcomeRitualActive;

  const displayChronoSeconds =
    chronoMode === 'timer'
      ? Math.max(0, Math.ceil(timerGoalSeconds - elapsedSeconds))
      : Math.floor(elapsedSeconds);

  const timerRemainFraction =
    chronoMode === 'timer' && timerGoalSeconds > 0
      ? THREE.MathUtils.clamp((timerGoalSeconds - elapsedSeconds) / timerGoalSeconds, 0, 1)
      : 1;

  const activeDisplaySeconds =
    chronoMode === 'timer' && isPickingTimerDuration ? timerGoalSeconds : displayChronoSeconds;
  const hasChronoHours = activeDisplaySeconds >= 3600;

  const dialSize = isMobile ? 166 : 242;
  const dialStroke = isMobile ? 3.0 : 3.2;
  const dialRadius = (dialSize - dialStroke * 2 - 4) / 2;
  const dialCircumference = 2 * Math.PI * dialRadius;

  // Liquid Glass tab bar: a glass "droplet" glides, stretches & can be thumb-scrubbed across segments
  const tabBarRef = useRef<HTMLDivElement>(null);
  const [tabDroplet, setTabDroplet] = useState<{ x: number; w: number } | null>(null);
  const [isTabScrubbing, setIsTabScrubbing] = useState(false);
  const [scrubDropletX, setScrubDropletX] = useState<number | null>(null);
  const tabScrubStateRef = useRef<{
    pointerId: number | null;
    startX: number;
    scrubbing: boolean;
    lastTab: AppTab;
  }>({
    pointerId: null,
    startX: 0,
    scrubbing: false,
    lastTab: activeTab
  });
  useLayoutEffect(() => {
    const bar = tabBarRef.current;
    if (!bar) return;
    const btn = bar.querySelector<HTMLElement>(`[data-tab="${activeTab}"]`);
    if (!btn) return;
    const next = { x: btn.offsetLeft, w: btn.offsetWidth };
    setTabDroplet((prev) => (prev && prev.x === next.x && prev.w === next.w ? prev : next));
  }, [activeTab, isMobile, isNavCompact, windowWidth, unseenSavedCount]);

  const handleTabBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    tabScrubStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      scrubbing: false,
      lastTab: activeTab
    };
  };

  const handleTabBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = tabScrubStateRef.current;
    if (st.pointerId !== e.pointerId || !tabBarRef.current || !tabDroplet) return;
    const dx = Math.abs(e.clientX - st.startX);
    if (!st.scrubbing && dx > 8) {
      st.scrubbing = true;
      setIsTabScrubbing(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (!st.scrubbing) return;

    const barRect = tabBarRef.current.getBoundingClientRect();
    const minX = 2.5;
    const maxX = Math.max(minX, barRect.width - tabDroplet.w - 2.5);
    const nextX = Math.min(maxX, Math.max(minX, e.clientX - barRect.left - tabDroplet.w * 0.5));
    setScrubDropletX(nextX);

    const relCenterX = e.clientX - barRect.left;
    const buttons = Array.from(
      tabBarRef.current.querySelectorAll<HTMLElement>('[data-tab]')
    );
    for (const btn of buttons) {
      const bx0 = btn.offsetLeft;
      const bx1 = bx0 + btn.offsetWidth;
      if (relCenterX >= bx0 && relCenterX <= bx1) {
        const candidate = btn.getAttribute('data-tab') as AppTab | null;
        if (candidate && candidate !== st.lastTab) {
          st.lastTab = candidate;
          audioManager.playButtonHum();
          if (candidate === 'reading-room') setRoomInitialFocus(null);
          setActiveTab(candidate);
          setIsDropdownOpen(false);
          setIsSettingsOpen(false);
        }
        break;
      }
    }
  };

  const handleTabBarPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = tabScrubStateRef.current;
    if (st.pointerId !== e.pointerId) return;
    st.pointerId = null;
    if (st.scrubbing) {
      st.scrubbing = false;
      setIsTabScrubbing(false);
      setScrubDropletX(null);
    }
  };

  return (
    <div
      ref={shellRef}
      className="shelf-app-shell"
      onPointerMove={handlePointerMove}
      onTouchMove={handleTouchMove}
      style={{
        position: isIOSStandalone ? 'absolute' : 'fixed',
        top: 0,
        left: 0,
        right: 0,
        ...(isIOSStandalone
          ? {
              height: `${windowHeight}px`,
              minHeight: 'var(--app-height, 100dvh)'
            }
          : {
              bottom: 0,
              height: '100%'
            }),
        width: '100%',
        margin: 0,
        padding: 0,
        background: activeShellFogHex,
        overflow: 'hidden',
        overscrollBehavior: 'none',
        transition: isCinemaDawnTransition
          ? 'background 2.4s cubic-bezier(0.22, 1, 0.36, 1)'
          : 'background 0.5s cubic-bezier(0.4, 0, 0.2, 1)'
      }}
    >
      <style>{`
        html, body {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          width: 100%;
          height: 100%;
          margin: 0;
          padding: 0;
          overflow: hidden;
          overscroll-behavior: none;
          background-color: ${activeShellFogHex};
          -webkit-user-select: none;
          user-select: none;
        }
        #root {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          width: 100%;
          height: 100%;
          margin: 0;
          padding: 0;
          overflow: hidden;
          background-color: ${activeShellFogHex};
        }
        html.ios-standalone,
        html.ios-standalone body,
        html.ios-standalone #root {
          position: relative;
          top: auto;
          left: auto;
          right: auto;
          bottom: auto;
          height: var(--app-height, 100dvh);
          min-height: var(--app-height, 100dvh);
        }
        .seamless-glass-scroll {
          touch-action: pan-y;
          -webkit-overflow-scrolling: touch;
          overscroll-behavior: contain;
          scrollbar-width: thin;
          scrollbar-color: rgba(var(--lg-ink), 0.16) transparent;
        }
        .seamless-glass-scroll > * {
          flex-shrink: 0;
        }
        .seamless-glass-scroll::-webkit-scrollbar {
          width: 4px;
          height: 4px;
        }
        .seamless-glass-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .seamless-glass-scroll::-webkit-scrollbar-thumb {
          background: rgba(var(--lg-ink), 0.16);
          border-radius: 9999px;
        }
        input[type=range].browse-slider {
          -webkit-appearance: none;
          appearance: none;
          width: 100%;
          min-width: 0;
          flex: 1;
          background: transparent;
          height: 32px;
          margin: 0;
          padding: 0;
          border-radius: 999px;
          outline: none;
          cursor: pointer;
          touch-action: pan-x;
        }
        input[type=range].hig-inline-vol-slider {
          -webkit-appearance: none;
          appearance: none;
          width: 100%;
          min-width: 0;
          flex: 1;
          background: transparent;
          height: 28px;
          margin: 0;
          padding: 0;
          border-radius: 999px;
          outline: none;
          cursor: pointer;
          touch-action: pan-x pan-y;
        }
        input[type=range].hig-inline-vol-slider:disabled {
          cursor: default;
        }
        input[type=range].hig-inline-vol-slider::-webkit-slider-runnable-track {
          height: 4px;
          border-radius: 999px;
          background: linear-gradient(
            90deg,
            rgba(var(--lg-ink), 0.44) 0%,
            rgba(var(--lg-ink), 0.44) var(--vol-pct, 55%),
            rgba(var(--lg-ink), 0.14) var(--vol-pct, 55%),
            rgba(var(--lg-ink), 0.14) 100%
          );
        }
        input[type=range].hig-inline-vol-slider::-moz-range-track {
          height: 4px;
          border-radius: 999px;
          background: rgba(var(--lg-ink), 0.16);
        }
        input[type=range].hig-inline-vol-slider::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 15px;
          height: 15px;
          margin-top: -5.5px;
          border-radius: 50%;
          background: #ffffff;
          box-shadow: 0 1.5px 5px rgba(0,0,0,0.24), 0 0 0 0.5px rgba(0,0,0,0.12);
          border: none;
          backface-visibility: hidden;
          transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
        }
        input[type=range].hig-inline-vol-slider:active:not(:disabled)::-webkit-slider-thumb {
          transform: scale(1.15);
        }
        input[type=range].hig-inline-vol-slider::-moz-range-thumb {
          width: 15px;
          height: 15px;
          border-radius: 50%;
          background: #ffffff;
          border: none;
          box-shadow: 0 1.5px 5px rgba(0,0,0,0.24);
          transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
        }
        input[type=range].hig-inline-vol-slider:active:not(:disabled)::-moz-range-thumb {
          transform: scale(1.15);
        }
        .seamless-glass-scroll input[type=range].browse-slider {
          touch-action: pan-x pan-y;
        }
        input[type=range].browse-slider::-webkit-slider-runnable-track {
          height: 6px;
          border-radius: 999px;
          background: rgba(var(--lg-ink), 0.16);
        }
        input[type=range].browse-slider::-moz-range-track {
          height: 6px;
          border-radius: 999px;
          background: rgba(var(--lg-ink), 0.16);
        }
        input[type=range].browse-slider::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 24px;
          height: 24px;
          margin-top: -9px;
          border-radius: 50%;
          background: #ffffff;
          box-shadow: 0 2px 7px rgba(0,0,0,0.26), 0 0 0 0.5px rgba(0,0,0,0.12);
          cursor: pointer;
          border: none;
          backface-visibility: hidden;
          transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
        }
        input[type=range].browse-slider:active::-webkit-slider-thumb {
          transform: scale(1.16);
        }
        input[type=range].browse-slider::-moz-range-thumb {
          width: 24px;
          height: 24px;
          border-radius: 50%;
          background: #ffffff;
          border: none;
          box-shadow: 0 2px 7px rgba(0,0,0,0.26);
          transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
        }
        input[type=range].browse-slider:active::-moz-range-thumb {
          transform: scale(1.16);
        }
        @media (max-width: 680px) {
          input[type="text"],
          input[type="number"],
          input[type="search"],
          textarea,
          select {
            font-size: 16px !important;
          }
        }
      `}</style>

      {/* Fallback Splash Screen (only rendered if #initial-loader is absent from index.html) */}
      {!hasHtmlInitialLoader && isLoading && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            ...(isIOSStandalone ? { height: `${windowHeight}px` } : { bottom: 0, height: '100%' }),
            width: '100%',
            background: theme === 'light' ? '#ffffff' : '#0e0b09',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            opacity: loadingFadeOut ? 0 : 1,
            transition: 'opacity 0.5s ease',
            pointerEvents: loadingFadeOut ? 'none' : 'all'
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 26 }}>
            <SplashBooksLogo width={isMobile ? 136 : 158} />
            <div
              className="splash-label"
              style={{
                color: theme === 'light' ? '#26201a' : '#f7f3ec',
                fontSize: 13,
                fontWeight: 600,
                letterSpacing: '0.22em',
                textTransform: 'uppercase'
              }}
            >
              Shelf
            </div>
          </div>
        </div>
      )}

      {/* TOP BAR (Hidden & Locked while a book is displayed in Spotlight or Placement!) */}
      <div
        className="lg-nav"
        onPointerEnter={() => {
          if (isTopBarLocked) return;
          setHoveredBookId(null);
          setHighlightedBookId(null);
          document.body.style.cursor = 'default';
        }}
        style={{
          position: 'absolute',
          top: 'calc(env(safe-area-inset-top, 0px) + 14px)',
          left: isMobile ? 14 : 28,
          right: isMobile ? 14 : 28,
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          zIndex: 65,
          opacity: isTopBarLocked ? 0 : 1,
          visibility: isTopBarLocked ? 'hidden' : 'visible',
          pointerEvents: isTopBarLocked ? 'none' : 'auto'
        }}
      >
        {/* Left: Circular Book Counter & Library Search Popover */}
        <div style={{ position: 'relative', justifySelf: 'start' }}>
          <button
            onClick={() => {
              audioManager.playButtonHum();
              setIsDropdownOpen(!isDropdownOpen);
              setHighlightedBookId(null);
              setDropdownSearch('');
            }}
            title="Library Collection"
            aria-label={`Library collection (${books.length} books)`}
            className="hig-press lg-fresnel"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: uiPillBg,
              backdropFilter: uiBackdropFilter,
              WebkitBackdropFilter: uiBackdropFilter,
              border: uiPillBorder,
              width: 44,
              height: 44,
              minWidth: 44,
              padding: 0,
              borderRadius: '50%',
              cursor: 'pointer',
              color: 'var(--lg-label)',
              boxShadow: uiPillShadow,
              fontSize: books.length >= 100 ? 11.5 : 13.5,
              fontWeight: 700,
              letterSpacing: '-0.02em',
              lineHeight: 1
            }}
          >
            <KineticCounter value={books.length} />
          </button>

          {isDropdownOpen && !isTopBarLocked && (
            <div
              className="lg-materialize lg-fresnel"
              onMouseLeave={() => setHighlightedBookId(null)}
              style={{
                position: 'absolute',
                top: 52,
                left: 0,
                transformOrigin: '22px -8px',
                width: isMobile ? Math.min(windowWidth - 28, 320) : 340,
                maxHeight: 'min(400px, calc(var(--vv-height, 100dvh) - 86px))',
                display: 'flex',
                flexDirection: 'column',
                background: 'var(--lg-glass-thick)',
                backdropFilter: 'var(--lg-backdrop-strong)',
                WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                border: uiPillBorder,
                borderRadius: 24,
                padding: '12px',
                boxShadow: 'var(--lg-shadow-float)',
                zIndex: 90,
                boxSizing: 'border-box'
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  height: 42,
                  padding: '0 12px',
                  background: 'rgba(var(--lg-ink), 0.07)',
                  border: '1px solid rgba(var(--lg-ink), 0.14)',
                  borderRadius: 12,
                  marginBottom: 10
                }}
              >
                <span style={{ color: 'var(--lg-label-2)', display: 'inline-flex', flexShrink: 0 }}>
                  <IconSearch size={15} />
                </span>
                <input
                  type="text"
                  placeholder="Search books…"
                  value={dropdownSearch}
                  onChange={(e) => setDropdownSearch(e.target.value)}
                  style={{
                    width: '100%',
                    background: 'transparent',
                    border: 'none',
                    outline: 'none',
                    color: 'var(--lg-label)',
                    fontSize: '14px'
                  }}
                />
                {dropdownSearch && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setDropdownSearch('')}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--lg-label-2)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: 4
                    }}
                  >
                    <IconXMark size={13} />
                  </button>
                )}
              </div>

              <div
                className="seamless-glass-scroll"
                style={{ overflowY: 'auto', maxHeight: 295, paddingRight: 3 }}
              >
                {filteredBooks.length === 0 ? (
                  <div style={{ padding: '20px 10px', fontSize: 12.5, color: 'var(--lg-label-3)', textAlign: 'center' }}>
                    {books.length === 0 ? 'Empty shelf' : 'No matches'}
                  </div>
                ) : (
                  filteredBooks.map((b) => (
                    <DropdownBookItem
                      key={b.id}
                      book={b}
                      entryCount={(b.id !== undefined && entriesCountMap.get(b.id)) || 0}
                      isHighlighted={highlightedBookId === b.id}
                      onHover={() => setHighlightedBookId(b.id ?? null)}
                      onLeave={() => setHighlightedBookId(null)}
                      onClick={() => {
                        audioManager.playDeepSoftWhoosh();
                        setSameDayIsoPhase('inactive');
                        setActiveTab('shelf');
                        setSelectedId(b.id ?? null);
                        setIsFlipped(false);
                        setIsBookOpen(false);
                        setIsDropdownOpen(false);
                        setHighlightedBookId(null);
                        setShowDetailsSheet(false);
                        setIsActionMenuOpen(false);
                      }}
                    />
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Center: Tab Switcher (Shelf · Room · Shelves) — Tap or Scrub Liquid Glass Lens */}
        <div
          ref={tabBarRef}
          role="tablist"
          aria-label="Sections"
          className="lg-fresnel"
          onPointerDown={handleTabBarPointerDown}
          onPointerMove={handleTabBarPointerMove}
          onPointerUp={handleTabBarPointerEnd}
          onPointerCancel={handleTabBarPointerEnd}
          style={{
            position: 'relative',
            justifySelf: 'center',
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            gap: 3,
            padding: 2.5,
            background: uiPillBg,
            backdropFilter: uiBackdropFilter,
            WebkitBackdropFilter: uiBackdropFilter,
            border: uiPillBorder,
            borderRadius: 999,
            boxShadow: uiPillShadow,
            scale: isNavCompact ? '0.92' : undefined,
            transition: 'scale 0.3s var(--lg-spring)',
            touchAction: 'none'
          }}
        >
          {tabDroplet && (
            <span
              aria-hidden="true"
              className={`lg-droplet${isTabScrubbing ? ' is-scrubbing' : ''}`}
              style={{
                width: tabDroplet.w,
                transform: `translate3d(${scrubDropletX !== null ? scrubDropletX : tabDroplet.x}px, 0, 0)`,
                ...(isFestiveSkin
                  ? {
                      background:
                        'linear-gradient(180deg, rgba(132, 198, 148, 0.46) 0%, rgba(44, 92, 58, 0.56) 52%, rgba(56, 112, 72, 0.64) 100%)',
                      border: '0.5px solid rgba(235, 196, 122, 0.32)'
                    }
                  : {})
              }}
            />
          )}
          <button
            onClick={() => {
              audioManager.playButtonHum();
              setActiveTab('shelf');
              setIsDropdownOpen(false);
            }}
            title="3D Shelf"
            data-tab="shelf"
            role="tab"
            aria-selected={activeTab === 'shelf'}
            style={{
              height: 36,
              minWidth: 44,
              justifyContent: 'center',
              padding: isMobile ? '0 14px' : '0 16px',
              borderRadius: 999,
              border: '1px solid transparent',
              cursor: 'pointer',
              fontSize: 12.5,
              fontWeight: 600,
              background: 'transparent',
              position: 'relative',
              zIndex: 1,
              color: activeTab === 'shelf' ? 'var(--lg-label)' : 'var(--lg-label-2)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              transition:
                'background-color 0.22s cubic-bezier(0.32, 0.72, 0, 1), color 0.2s ease'
            }}
          >
            <IconShelf3D size={17} />
            {!isMobile && !isNavCompact && <span>Shelf</span>}
          </button>

          <button
            onClick={() => {
              audioManager.playButtonHum();
              setRoomInitialFocus(null);
              setActiveTab('reading-room');
              setIsDropdownOpen(false);
              setIsSettingsOpen(false);
            }}
            title="Reading Room"
            data-tab="reading-room"
            role="tab"
            aria-selected={activeTab === 'reading-room'}
            style={{
              height: 36,
              minWidth: 44,
              justifyContent: 'center',
              padding: isMobile ? '0 14px' : '0 16px',
              borderRadius: 999,
              border: '1px solid transparent',
              cursor: 'pointer',
              fontSize: 12.5,
              fontWeight: 600,
              background: 'transparent',
              position: 'relative',
              zIndex: 1,
              color: activeTab === 'reading-room' ? 'var(--lg-label)' : 'var(--lg-label-2)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              transition:
                'background-color 0.22s cubic-bezier(0.32, 0.72, 0, 1), color 0.2s ease'
            }}
          >
            <IconBookOpen size={17} />
            {!isMobile && !isNavCompact && <span>Room</span>}
            {unseenSavedCount > 0 && (
              <span
                style={{
                  fontSize: 10.5,
                  padding: '1px 6px',
                  borderRadius: 999,
                  background: 'rgba(132, 169, 140, 0.26)',
                  color: 'var(--lg-accent-label)',
                  fontWeight: 700
                }}
              >
                {unseenSavedCount}
              </span>
            )}
          </button>

          <button
            onClick={() => {
              audioManager.playButtonHum();
              setActiveTab('shelves');
              setIsDropdownOpen(false);
              setIsSettingsOpen(false);
            }}
            title="Manage Shelves"
            data-tab="shelves"
            role="tab"
            aria-selected={activeTab === 'shelves'}
            style={{
              height: 36,
              minWidth: 44,
              justifyContent: 'center',
              padding: isMobile ? '0 14px' : '0 16px',
              borderRadius: 999,
              border: '1px solid transparent',
              cursor: 'pointer',
              fontSize: 12.5,
              fontWeight: 600,
              background: 'transparent',
              position: 'relative',
              zIndex: 1,
              color: activeTab === 'shelves' ? 'var(--lg-label)' : 'var(--lg-label-2)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              transition:
                'background-color 0.22s cubic-bezier(0.32, 0.72, 0, 1), color 0.2s ease'
            }}
          >
            <IconShelvesStack size={17} />
            {!isMobile && !isNavCompact && <span>Shelves</span>}
          </button>
        </div>

        {/* Right: + Add Button */}
        <button
          onClick={() => {
            audioManager.playButtonHum();
            setIsModalOpen(true);
            setIsDropdownOpen(false);
          }}
          title="Add Book"
          aria-label="Add Book"
          className="hig-press lg-fresnel"
          style={{
            justifySelf: 'end',
            height: 44,
            width: isMobile ? 44 : 'auto',
            padding: isMobile ? 0 : '0 17px',
            background: uiPillBg,
            color: 'var(--lg-label)',
            borderRadius: 999,
            border: uiPillBorder,
            fontWeight: 600,
            fontSize: 13.5,
            cursor: 'pointer',
            backdropFilter: uiBackdropFilter,
            WebkitBackdropFilter: uiBackdropFilter,
            boxShadow: uiPillShadow,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6
          }}
        >
          <IconPlus size={18} />
          {!isMobile && <span>Add</span>}
        </button>
      </div>

      {/* IN-APP DYNAMIC-ISLAND FLOATING LIVE READING PILL (When reading timer/stopwatch runs in background!) */}
      {isTableMinimized &&
        (tableStage === 'reading-active' || tableStage === 'confirm-stop') &&
        tableSession && (
          <div
            className="lg-materialize lg-fresnel"
            onClick={() => {
              audioManager.playButtonHum();
              setActiveTab('shelf');
              setSelectedId(null);
              setIsTableMinimized(false);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              ...(activeTab === 'shelf'
                ? { top: 'calc(env(safe-area-inset-top, 0px) + 62px)' }
                : { bottom: isMobile ? mobileBottomInset(14) : 22 }),
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 145,
              width: isMobile ? 'calc(100% - 28px)' : 326,
              maxWidth: 344,
              padding: '8px 11px 10px',
              borderRadius: 22,
              background: 'var(--lg-glass)',
              backdropFilter: 'var(--lg-backdrop-strong)',
              WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
              border: '1px solid rgba(223, 180, 106, 0.36)',
              boxShadow: 'var(--lg-shadow-float)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              cursor: 'pointer',
              overflow: 'hidden',
              color: 'var(--lg-label)'
            }}
          >
            {/* Mini Book Cover Badge */}
            <div
              style={{
                width: 26,
                height: 36,
                borderRadius: 5,
                overflow: 'hidden',
                flexShrink: 0,
                background:
                  tableSession.book.extractedColor || tableSession.book.color || '#6e4f35',
                border: '1px solid rgba(var(--lg-ink), 0.22)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              {(getInstantCoverSrc(tableSession.book) || tableSession.book.coverUrl) ? (
                <img
                  src={getInstantCoverSrc(tableSession.book) || tableSession.book.coverUrl}
                  alt=""
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : (
                <IconBookClosed size={13} />
              )}
            </div>

            {/* Book Title & Live Status */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: 'var(--lg-label)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {tableSession.book.title}
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--lg-label-2)', marginTop: 1 }}>
                {chronoMode === 'timer'
                  ? isChronoRunning
                    ? 'Timer running · Tap to open'
                    : 'Timer paused · Tap to open'
                  : isChronoRunning
                  ? 'Stopwatch active · Tap to open'
                  : 'Stopwatch paused · Tap to open'}
              </div>
            </div>

            {/* Live Ticking Time Readout */}
            <div
              style={{
                fontSize: 14,
                fontWeight: 700,
                fontVariantNumeric: 'tabular-nums',
                color: 'var(--lg-warm-label)',
                letterSpacing: '0.02em',
                flexShrink: 0
              }}
            >
              {formatChronometerDigits(displayChronoSeconds)}
            </div>

            {/* Quick Pause / Resume Button */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                audioManager.playButtonHum();
                if (!isChronoRunning) {
                  if (chronoMode === 'timer') {
                    audioManager.primeTimerAlarmFromGesture();
                  }
                  liveReadingActivity.unlockFromUserGesture(
                    notifPrefs.liveActivityEnabled !== false
                  );
                }
                setIsChronoRunning((r) => !r);
              }}
              title={isChronoRunning ? 'Pause' : 'Resume'}
              style={{
                width: 38,
                height: 38,
                borderRadius: '50%',
                border: '1px solid rgba(var(--lg-ink), 0.24)',
                background: isChronoRunning ? 'rgba(var(--lg-ink), 0.10)' : 'var(--lg-label)',
                color: isChronoRunning ? 'var(--lg-label)' : 'var(--lg-label-inv)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                padding: 0,
                flexShrink: 0
              }}
            >
              {isChronoRunning ? (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="5" width="4" height="14" rx="1.2" />
                  <rect x="14" y="5" width="4" height="14" rx="1.2" />
                </svg>
              ) : (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8 5.5v13l11-6.5-11-6.5z" />
                </svg>
              )}
            </button>

            {/* Live Bottom Edge Progress Bar */}
            <div
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                height: 3,
                background: 'rgba(var(--lg-ink), 0.10)'
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${
                    chronoMode === 'timer'
                      ? Math.round(timerRemainFraction * 100)
                      : Math.min(100, Math.round(((elapsedSeconds % 3600) / 3600) * 100))
                  }%`,
                  background:
                    chronoMode === 'timer'
                      ? 'linear-gradient(90deg, #d8a25e 0%, #f5e6c8 100%)'
                      : 'linear-gradient(90deg, #84a98c 0%, #cce3d1 100%)',
                  transition: 'width 0.35s linear'
                }}
              />
            </div>
          </div>
        )}

      {/* ALWAYS-MOUNTED HIDDEN BACKUP FILE INPUT */}
      <input
        ref={backupFileInputRef}
        type="file"
        accept=".json,application/json,text/plain"
        onChange={handleImportShelfBackup}
        style={{ display: 'none' }}
      />

      {/* SETTINGS SUB-POPUPS: NOTIFICATIONS & UPDATE / BACKUP / RESTORE */}
      {settingsPopup && (
        <HigSwipeSheet
          isMobile={isMobile}
          zIndex={225}
          maxWidth={364}
          uiPillBorder={uiPillBorder}
          ariaLabel={settingsPopup === 'notifications' ? 'Notifications' : 'Update and Backup'}
          onClose={() => {
            audioManager.playButtonHum();
            setSettingsPopup(null);
          }}
        >
            {/* Pinned Non-Scrolling Popup Header with Back-to-Settings & Close */}
            <div
              style={{
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: isMobile ? '8px 18px 11px' : '15px 18px 11px',
                borderBottom: '1px solid rgba(var(--lg-ink), 0.07)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  onClick={() => {
                    audioManager.playButtonHum();
                    setSettingsPopup(null);
                    setIsSettingsOpen(true);
                  }}
                  title="Back to Settings"
                  aria-label="Back to Settings"
                  className="hig-press"
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    border: '1px solid rgba(var(--lg-ink), 0.14)',
                    background: 'rgba(var(--lg-ink), 0.07)',
                    color: 'var(--lg-label)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    padding: 0
                  }}
                >
                  <IconChevronLeft size={16} />
                </button>
                <span
                  style={{
                    fontSize: 17,
                    fontWeight: 600,
                    letterSpacing: '-0.015em',
                    color: 'var(--lg-label)'
                  }}
                >
                  {settingsPopup === 'notifications' ? 'Notifications' : 'Update & Backup'}
                </span>
              </div>

              <HigCloseButton
                onClick={() => {
                  audioManager.playButtonHum();
                  setSettingsPopup(null);
                }}
              />
            </div>

            <div
              className="seamless-glass-scroll"
              style={{
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                overflowX: 'hidden',
                WebkitOverflowScrolling: 'touch',
                padding: '12px 16px 18px',
                display: 'flex',
                flexDirection: 'column',
                gap: 12
              }}
            >

            {settingsPopup === 'notifications' ? (
              <>
                {/* Daily Streak Push Section (iOS insetGrouped) */}
                <div className="hig-grouped-section">
                  <div className="hig-grouped-row no-icon-divider">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontSize: 14, fontWeight: 600 }}>Daily Streak Push</span>
                      {streakStats.currentStreak > 0 && (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: '1.5px 6.5px',
                            borderRadius: 999,
                            background: 'rgba(227, 168, 97, 0.18)',
                            color: 'var(--lg-warm-label)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 3,
                            fontVariantNumeric: 'tabular-nums'
                          }}
                        >
                          <IconFlame size={11} />
                          <span>{streakStats.currentStreak}d</span>
                        </span>
                      )}
                    </div>
                    <HigSwitch
                      checked={notifPrefs.streakReminderEnabled}
                      disabled={isPushBusy}
                      ariaLabel="Daily Streak Push"
                      onChange={() => void handleToggleStreakPush()}
                    />
                  </div>

                  <div
                    className="hig-grouped-row no-icon-divider"
                    style={{
                      flexWrap: 'wrap',
                      rowGap: 6
                    }}
                  >
                    <span style={{ fontSize: 13, color: 'var(--lg-label-2)' }}>Reminder time</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="time"
                        value={notifPrefs.reminderTime}
                        onChange={(e) => {
                          if (e.target.value) {
                            handleUpdateNotifPrefs({ reminderTime: e.target.value });
                          }
                        }}
                        style={{
                          height: 36,
                          padding: '0 10px',
                          borderRadius: 10,
                          border: '1px solid rgba(var(--lg-ink), 0.14)',
                          background: 'rgba(var(--lg-ink), 0.06)',
                          color: 'var(--lg-label)',
                          fontSize: 13,
                          fontVariantNumeric: 'tabular-nums',
                          fontFamily: 'inherit',
                          colorScheme: isLight ? 'light' : 'dark'
                        }}
                      />
                      {notifPrefs.streakReminderEnabled && (
                        <button
                          onClick={handleSendTestPush}
                          disabled={isPushBusy}
                          title="Sends in 6s so you can close the app or lock your phone"
                          className="hig-press"
                          style={{
                            height: 36,
                            padding: '0 11px',
                            borderRadius: 10,
                            border: '1px solid rgba(var(--lg-ink), 0.14)',
                            background: 'rgba(var(--lg-ink), 0.07)',
                            color: 'var(--lg-label)',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: isPushBusy ? 'wait' : 'pointer'
                          }}
                        >
                          Test (6s)
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="hig-grouped-row no-icon-divider">
                    <span style={{ fontSize: 13, color: 'var(--lg-label-2)' }}>
                      Skip if already read today
                    </span>
                    <HigSwitch
                      checked={notifPrefs.skipIfReadToday !== false}
                      ariaLabel="Skip if already read today"
                      onChange={() => {
                        audioManager.playButtonHum();
                        handleUpdateNotifPrefs({
                          skipIfReadToday: !(notifPrefs.skipIfReadToday !== false)
                        });
                      }}
                    />
                  </div>

                  {pushStatusMsg && (
                    <div
                      style={{
                        padding: '0 13px 10px',
                        fontSize: 11,
                        color: pushStatusMsg.startsWith('✓') ? 'var(--lg-accent-label)' : 'var(--lg-label-2)',
                        lineHeight: 1.32
                      }}
                    >
                      {pushStatusMsg}
                    </div>
                  )}
                </div>

                {/* Book-Specific Reading Reminders Card */}
                {(() => {
                  const validReminders = (notifPrefs.bookReminders || []).filter((r) =>
                    allBooks.some((b) => b.id === r.bookId)
                  );
                  const activeCount = validReminders.filter((r) => {
                    const b = allBooks.find((bk) => bk.id === r.bookId);
                    return r.enabled && b?.readingStatus !== 'finished';
                  }).length;

                  return (
                    <div
                      style={{
                        background: 'rgba(var(--lg-ink), 0.045)',
                        border: '1px solid rgba(var(--lg-ink), 0.10)',
                        borderRadius: 14,
                        padding: '11px 12px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 9
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 14, fontWeight: 600 }}>Book Reminders</span>
                          {activeCount > 0 && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                padding: '1px 6px',
                                borderRadius: 999,
                                background: 'rgba(132, 169, 140, 0.22)',
                                color: 'var(--lg-accent-label)'
                              }}
                            >
                              {activeCount} on
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={allBooks.length === 0}
                          onClick={() => {
                            audioManager.playButtonHum();
                            handleOpenAddBookReminderFromSettings();
                          }}
                          className="hig-press"
                          style={{
                            minHeight: 34,
                            padding: '0 11px',
                            borderRadius: 999,
                            border: '1px solid rgba(132, 169, 140, 0.45)',
                            background: 'rgba(132, 169, 140, 0.18)',
                            color: 'var(--lg-accent-label)',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: allBooks.length === 0 ? 'not-allowed' : 'pointer',
                            opacity: allBooks.length === 0 ? 0.5 : 1,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4
                          }}
                        >
                          <IconPlus size={13} />
                          <span>Add</span>
                        </button>
                      </div>

                      {validReminders.length === 0 ? (
                        <div style={{ fontSize: 12, color: 'var(--lg-label-2)', lineHeight: 1.35 }}>
                          {allBooks.length === 0
                            ? 'Add a book to your shelf to schedule reading reminders.'
                            : 'Get reminded to read specific books on chosen days or dates.'}
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {validReminders.map((rule) => {
                            const targetBook = allBooks.find((b) => b.id === rule.bookId);
                            if (!targetBook) return null;
                            const isFinished = targetBook.readingStatus === 'finished';
                            const effectiveOn = rule.enabled && !isFinished;
                            const coverSrc =
                              getInstantCoverSrc(targetBook) || targetBook.coverUrl || '';

                            return (
                              <div
                                key={rule.id}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 9,
                                  padding: '7px 8px 7px 9px',
                                  borderRadius: 11,
                                  background: 'rgba(var(--lg-ink), 0.045)',
                                  border: '1px solid rgba(var(--lg-ink), 0.09)'
                                }}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    audioManager.playButtonHum();
                                    handleOpenEditBookReminder(rule);
                                  }}
                                  className="hig-press"
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    padding: 0,
                                    border: 'none',
                                    background: 'transparent',
                                    color: 'inherit',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 9,
                                    cursor: 'pointer',
                                    textAlign: 'left'
                                  }}
                                >
                                  <span
                                    style={{
                                      width: 22,
                                      height: 31,
                                      borderRadius: 4,
                                      overflow: 'hidden',
                                      flexShrink: 0,
                                      background:
                                        targetBook.extractedColor || targetBook.color || '#6e4f35',
                                      border: '1px solid rgba(var(--lg-ink), 0.16)',
                                      display: 'inline-block'
                                    }}
                                  >
                                    {coverSrc && (
                                      <img
                                        src={coverSrc}
                                        alt=""
                                        style={{
                                          width: '100%',
                                          height: '100%',
                                          objectFit: 'cover',
                                          display: 'block'
                                        }}
                                      />
                                    )}
                                  </span>
                                  <span style={{ flex: 1, minWidth: 0, display: 'block' }}>
                                    <span
                                      style={{
                                        display: 'block',
                                        fontSize: 13,
                                        fontWeight: 600,
                                        color: effectiveOn ? 'var(--lg-label)' : 'var(--lg-label-2)',
                                        whiteSpace: 'nowrap',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis'
                                      }}
                                    >
                                      {targetBook.title}
                                    </span>
                                    <span
                                      style={{
                                        display: 'block',
                                        fontSize: 11.5,
                                        color: isFinished
                                          ? 'var(--lg-warm-label)'
                                          : 'var(--lg-label-2)',
                                        marginTop: 1,
                                        whiteSpace: 'nowrap',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis'
                                      }}
                                    >
                                      {isFinished
                                        ? 'Finished · Paused'
                                        : formatBookReminderSummary(rule)}
                                    </span>
                                  </span>
                                </button>
                                <HigSwitch
                                  checked={effectiveOn}
                                  disabled={isPushBusy || isFinished}
                                  isLight={isLight}
                                  ariaLabel={`Toggle reminder for ${targetBook.title}`}
                                  onChange={() => void handleToggleBookReminderRule(rule.id)}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Grouped System Alerts Section (Lock Screen Live Activity, Timer Alarm & Milestones) */}
                <div className="hig-grouped-section">
                  <div className="hig-grouped-row no-icon-divider">
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>Lock Screen Live Activity</div>
                      <div style={{ fontSize: 12, color: 'var(--lg-label-2)', marginTop: 2 }}>
                        Book cover &amp; live timer bar on Lock Screen
                      </div>
                    </div>
                    <HigSwitch
                      checked={notifPrefs.liveActivityEnabled !== false}
                      ariaLabel="Lock Screen Live Activity"
                      onChange={() => {
                        audioManager.playButtonHum();
                        const next = !(notifPrefs.liveActivityEnabled !== false);
                        handleUpdateNotifPrefs({ liveActivityEnabled: next });
                        if (!next) {
                          liveReadingActivity.stop();
                        }
                      }}
                    />
                  </div>

                  <div className="hig-grouped-row no-icon-divider">
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>Timer Alarm</div>
                      <div style={{ fontSize: 12, color: 'var(--lg-label-2)', marginTop: 2 }}>
                        Library chime &amp; +5m / +10m banner at 00:00
                      </div>
                    </div>
                    <HigSwitch
                      checked={notifPrefs.timerAlarmEnabled}
                      ariaLabel="Timer Alarm"
                      onChange={() => {
                        audioManager.playButtonHum();
                        handleUpdateNotifPrefs({ timerAlarmEnabled: !notifPrefs.timerAlarmEnabled });
                      }}
                    />
                  </div>

                  <div className="hig-grouped-row no-icon-divider">
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>Streak &amp; Goal Alerts</div>
                      <div style={{ fontSize: 12, color: 'var(--lg-label-2)', marginTop: 2 }}>
                        Celebrate streak days &amp; weekly goals
                      </div>
                    </div>
                    <HigSwitch
                      checked={notifPrefs.milestonesEnabled}
                      ariaLabel="Streak and Goal Alerts"
                      onChange={() => {
                        audioManager.playButtonHum();
                        handleUpdateNotifPrefs({ milestonesEnabled: !notifPrefs.milestonesEnabled });
                      }}
                    />
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* App Update Section */}
                <div className="hig-grouped-section" style={{ padding: '11px 13px', gap: 9 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--lg-label)' }}>
                      Current Version
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                        color: 'var(--lg-label-2)',
                        background: 'rgba(var(--lg-ink), 0.08)',
                        border: '1px solid rgba(var(--lg-ink), 0.12)',
                        padding: '2px 8px',
                        borderRadius: 999
                      }}
                    >
                      {APP_BUILD_VERSION}
                    </span>
                  </div>

                  <button
                    onClick={handleForceAppUpdate}
                    disabled={isForceUpdating}
                    className="hig-press"
                    style={{
                      width: '100%',
                      minHeight: 44,
                      padding: '0 14px',
                      borderRadius: 12,
                      border: '1px solid rgba(132, 169, 140, 0.42)',
                      background: 'rgba(132, 169, 140, 0.20)',
                      color: 'var(--lg-accent-label)',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: isForceUpdating ? 'default' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 7
                    }}
                  >
                    <IconSyncUpdate size={15} />
                    <span>{isForceUpdating ? 'Updating…' : 'Force Update App'}</span>
                  </button>
                </div>

                {/* Backup & Restore Section */}
                <div className="hig-grouped-section" style={{ padding: '11px 13px', gap: 9 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--lg-label)' }}>
                    Local Library Backup
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      onClick={handleExportShelfBackup}
                      className="hig-press"
                      style={{
                        flex: 1,
                        minHeight: 44,
                        padding: '0 12px',
                        borderRadius: 12,
                        border: '1px solid rgba(var(--lg-ink), 0.14)',
                        background: 'rgba(var(--lg-ink), 0.07)',
                        color: 'var(--lg-label)',
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6
                      }}
                    >
                      <IconShareExport size={15} />
                      <span>Backup</span>
                    </button>

                    <button
                      onClick={() => {
                        audioManager.playButtonHum();
                        backupFileInputRef.current?.click();
                      }}
                      className="hig-press"
                      style={{
                        flex: 1,
                        minHeight: 44,
                        padding: '0 12px',
                        borderRadius: 12,
                        border: '1px solid rgba(var(--lg-ink), 0.14)',
                        background: 'rgba(var(--lg-ink), 0.07)',
                        color: 'var(--lg-label)',
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6
                      }}
                    >
                      <IconImportRestore size={15} />
                      <span>Restore</span>
                    </button>
                  </div>

                  {dataSyncStatus && (
                    <div
                      style={{
                        fontSize: 11,
                        color: dataSyncStatus.startsWith('✓') ? 'var(--lg-accent-label)' : 'var(--lg-warm-label)',
                        textAlign: 'center',
                        fontWeight: 500
                      }}
                    >
                      {dataSyncStatus}
                    </div>
                  )}
                </div>
              </>
            )}
            </div>
        </HigSwipeSheet>
      )}

      {/* FLOATING TIMER ALARM & STREAK/GOAL MILESTONE BANNER */}
      {floatingAlertBanner && (
        <div
          className="lg-materialize lg-fresnel"
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            top: 'calc(env(safe-area-inset-top, 0px) + 14px)',
            left: '50%',
            transform: 'translateX(-50%)',
            transformOrigin: '50% 0%',
            zIndex: 240,
            width: isMobile ? 'calc(100% - 28px)' : 'auto',
            minWidth: isMobile ? 0 : 320,
            maxWidth: 420,
            padding: '10px 14px',
            borderRadius: 26,
            background:
              floatingAlertBanner.tone === 'milestone'
                ? 'var(--lg-glass-thick)'
                : 'var(--lg-glass-thick)',
            backdropFilter: 'var(--lg-backdrop-strong)',
            WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
            border:
              floatingAlertBanner.tone === 'milestone'
                ? '1px solid rgba(232, 185, 106, 0.52)'
                : '1px solid rgba(152, 198, 162, 0.48)',
            boxShadow: 'var(--lg-shadow-float)',
            display: 'flex',
            alignItems: 'center',
            gap: 11,
            color: 'var(--lg-label)'
          }}
        >
          <span
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              flexShrink: 0,
              background:
                floatingAlertBanner.tone === 'milestone'
                  ? 'rgba(232, 185, 106, 0.22)'
                  : 'rgba(132, 169, 140, 0.24)',
              border:
                floatingAlertBanner.tone === 'milestone'
                  ? '1px solid rgba(232, 185, 106, 0.46)'
                  : '1px solid rgba(164, 206, 173, 0.46)',
              color:
                floatingAlertBanner.tone === 'milestone'
                  ? 'var(--lg-warm-label)'
                  : 'var(--lg-accent-label)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            {floatingAlertBanner.tone === 'milestone' ? (
              <IconSparkles size={16} />
            ) : (
              <IconBell size={16} />
            )}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--lg-label)' }}>
              {floatingAlertBanner.title}
            </div>
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--lg-label-2)',
                marginTop: 1.5,
                lineHeight: 1.32
              }}
            >
              {floatingAlertBanner.subtitle}
            </div>
          </div>
          <HigCloseButton title="Dismiss" onClick={() => setFloatingAlertBanner(null)} />
        </div>
      )}

      {/* SHELVES COLLECTION TAB */}
      {activeTab === 'shelves' && (
        <ShelvesView
          shelves={shelves}
          activeShelfId={activeShelfId}
          allBooks={allBooks}
          allEntries={allEntries}
          isLight={isLight}
          isMobile={isMobile}
          isFestive={isFestiveSkin}
          onSelectShelf={handleSelectShelfCollection}
          onCreateShelf={handleCreateShelfCollection}
          onRenameShelf={handleRenameShelfCollection}
          onDeleteShelf={handleDeleteShelfCollection}
          onScrollCompactChange={setIsNavCompact}
        />
      )}

      {/* READING ROOM TAB */}
      {activeTab === 'reading-room' && (
        <ReadingRoomView
          books={books}
          entries={entries}
          readingSessions={readingSessions}
          shelfName={shelves.length > 1 ? activeShelfObj?.name : undefined}
          unseenSavedCount={unseenSavedCount}
          onMarkSavedPagesSeen={handleMarkSavedPagesSeen}
          onExpandedPageChange={setIsPageModalExpanded}
          isLight={isLight}
          isMobile={isMobile}
          isFestive={isFestiveSkin}
          isLowPowerUi={effectiveQualityTier === 'low'}
          initialFocus={roomInitialFocus}
          onConsumeInitialFocus={() => setRoomInitialFocus(null)}
          onScrollCompactChange={setIsNavCompact}
          streakStats={streakStats}
          notifPrefs={notifPrefs}
          pushStatusMsg={pushStatusMsg}
          isPushBusy={isPushBusy}
          onToggleStreakPush={handleToggleStreakPush}
          onUpdateNotifPrefs={handleUpdateNotifPrefs}
          onInspectOnShelf={(bookId) => {
            setActiveTab('shelf');
            setSelectedId(bookId);
            setIsFlipped(false);
            setIsBookOpen(false);
            setShowDetailsSheet(false);
            setIsActionMenuOpen(false);
          }}
          onOpenBookReader={(bookId, pageIdx = 0) => {
            setActiveTab('shelf');
            setSelectedId(bookId);
            setIsFlipped(false);
            setOpenPageIndex(pageIdx);
            setIsBookOpen(true);
            setShowDetailsSheet(false);
            setIsActionMenuOpen(false);
          }}
          onStartBookTimer={(bookId) => {
            const b = books.find((item) => item.id === bookId);
            if (b) handleLaunchReadingTable(b, false);
          }}
          onAddManualReadingTime={handleAddManualReadingTime}
          onUpdateBookCurrentPage={handleUpdateBookCurrentPage}
          onAddBookClick={() => setIsModalOpen(true)}
          bottomControlInset={isMobile ? mobileBottomInset(16) : '34px'}
        />
      )}

      {/* 3D SHELF OVERLAYS */}
      {activeTab === 'shelf' && (
        <>
          {/* Browse Mode Floating Book Title Pill */}
          {isBrowseMode &&
            browsedBook &&
            !isSelected &&
            !isHoldingPlacingBook &&
            onboardingCameraStage !== 'browse-tour' && (
            <div
              className="lg-fresnel"
              onClick={() => {
                audioManager.playDeepSoftWhoosh();
                setSelectedId(browsedBook.id!);
                setIsFlipped(false);
                setIsBookOpen(false);
                setShowDetailsSheet(false);
                setIsActionMenuOpen(false);
              }}
              style={{
                position: 'absolute',
                top: 'calc(env(safe-area-inset-top, 0px) + 66px)',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 45,
                background: uiPillBg,
                backdropFilter: 'var(--lg-backdrop-strong)',
                WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                border: uiPillBorder,
                boxShadow: uiPillShadow,
                padding: '9px 18px',
                borderRadius: 999,
                cursor: 'pointer',
                maxWidth: '88vw',
                textAlign: 'center'
              }}
            >
              <div
                style={{
                  color: 'var(--lg-label)',
                  fontSize: 13.5,
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: isMobile ? 240 : 370
                }}
              >
                {browsedBook.title}
              </div>
              <div
                style={{
                  color: 'var(--lg-label-2)',
                  fontSize: 11,
                  marginTop: 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5
                }}
              >
                <span>{browsedBook.author}</span>
                {(browsedBook.rating || 0) > 0 && (
                  <>
                    <span>·</span>
                    <HigStarRatingDisplay
                      rating={browsedBook.rating || 0}
                      size={11}
                      gap={1}
                      filledColor="#dfa95b"
                      emptyColor="rgba(255, 248, 240, 0.22)"
                    />
                  </>
                )}
              </div>
            </div>
          )}

          {/* Minimal Placement Prompt (Glide & Arrow D-Pad Modes) */}
          {isHoldingPlacingBook &&
            (placementMode === 'dpad' || !isMobile || !isDraggingShelf) && (
            <div
              className="lg-fresnel"
              style={{
                position: 'absolute',
                top: 'calc(env(safe-area-inset-top, 0px) + 22px)',
                left: '50%',
                transform: 'translateX(-50%)',
                pointerEvents: 'none',
                background: uiPillBg,
                backdropFilter: 'var(--lg-backdrop-strong)',
                WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                border: uiPillBorder,
                borderRadius: 999,
                padding: '7px 16px',
                color: 'var(--lg-label)',
                fontSize: 12,
                fontWeight: 500,
                whiteSpace: 'nowrap',
                boxShadow: uiPillShadow,
                zIndex: 85
              }}
            >
              {placementMode === 'dpad'
                ? isOnboardingOpen && onboardingCameraStage === 'second-book'
                  ? 'Book 2 of 2 · Tap ◀ ▶ ▲ ▼ arrows · Tap ✓ to place'
                  : 'Tap ◀ ▶ ▲ ▼ arrows to position · Tap ✓ to place'
                : isOnboardingOpen && onboardingCameraStage === 'first-book'
                ? isMobile
                  ? 'Book 1 of 2 · Hold & drag shelves · Release to place'
                  : 'Book 1 of 2 · Glide over shelves · Click to place'
                : isMobile
                ? 'Hold & drag to position · Release to place'
                : 'Glide over shelves · Click to place'}
            </div>
          )}

          {/* D-Pad Controller */}
          {isHoldingPlacingBook && placementMode === 'dpad' && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                bottom: isMobile ? mobileBottomInset(84) : 96,
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 85
              }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 50px)',
                  gridTemplateRows: 'repeat(3, 50px)',
                  gap: 6,
                  background: uiPillBg,
                  backdropFilter: 'var(--lg-backdrop-strong)',
                  WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                  padding: 8,
                  borderRadius: 24,
                  border: uiPillBorder,
                  boxShadow: uiPillShadow
                }}
              >
                <div />
                <button
                  type="button"
                  aria-label="Move shelf up"
                  onClick={() => handleDPadMove(1, 0)}
                  style={{
                    background: 'rgba(var(--lg-ink), 0.1)',
                    border: '1px solid rgba(var(--lg-ink), 0.2)',
                    borderRadius: 14,
                    color: 'var(--lg-label)',
                    fontSize: 17,
                    cursor: 'pointer'
                  }}
                >
                  ▲
                </button>
                <div />

                <button
                  type="button"
                  aria-label="Move slot left"
                  onClick={() => handleDPadMove(0, -1)}
                  style={{
                    background: 'rgba(var(--lg-ink), 0.1)',
                    border: '1px solid rgba(var(--lg-ink), 0.2)',
                    borderRadius: 14,
                    color: 'var(--lg-label)',
                    fontSize: 17,
                    cursor: 'pointer'
                  }}
                >
                  ◀
                </button>

                <button
                  type="button"
                  aria-label="Confirm placement"
                  onClick={async () => {
                    if (editingBook) {
                      const target = hoveredPlacement ?? {
                        row: editingBook.shelfRow ?? Math.floor(totalShelves / 2),
                        slot: editingBook.shelfIndex ?? 0
                      };
                      await handleConfirmPlacement(target.row, target.slot);
                    }
                  }}
                  title="Confirm Placement"
                  style={{
                    background: 'rgba(132, 169, 140, 0.36)',
                    border: '1.5px solid rgba(158, 199, 167, 0.75)',
                    borderRadius: '50%',
                    color: 'var(--lg-label)',
                    fontSize: 20,
                    fontWeight: 700,
                    cursor: 'pointer',
                    boxShadow: '0 0 14px rgba(132, 169, 140, 0.4), inset 0 1px 1px rgba(255, 255, 255, 0.7)'
                  }}
                >
                  ✓
                </button>

                <button
                  type="button"
                  aria-label="Move slot right"
                  onClick={() => handleDPadMove(0, 1)}
                  style={{
                    background: 'rgba(var(--lg-ink), 0.1)',
                    border: '1px solid rgba(var(--lg-ink), 0.2)',
                    borderRadius: 14,
                    color: 'var(--lg-label)',
                    fontSize: 17,
                    cursor: 'pointer'
                  }}
                >
                  ▶
                </button>

                <div />
                <button
                  type="button"
                  aria-label="Move shelf down"
                  onClick={() => handleDPadMove(-1, 0)}
                  style={{
                    background: 'rgba(var(--lg-ink), 0.1)',
                    border: '1px solid rgba(var(--lg-ink), 0.2)',
                    borderRadius: 14,
                    color: 'var(--lg-label)',
                    fontSize: 17,
                    cursor: 'pointer'
                  }}
                >
                  ▼
                </button>
                <div />
              </div>
            </div>
          )}

          {/* RESTORED ORIGINAL CLEAR WHITE SVG PLACEMENT MODE DOCK */}
          {isHoldingPlacingBook && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                bottom: isMobile ? mobileBottomInset(16) : 26,
                left: '50%',
                transform: 'translateX(-50%)',
                display: 'flex',
                alignItems: 'center',
                gap: 16,
                zIndex: 90
              }}
            >
              <button
                onClick={() => {
                  audioManager.playButtonHum();
                  setPlacementMode('glide');
                }}
                title="Glide Mode"
                className="lg-glass-btn" style={{
                  ...glossyRoundBtnStyle,
                  background: placementMode === 'glide' ? 'var(--lg-selected-solid)' : uiPillBg,
                  border:
                    placementMode === 'glide'
                      ? 'var(--lg-border-selected)'
                      : uiPillBorder,
                  boxShadow:
                    placementMode === 'glide'
                      ? 'var(--lg-shadow-selected)'
                      : uiPillShadow,
                  transform: placementMode === 'glide' ? 'scale(1.06)' : 'scale(1.0)'
                }}
              >
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 2v9" />
                  <path d="m9 5 3-3 3 3" />
                  <path d="M7 11.5a2.5 2.5 0 0 1 5 0V12h1a2 2 0 0 1 2 2v1a2 2 0 0 1 2 2v1a5 5 0 0 1-10 0v-6.5Z" />
                </svg>
              </button>

              <button
                onClick={() => {
                  audioManager.playButtonHum();
                  setPlacementMode('dpad');
                }}
                title="D-Pad Mode"
                className="lg-glass-btn" style={{
                  ...glossyRoundBtnStyle,
                  background: placementMode === 'dpad' ? 'var(--lg-selected-solid)' : uiPillBg,
                  border:
                    placementMode === 'dpad'
                      ? 'var(--lg-border-selected)'
                      : uiPillBorder,
                  boxShadow:
                    placementMode === 'dpad'
                      ? 'var(--lg-shadow-selected)'
                      : uiPillShadow,
                  transform: placementMode === 'dpad' ? 'scale(1.06)' : 'scale(1.0)'
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 3l3 3.5h-2.2v3.7h-1.6V6.5H9L12 3z" />
                  <path d="M12 21l-3-3.5h2.2v-3.7h1.6v3.7H15L12 21z" />
                  <path d="M3 12l3.5-3v2.2h3.7v1.6H6.5V15L3 12z" />
                  <path d="M21 12l-3.5 3v-2.2h-3.7v-1.6h3.7V9L21 12z" />
                </svg>
              </button>

              {!isOnboardingOpen && editingBook && (
                <button
                  type="button"
                  onClick={() => {
                    audioManager.playButtonHum();
                    setRepositionModalBook(editingBook);
                  }}
                  title="Move or Duplicate to Another Shelf"
                  aria-label="Move or Duplicate to Another Shelf"
                  className="lg-glass-btn"
                  style={{
                    ...glossyRoundBtnStyle,
                    background: uiPillBg,
                    border: uiPillBorder,
                    boxShadow: uiPillShadow
                  }}
                >
                  <IconShelvesStack size={19} />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  audioManager.playButtonHum();
                  const cancelledId = editingBook?.id;
                  if (editingBook) setEditingBook(null);
                  setHoveredPlacement(null);
                  if (
                    cancelledId !== undefined &&
                    onboardingDraftBookIdRef.current === cancelledId
                  ) {
                    onboardingDraftBookIdRef.current = null;
                    void db.books.delete(cancelledId);
                  }
                }}
                title="Cancel Placement"
                aria-label="Cancel Placement"
                className="lg-glass-btn" style={{
                  ...glossyRoundBtnStyle,
                  background: 'rgba(var(--lg-destructive-rgb), 0.16)',
                  border: '0.5px solid rgba(248, 113, 113, 0.34)',
                  color: 'var(--lg-destructive)'
                }}
              >
                <IconXMark size={19} strokeWidth={2.35} />
              </button>
            </div>
          )}

          {/* RESTORED BULLSEYE SCROLL BUTTON & SLIDER */}
          {!isHoldingPlacingBook &&
            !isSelected &&
            !isDeletingBook &&
            !isTableActive &&
            !isWelcomeRitualActive &&
            (!isOnboardingOpen || onboardingCameraStage === 'browse-tour') && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                bottom: isMobile ? mobileBottomInset(16) : 34,
                left: '50%',
                transform: 'translateX(-50%)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 14,
                zIndex: onboardingCameraStage === 'browse-tour' ? 170 : 45
              }}
            >
              {isBrowseMode && sortedBooks.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, maxWidth: '92vw' }}>
                  <div
                    className="lg-fresnel"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 12px',
                      background: uiPillBg,
                      backdropFilter: 'var(--lg-backdrop-strong)',
                      WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                      border: uiPillBorder,
                      borderRadius: 999,
                      boxShadow: uiPillShadow,
                      width: isMobile ? Math.min(windowWidth - 110, 250) : 290,
                      boxSizing: 'border-box'
                    }}
                  >
                      <button
                        type="button"
                        aria-label="Previous book"
                        onClick={() => {
                          audioManager.playButtonHum();
                          const next = Math.max(0, Math.round(browseFloatLiveRef.current) - 1);
                          browseFloatLiveRef.current = next;
                          setBrowseFloat(next);
                        }}
                      className="hig-press"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--lg-label)',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 34,
                        height: 38,
                        padding: 0,
                        opacity: activeBrowseIndex > 0 ? 0.95 : 0.3
                      }}
                    >
                      <IconChevronLeft size={17} />
                    </button>

                    <FluidBrowseSlider
                      value={clampedBrowseFloat}
                      max={Math.max(0, sortedBooks.length - 1)}
                      onChange={handleBrowseSliderInput}
                    />

                    <button
                      type="button"
                      aria-label="Next book"
                      onClick={() => {
                        audioManager.playButtonHum();
                        const next = Math.min(
                          sortedBooks.length - 1,
                          Math.round(browseFloatLiveRef.current) + 1
                        );
                        browseFloatLiveRef.current = next;
                        setBrowseFloat(next);
                      }}
                      className="hig-press"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--lg-label)',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 34,
                        height: 38,
                        padding: 0,
                        opacity: activeBrowseIndex < sortedBooks.length - 1 ? 0.95 : 0.3
                      }}
                    >
                      <IconChevronRight size={17} />
                    </button>
                  </div>

                  <div
                    className="lg-fresnel"
                    style={{
                      minWidth: 40,
                      height: 40,
                      padding: '0 8px',
                      borderRadius: 999,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: uiPillBg,
                      backdropFilter: 'var(--lg-backdrop-strong)',
                      WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                      border: uiPillBorder,
                      boxShadow: uiPillShadow,
                      color: 'var(--lg-label)',
                      fontSize: 11,
                      fontWeight: 600,
                      fontVariantNumeric: 'tabular-nums',
                      flexShrink: 0
                    }}
                  >
                    <KineticCounter
                      value={
                        sortedBooks.length === 0
                          ? '0'
                          : `${activeBrowseIndex + 1}/${sortedBooks.length}`
                      }
                    />
                  </div>
                </div>
              )}

              <button
                onClick={() => {
                  audioManager.playButtonHum();
                  const nextBrowse = !isBrowseMode;
                  if (nextBrowse && sameDayIsoPhase !== 'inactive') {
                    setSameDayIsoPhase('inactive');
                  }
                  setIsBrowseMode(nextBrowse);
                  if (isDropdownOpen) setIsDropdownOpen(false);
                }}
                title={isBrowseMode ? 'Exit Perspective Browse' : 'Enter Perspective Browse'}
                className="lg-glass-btn" style={{
                  ...glossyRoundBtnStyle,
                  background: isBrowseMode ? 'var(--lg-selected-solid)' : uiPillBg,
                  border: isBrowseMode ? 'var(--lg-border-selected)' : uiPillBorder,
                  boxShadow: isBrowseMode
                    ? 'var(--lg-shadow-selected)'
                    : uiPillShadow,
                  transform: isBrowseMode ? 'scale(0.95)' : 'scale(1.0)'
                }}
              >
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: '50%',
                    border: isBrowseMode ? '1.35px solid var(--lg-label)' : '1.1px solid rgba(var(--lg-ink), 0.45)',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    transition: 'border-color 0.2s ease'
                  }}
                >
                  <div
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: '50%',
                      background: isBrowseMode ? 'var(--lg-label)' : 'rgba(var(--lg-ink), 0.68)',
                      boxShadow: isBrowseMode ? '0 0 8px #ffffff' : 'none',
                      transition: 'background-color 0.2s ease, box-shadow 0.2s ease'
                    }}
                  />
                </div>
              </button>
            </div>
          )}

          {/* SYMMETRICAL SPOTLIGHT CONTROLS:
              Far Bottom-Left: Flip Cover Arrow (symmetrical to ⋯ on Far Bottom-Right!)
              Centered Trio: Glossy Timer Icon · Info ('i') · Exit ('✕')
              Far Bottom-Right: Side Popup Action Menu Button ('⋯') */}
          {activeBook && !isBookOpen && !isDeletingBook && !isTableActive && !isEditingOrAdding && (
            <>
              {/* Far Bottom-Left: Flip Book Cover Arrow */}
              <button
                onClick={() => {
                  audioManager.playDeepSoftWhoosh();
                  setIsFlipped(!isFlipped);
                }}
                title="Flip Cover"
                className="lg-glass-btn" style={{
                  ...glossyRoundBtnStyle,
                  width: 52,
                  height: 52,
                  position: 'absolute',
                  bottom: isMobile ? mobileBottomInset(17) : 33,
                  left: isMobile ? 16 : 34,
                  background: isFlipped ? 'var(--lg-selected-solid)' : uiPillBg,
                  border: isFlipped
                    ? 'var(--lg-border-selected)'
                    : uiPillBorder,
                  zIndex: 82
                }}
              >
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12a9 9 0 1 1-2.636-6.364M21 3v6h-6" />
                </svg>
              </button>

              {/* Centered 3 Glossy Round Buttons: [ Timer · i · ✕ ] */}
              <div
                style={{
                  position: 'absolute',
                  bottom: isMobile ? mobileBottomInset(16) : 32,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: isMobile ? 16 : 22,
                  zIndex: 80
                }}
              >
                {/* 1. Glossy Reading Timer / Stopwatch Button */}
                <button
                  onClick={() => handleLaunchReadingTable(activeBook, true)}
                  title="Read at Table (Timer / Stopwatch)"
                  className="lg-glass-btn" style={{
                    ...glossyRoundBtnStyle,
                    width: 54,
                    height: 54
                  }}
                >
                  <svg
                    width="23"
                    height="23"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.05"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <line x1="10" y1="2" x2="14" y2="2" />
                    <line x1="12" y1="2" x2="12" y2="5" />
                    <line x1="18.4" y1="6.6" x2="20" y2="5" />
                    <circle cx="12" cy="13.5" r="8" />
                    <polyline points="12 9.5 12 13.5 14.8 15.2" />
                  </svg>
                </button>

                {/* 2. Center Info Button (Cohesive 1.9px SF Vector Icon) */}
                <button
                  onClick={() => {
                    audioManager.playButtonHum();
                    setIsActionMenuOpen(false);
                    setShowDetailsSheet(!showDetailsSheet);
                  }}
                  title="Book Info"
                  aria-label="Book Info"
                  className="lg-glass-btn" style={{
                    ...glossyRoundBtnStyle,
                    width: 54,
                    height: 54,
                    background: showDetailsSheet ? 'var(--lg-selected-solid)' : uiPillBg,
                    border: showDetailsSheet
                      ? 'var(--lg-border-selected)'
                      : uiPillBorder,
                    boxShadow: showDetailsSheet
                      ? 'var(--lg-shadow-selected)'
                      : uiPillShadow
                  }}
                >
                  <IconInfo size={22} />
                </button>

                {/* 3. Exit Spotlight (True Crimson Red Liquid Glass — never orange!) */}
                <button
                  onClick={() => {
                    audioManager.playThump();
                    setSelectedId(null);
                    setIsFlipped(false);
                    setIsBookOpen(false);
                    setShowDetailsSheet(false);
                    setIsActionMenuOpen(false);
                  }}
                  title="Return to Shelf"
                  aria-label="Return to Shelf"
                  className="lg-glass-btn"
                  style={{
                    ...glossyRoundBtnStyle,
                    width: 54,
                    height: 54,
                    background: isLight
                      ? 'linear-gradient(180deg, rgba(235, 30, 48, 0.24) 0%, rgba(208, 16, 34, 0.32) 100%)'
                      : 'linear-gradient(180deg, rgba(226, 26, 44, 0.44) 0%, rgba(182, 14, 30, 0.52) 100%)',
                    border: isLight
                      ? '0.5px solid rgba(220, 26, 44, 0.46)'
                      : '0.5px solid rgba(255, 82, 98, 0.58)',
                    boxShadow: isLight
                      ? 'inset 0 0.6px 0.4px rgba(255, 255, 255, 0.72), 0 10px 24px -6px rgba(185, 16, 32, 0.24)'
                      : 'inset 0 0.6px 0.4px rgba(255, 190, 196, 0.36), 0 10px 24px -6px rgba(0, 0, 0, 0.48)',
                    color: isLight ? '#d41628' : '#ff3b4e'
                  }}
                >
                  <IconXMark size={19} strokeWidth={2.35} />
                </button>
              </div>

              {/* Side Popup Action Button (Open/Add Page, Progress, Edit Book, Change Position, Delete Book) */}
              <button
                onClick={() => {
                  audioManager.playButtonHum();
                  setIsActionMenuOpen(!isActionMenuOpen);
                }}
                title="Book Actions"
                className="lg-glass-btn" style={{
                  ...glossyRoundBtnStyle,
                  width: 52,
                  height: 52,
                  position: 'absolute',
                  bottom: isMobile ? mobileBottomInset(17) : 33,
                  right: isMobile ? 16 : 34,
                  background: isActionMenuOpen ? 'var(--lg-selected-solid)' : uiPillBg,
                  border: isActionMenuOpen
                    ? 'var(--lg-border-selected)'
                    : uiPillBorder,
                  zIndex: 82
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="5" cy="12" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="19" cy="12" r="2" />
                </svg>
              </button>

              {/* Side Action Popup Menu */}
              {isActionMenuOpen && (
                <div
                  className="lg-materialize lg-fresnel seamless-glass-scroll"
                  onPointerDown={(e) => e.stopPropagation()}
                  style={{
                    position: 'absolute',
                    bottom: isMobile ? mobileBottomInset(78) : 96,
                    right: isMobile ? 16 : 34,
                    transformOrigin: 'calc(100% - 26px) calc(100% + 40px)',
                    width: 236,
                    maxHeight: 'calc(var(--app-height, 100dvh) - 120px)',
                    overflowY: 'auto',
                    background: 'var(--lg-glass-thick)',
                    backdropFilter: 'var(--lg-backdrop-strong)',
                    WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                    border: uiPillBorder,
                    borderRadius: 22,
                    padding: 8,
                    boxShadow: 'var(--lg-shadow-float)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                    zIndex: 86
                  }}
                >
                  <button
                    onClick={() => {
                      audioManager.playPageTurn();
                      setIsActionMenuOpen(false);
                      setShowDetailsSheet(false);
                      setIsBookOpen(true);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 11,
                      minHeight: 46,
                      padding: '7px 11px',
                      borderRadius: 14,
                      border: 'none',
                      background: 'rgba(132, 169, 140, 0.16)',
                      color: 'var(--lg-accent-label)',
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <span
                      style={{
                        width: 29,
                        height: 29,
                        borderRadius: '50%',
                        flexShrink: 0,
                        background: 'rgba(132, 169, 140, 0.24)',
                        border: '1px solid rgba(176, 214, 184, 0.44)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 14,
                        lineHeight: 1
                      }}
                    >
                      <IconBookOpen size={15} />
                    </span>
                    <span>Open / Add Page</span>
                  </button>

                  <button
                    onClick={() => {
                      audioManager.playButtonHum();
                      const targetId = activeBook.id;
                      setSelectedId(null);
                      setIsFlipped(false);
                      setIsBookOpen(false);
                      setShowDetailsSheet(false);
                      setIsActionMenuOpen(false);
                      setRoomInitialFocus({
                        subView: 'spectrum',
                        bookId: targetId,
                        nonce: Date.now()
                      });
                      setActiveTab('reading-room');
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 11,
                      minHeight: 46,
                      padding: '7px 11px',
                      borderRadius: 14,
                      border: 'none',
                      background: 'rgba(217, 169, 98, 0.12)',
                      color: 'var(--lg-warm-label)',
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <span
                      style={{
                        width: 29,
                        height: 29,
                        borderRadius: '50%',
                        flexShrink: 0,
                        background: 'rgba(217, 169, 98, 0.20)',
                        border: '1px solid rgba(228, 190, 128, 0.42)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 13.5,
                        lineHeight: 1
                      }}
                    >
                      <IconChartBar size={15} />
                    </span>
                    <span>Progress</span>
                  </button>

                  {(() => {
                    const activeBookReminder =
                      activeBook.id !== undefined
                        ? (notifPrefs.bookReminders || []).find((r) => r.bookId === activeBook.id)
                        : undefined;
                    const hasActiveReminder = Boolean(
                      activeBookReminder?.enabled && activeBook.readingStatus !== 'finished'
                    );

                    return (
                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          setIsActionMenuOpen(false);
                          setShowDetailsSheet(false);
                          handleOpenBookReminderForBook(activeBook);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          minHeight: 46,
                          padding: '7px 11px',
                          borderRadius: 14,
                          border: 'none',
                          background: hasActiveReminder
                            ? 'rgba(132, 169, 140, 0.14)'
                            : 'rgba(var(--lg-ink), 0.05)',
                          color: hasActiveReminder ? 'var(--lg-accent-label)' : 'var(--lg-label)',
                          fontSize: 13,
                          fontWeight: hasActiveReminder ? 600 : 500,
                          cursor: 'pointer',
                          textAlign: 'left'
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 11 }}>
                          <span
                            style={{
                              width: 29,
                              height: 29,
                              borderRadius: '50%',
                              flexShrink: 0,
                              background: hasActiveReminder
                                ? 'rgba(132, 169, 140, 0.24)'
                                : 'rgba(var(--lg-ink), 0.09)',
                              border: hasActiveReminder
                                ? '1px solid rgba(176, 214, 184, 0.44)'
                                : '1px solid rgba(var(--lg-ink), 0.24)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 13.5,
                              lineHeight: 1
                            }}
                          >
                            <IconBell size={15} />
                          </span>
                          <span>{activeBookReminder ? 'Book Reminder' : 'Remind to Read'}</span>
                        </span>
                        {hasActiveReminder && activeBookReminder && (
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 700,
                              fontVariantNumeric: 'tabular-nums',
                              padding: '2px 7px',
                              borderRadius: 999,
                              background: 'rgba(132, 169, 140, 0.22)',
                              color: 'var(--lg-accent-label)'
                            }}
                          >
                            {activeBookReminder.time}
                          </span>
                        )}
                      </button>
                    );
                  })()}

                  <button
                    onClick={() => {
                      audioManager.playButtonHum();
                      setIsActionMenuOpen(false);
                      setModalEditingBook(activeBook);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 11,
                      minHeight: 46,
                      padding: '7px 11px',
                      borderRadius: 14,
                      border: 'none',
                      background: 'rgba(var(--lg-ink), 0.05)',
                      color: 'var(--lg-label)',
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <span
                      style={{
                        width: 29,
                        height: 29,
                        borderRadius: '50%',
                        flexShrink: 0,
                        background: 'rgba(var(--lg-ink), 0.09)',
                        border: '1px solid rgba(var(--lg-ink), 0.24)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 13.5,
                        lineHeight: 1
                      }}
                    >
                      <IconPencil size={15} />
                    </span>
                    <span>Edit Book</span>
                  </button>

                  <button
                    type="button"
                    data-action="reposition-book"
                    onClick={() => {
                      audioManager.playButtonHum();
                      setIsActionMenuOpen(false);
                      setShowDetailsSheet(false);
                      setRepositionModalBook(activeBook);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 11,
                      minHeight: 46,
                      padding: '7px 11px',
                      borderRadius: 14,
                      border: 'none',
                      background: 'rgba(var(--lg-ink), 0.05)',
                      color: 'var(--lg-label)',
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <span
                      style={{
                        width: 29,
                        height: 29,
                        borderRadius: '50%',
                        flexShrink: 0,
                        background: 'rgba(var(--lg-ink), 0.09)',
                        border: '1px solid rgba(var(--lg-ink), 0.24)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 13.5,
                        lineHeight: 1
                      }}
                    >
                      <IconMovePosition size={15} />
                    </span>
                    <span>Reposition</span>
                  </button>

                  <button
                    onClick={() => handleDeleteBook(activeBook.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 11,
                      minHeight: 46,
                      padding: '7px 11px',
                      borderRadius: 14,
                      border: 'none',
                      background: 'rgba(220, 60, 55, 0.14)',
                      color: 'var(--lg-destructive)',
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <span
                      style={{
                        width: 29,
                        height: 29,
                        borderRadius: '50%',
                        flexShrink: 0,
                        background: 'rgba(220, 60, 55, 0.22)',
                        border: '1px solid rgba(248, 128, 122, 0.42)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 13.5,
                        lineHeight: 1
                      }}
                    >
                      <IconTrash size={15} />
                    </span>
                    <span>Delete Book</span>
                  </button>
                </div>
              )}
            </>
          )}

          {/* OPEN BOOK READER & PHOTO OCR SHEET */}
          {activeBook && isBookOpen && !isDeletingBook && !isEditingOrAdding && (
            <OpenBookStudio
              book={activeBook}
              entries={activeBookEntries}
              currentPageIndex={openPageIndex}
              onChangePageIndex={handleChangeOpenPageIndex}
              isLight={isLight}
              isMobile={isMobile}
              uiPillBorder={uiPillBorder}
              onCloseBook={() => setIsBookOpen(false)}
            />
          )}

          {/* BOOK INFO POPUP: Title, Author, Pages, ISBN, Rating, Current Reading Status, Description/Review & Top-Right Light-Pink Favorite Heart Circle */}
          {activeBook && !isBookOpen && showDetailsSheet && !isDeletingBook && !isEditingOrAdding && (() => {
            const isBookFav = Boolean(
              activeBook.isFavorite || activeBook.readingStatus === 'favorite'
            );
            const rawStatus =
              activeBook.readingStatus === 'favorite'
                ? 'reading'
                : activeBook.readingStatus || 'unread';
            const statusText =
              rawStatus === 'reading'
                ? 'Reading'
                : rawStatus === 'finished'
                ? 'Finished'
                : 'To Read';
            const cleanUserReview = (activeBook.personalNotes || '').trim();
            const cleanDescription =
              activeBook.review &&
              activeBook.review.trim() !== 'No publisher synopsis recorded.'
                ? activeBook.review.trim()
                : '';

            return (
              <div
                className="lg-materialize"
                onPointerDown={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  transformOrigin: isMobile ? '50% 100%' : '100% 50%',
                  left: isMobile ? 12 : 'auto',
                  right: isMobile ? 12 : 28,
                  top: isMobile ? 'auto' : '50%',
                  bottom: isMobile ? mobileBottomInset(82) : 'auto',
                  transform: isMobile ? 'none' : 'translateY(-50%)',
                  width: isMobile ? 'calc(100% - 24px)' : 342,
                  maxHeight: isMobile ? '33vh' : '70vh',
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexDirection: 'column',
                  background: 'var(--lg-glass-thick)',
                  backdropFilter: 'var(--lg-backdrop-strong)',
                  WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                  border: uiPillBorder,
                  borderRadius: 22,
                  padding: isMobile ? '14px 16px' : '18px 20px',
                  color: 'var(--lg-label)',
                  boxShadow: 'var(--lg-shadow-float)',
                  zIndex: 75
                }}
              >
                {/* Header: Book Title & Author + Top-Right Light-Pink Favorite Heart Circle */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    gap: 10,
                    marginBottom: 8
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 16,
                        fontWeight: 700,
                        color: 'var(--lg-label)',
                        lineHeight: 1.26
                      }}
                    >
                      {activeBook.title}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--lg-label-2)', marginTop: 2 }}>
                      {activeBook.author}
                    </div>
                  </div>

                  {/* Top-Right Little Heart Circle -> Turns Light Pink when Favorite! */}
                  <button
                    onClick={() => {
                      if (activeBook.id !== undefined) {
                        audioManager.playButtonHum();
                        const nextFav = !isBookFav;
                        const cleanSt: ReadingStatus =
                          activeBook.readingStatus === 'favorite'
                            ? 'reading'
                            : activeBook.readingStatus || 'unread';
                        db.books.update(activeBook.id, {
                          isFavorite: nextFav,
                          readingStatus: cleanSt
                        });
                      }
                    }}
                    title={isBookFav ? 'Remove from Favorites' : 'Mark as Favorite'}
                    aria-label={isBookFav ? 'Remove from Favorites' : 'Mark as Favorite'}
                    className="hig-press"
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: '50%',
                      flexShrink: 0,
                      border: isBookFav
                        ? '1px solid #ffe0e9'
                        : '1px solid rgba(var(--lg-ink), 0.22)',
                      background: isBookFav ? '#f7b8c9' : 'rgba(var(--lg-ink), 0.08)',
                      color: isBookFav ? '#701830' : 'var(--lg-label-2)',
                      boxShadow: isBookFav
                        ? '0 0 14px rgba(247, 184, 201, 0.48)'
                        : 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      padding: 0,
                      transition: 'all 0.2s ease'
                    }}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill={isBookFav ? 'currentColor' : 'none'}
                      stroke="currentColor"
                      strokeWidth="2.1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                    </svg>
                  </button>
                </div>

                {/* Rating Stars + Current Reading Setting + Pages + ISBN Info Pills */}
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 7,
                    marginBottom: 10,
                    paddingBottom: 9,
                    borderBottom: '1px solid rgba(var(--lg-ink), 0.10)'
                  }}
                >
                  <HigStarRatingInput
                    value={activeBook.rating || 0}
                    size={17}
                    buttonWidth={27}
                    buttonHeight={30}
                    filledColor="#dfa95b"
                    emptyColor={isLight ? 'rgba(38, 30, 22, 0.22)' : 'rgba(255, 248, 240, 0.22)'}
                    onChange={(nextRating) => {
                      if (activeBook.id) {
                        audioManager.playButtonHum();
                        db.books.update(activeBook.id, { rating: nextRating });
                      }
                    }}
                  />

                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      padding: '2.5px 9px',
                      borderRadius: 999,
                      background:
                        rawStatus === 'reading'
                          ? 'rgba(132, 169, 140, 0.22)'
                          : rawStatus === 'finished'
                          ? 'rgba(217, 169, 98, 0.18)'
                          : 'rgba(var(--lg-ink), 0.08)',
                      border: '1px solid rgba(var(--lg-ink), 0.14)',
                      color:
                        rawStatus === 'reading'
                          ? 'var(--lg-accent-label)'
                          : rawStatus === 'finished'
                          ? 'var(--lg-warm-label)'
                          : 'var(--lg-label-2)'
                    }}
                  >
                    {statusText}
                  </span>

                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 500,
                      padding: '2.5px 8px',
                      borderRadius: 999,
                      background: 'rgba(var(--lg-ink), 0.06)',
                      border: '1px solid rgba(var(--lg-ink), 0.10)',
                      color: 'var(--lg-label-2)'
                    }}
                  >
                    {activeBook.pageCount || 300} p
                  </span>

                  {activeBook.isbn && (
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 500,
                        padding: '2.5px 8px',
                        borderRadius: 999,
                        background: 'rgba(var(--lg-ink), 0.06)',
                        border: '1px solid rgba(var(--lg-ink), 0.10)',
                        color: 'var(--lg-label-3)'
                      }}
                    >
                      ISBN {activeBook.isbn}
                    </span>
                  )}
                </div>

                {/* Scrollable Review & Description */}
                <div
                  className="seamless-glass-scroll"
                  style={{
                    overflowY: 'auto',
                    flex: 1,
                    paddingRight: 4,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8
                  }}
                >
                  {cleanUserReview && (
                    <div>
                      {cleanDescription && (
                        <div
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            letterSpacing: '0.04em',
                            textTransform: 'uppercase',
                            color: 'var(--lg-label-2)',
                            marginBottom: 3
                          }}
                        >
                          Review
                        </div>
                      )}
                      <p style={{ margin: 0, color: 'var(--lg-label)', lineHeight: 1.5, fontSize: 12.5 }}>
                        {cleanUserReview}
                      </p>
                    </div>
                  )}

                  {cleanDescription && (
                    <div>
                      {cleanUserReview && (
                        <div
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            letterSpacing: '0.04em',
                            textTransform: 'uppercase',
                            color: 'var(--lg-label-3)',
                            marginBottom: 3,
                            marginTop: 2
                          }}
                        >
                          Description
                        </div>
                      )}
                      <p style={{ margin: 0, color: 'var(--lg-label-2)', lineHeight: 1.5, fontSize: 12.5 }}>
                        {cleanDescription}
                      </p>
                    </div>
                  )}

                  {!cleanUserReview && !cleanDescription && (
                    <p
                      style={{
                        margin: 0,
                        color: 'var(--lg-label-3)',
                        lineHeight: 1.5,
                        fontSize: 12,
                        fontStyle: 'italic'
                      }}
                    >
                      No review or description yet.
                    </p>
                  )}
                </div>
              </div>
            );
          })()}
        </>
      )}

      {/* 3D READING TABLE OVERLAYS: Native Open-Book Choice Targets, Return Button & Minimal 3D Glossy Pebble */}
      {activeTab === 'shelf' && tableStage === 'choosing-mode' && tableSession && (
        <>
          {/* Native DOM touch/click targets aligned over Left Page (Timer) & Right Page (Stopwatch)
              so selecting a mode on iOS/Android/Desktop is 100% instant, gesture-unlocked, and never stuck */}
          <button
            type="button"
            data-choose-mode="timer"
            aria-label="Choose Timer"
            onPointerEnter={(e) => {
              if (e.pointerType !== 'touch') setOverlayChoiceHighlight('timer');
            }}
            onPointerLeave={() => {
              setOverlayChoiceHighlight((prev) => (prev === 'timer' ? null : prev));
            }}
            onPointerDown={() => setOverlayChoiceHighlight('timer')}
            onClick={() => {
              audioManager.playButtonHum();
              audioManager.primeTimerAlarmFromGesture();
              audioManager.playPageTurn();
              setOverlayChoiceHighlight(null);
              handleChooseChronoMode('timer');
            }}
            style={{
              position: 'absolute',
              top: isMobile ? '31%' : '24%',
              left: isMobile ? '8%' : '21%',
              width: isMobile ? '41%' : '28.5%',
              height: isMobile ? '38%' : '48%',
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              zIndex: 94,
              WebkitTapHighlightColor: 'transparent'
            }}
          />
          <button
            type="button"
            data-choose-mode="stopwatch"
            aria-label="Choose Stopwatch"
            onPointerEnter={(e) => {
              if (e.pointerType !== 'touch') setOverlayChoiceHighlight('stopwatch');
            }}
            onPointerLeave={() => {
              setOverlayChoiceHighlight((prev) => (prev === 'stopwatch' ? null : prev));
            }}
            onPointerDown={() => setOverlayChoiceHighlight('stopwatch')}
            onClick={() => {
              audioManager.playButtonHum();
              liveReadingActivity.unlockFromUserGesture(notifPrefs.liveActivityEnabled !== false);
              audioManager.playPageTurn();
              setOverlayChoiceHighlight(null);
              handleChooseChronoMode('stopwatch');
            }}
            style={{
              position: 'absolute',
              top: isMobile ? '31%' : '24%',
              right: isMobile ? '8%' : '21%',
              width: isMobile ? '41%' : '28.5%',
              height: isMobile ? '38%' : '48%',
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              zIndex: 94,
              WebkitTapHighlightColor: 'transparent'
            }}
          />
          <button
            onClick={() => {
              audioManager.playPageTurn();
              audioManager.playDeepSoftWhoosh();
              setOverlayChoiceHighlight(null);
              setTableStage('flying-to-shelf');
            }}
            title="Return Book to Shelf"
            className="lg-glass-btn" style={{
              ...glossyRoundBtnStyle,
              position: 'absolute',
              bottom: isMobile ? mobileBottomInset(18) : 32,
              left: '50%',
              transform: 'translateX(-50%)',
              width: 46,
              height: 46,
              fontSize: 17,
              color: 'var(--lg-label)',
              background: 'var(--lg-glass)',
              border: '1px solid rgba(var(--lg-ink), 0.20)',
              zIndex: 95
            }}
          >
            ✕
          </button>
        </>
      )}

      {activeTab === 'shelf' &&
        !isTableMinimized &&
        (tableStage === 'reading-active' || tableStage === 'confirm-stop') &&
        tableSession && (
          <>
            {/* MINIMIZE TO BACKGROUND BUTTON (Keep timer/stopwatch running while browsing Shelf & Reading Room!) */}
            {!(chronoMode === 'timer' && isPickingTimerDuration) && (
              <button
                onClick={() => {
                  audioManager.playButtonHum();
                  setIsTableMinimized(true);
                }}
                title="Keep running in background"
                className="lg-glass-btn" style={{
                  ...glossyRoundBtnStyle,
                  position: 'absolute',
                  top: 'calc(env(safe-area-inset-top, 0px) + 14px)',
                  left: isMobile ? 16 : 28,
                  width: 40,
                  height: 40,
                  zIndex: 98
                }}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
            )}

            {/* TINY TOP-OF-SCENE PASSING TIME BUBBLE (When timer/stopwatch is minimized inside the cozy fireplace scene!) */}
            {isSceneChronoMinimized &&
              tableStage === 'reading-active' &&
              !(chronoMode === 'timer' && isPickingTimerDuration) && (
                <button
                  onClick={() => {
                    audioManager.playButtonHum();
                    setIsSceneChronoMinimized(false);
                  }}
                  title="Expand timer"
                  aria-label="Expand timer"
                  className="chrono-pebble-mini lg-fresnel"
                  style={{
                    position: 'absolute',
                    top: 'calc(env(safe-area-inset-top, 0px) + 14px)',
                    left: '50%',
                    transform: 'translateX(-50%)',
                    height: 32,
                    padding: '0 13px',
                    borderRadius: 999,
                    backdropFilter: 'var(--lg-backdrop-strong)',
                    WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                    border: '1px solid rgba(var(--lg-ink), 0.26)',
                    color: 'var(--lg-label)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 7,
                    cursor: 'pointer',
                    zIndex: 99,
                    userSelect: 'none'
                  }}
                >
                  {chronoMode === 'timer' ? (
                    <svg width="13" height="13" viewBox="0 0 16 16" style={{ flexShrink: 0 }}>
                      <circle
                        cx="8"
                        cy="8"
                        r="5.8"
                        fill="none"
                        stroke="rgba(var(--lg-ink), 0.22)"
                        strokeWidth="1.8"
                      />
                      <circle
                        cx="8"
                        cy="8"
                        r="5.8"
                        fill="none"
                        stroke="#f6cf92"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeDasharray={2 * Math.PI * 5.8}
                        strokeDashoffset={2 * Math.PI * 5.8 * (1 - timerRemainFraction)}
                        transform="rotate(-90 8 8)"
                      />
                    </svg>
                  ) : (
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: isChronoRunning ? '#f6bd72' : 'rgba(var(--lg-ink), 0.38)',
                        boxShadow: isChronoRunning ? '0 0 8px rgba(246, 189, 114, 0.75)' : 'none',
                        flexShrink: 0
                      }}
                    />
                  )}
                  <span
                    style={{
                      fontSize: 12.5,
                      fontWeight: 600,
                      letterSpacing: '0.02em',
                      lineHeight: 1,
                      fontVariantNumeric: 'tabular-nums',
                      color: 'var(--lg-label)'
                    }}
                  >
                    {formatChronometerDigits(displayChronoSeconds)}
                  </span>
                </button>
              )}

            {/* TOP FLOATING SCULPTED 3D ROUND PEBBLE TIMER / STOPWATCH */}
            {!(
              isSceneChronoMinimized &&
              tableStage === 'reading-active' &&
              !(chronoMode === 'timer' && isPickingTimerDuration)
            ) && (
            <div
              data-chrono-pebble="1"
              className={`chrono-pebble${isTimerAlarmRinging ? ' chrono-pebble-ringing' : ''}`}
              onClick={() => {
                if (isTimerAlarmRinging) {
                  audioManager.stopTimerAlarm();
                }
              }}
              style={{
                position: 'absolute',
                top: isMobile ? 'calc(env(safe-area-inset-top, 0px) + 42px)' : '8.5%',
                left: '50%',
                transform: 'translateX(-50%)',
                width: dialSize,
                height: dialSize,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 95,
                userSelect: 'none'
              }}
            >
              <svg
                width={dialSize}
                height={dialSize}
                viewBox={`0 0 ${dialSize} ${dialSize}`}
                style={{
                  position: 'absolute',
                  inset: 0,
                  pointerEvents: 'none',
                  zIndex: 1
                }}
              >
                <circle
                  cx={dialSize / 2}
                  cy={dialSize / 2}
                  r={dialRadius}
                  fill="none"
                  stroke={
                    chronoMode === 'timer'
                      ? 'rgba(var(--lg-ink), 0.12)'
                      : 'rgba(var(--lg-ink), 0.16)'
                  }
                  strokeWidth={chronoMode === 'timer' ? dialStroke : 1.25}
                />

                {chronoMode === 'timer' && (
                  <circle
                    cx={dialSize / 2}
                    cy={dialSize / 2}
                    r={dialRadius}
                    fill="none"
                    stroke={isLight ? '#1e1915' : '#f7f1e6'}
                    strokeWidth={dialStroke}
                    strokeLinecap="round"
                    strokeDasharray={dialCircumference}
                    strokeDashoffset={
                      dialCircumference * (1 - (isPickingTimerDuration ? 1 : timerRemainFraction))
                    }
                    transform={`rotate(-90 ${dialSize / 2} ${dialSize / 2})`}
                  />
                )}
              </svg>

              {isMobile ? (
                /* PHONE VIEW: In-scene minimize button directly above the clean time readout inside the pebble */
                <div
                  style={{
                    position: 'relative',
                    zIndex: 2,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    marginTop:
                      tableStage === 'reading-active' &&
                      !(chronoMode === 'timer' && isPickingTimerDuration)
                        ? -8
                        : 0
                  }}
                >
                  {tableStage === 'reading-active' &&
                    !(chronoMode === 'timer' && isPickingTimerDuration) && (
                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          setIsSceneChronoMinimized(true);
                        }}
                        title="Minimize timer in scene"
                        aria-label="Minimize timer in scene"
                        style={{
                          height: 30,
                          minWidth: 44,
                          padding: '0 12px',
                          borderRadius: 999,
                          border: '1px solid rgba(var(--lg-ink), 0.22)',
                          background: 'rgba(var(--lg-ink), 0.09)',
                          color: 'var(--lg-label)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                      >
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="17 14 12 9 7 14" />
                        </svg>
                      </button>
                    )}

                  <div
                    style={{
                      fontSize: hasChronoHours ? 28 : 35,
                      fontWeight: 500,
                      letterSpacing: '0.01em',
                      lineHeight: 1,
                      color: 'var(--lg-label)',
                      fontVariantNumeric: 'tabular-nums',
                      textAlign: 'center',
                      padding: '0 10px'
                    }}
                  >
                    {formatChronometerDigits(activeDisplaySeconds)}
                  </div>
                </div>
              ) : tableStage === 'reading-active' ? (
                chronoMode === 'timer' && isPickingTimerDuration ? (
                  <div
                    style={{
                      position: 'relative',
                      zIndex: 2,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 11,
                      padding: '4px 14px'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          setTimerGoalSeconds((cur) => {
                            const curMin = Math.round(cur / 60);
                            const step = curMin <= 10 ? 1 : 5;
                            return Math.max(60, (curMin - step) * 60);
                          });
                        }}
                        title="Decrease Time"
                        aria-label="Decrease Time"
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: '50%',
                          border: '1px solid rgba(var(--lg-ink), 0.24)',
                          background: 'rgba(var(--lg-ink), 0.08)',
                          color: 'var(--lg-label)',
                          fontSize: 16,
                          fontWeight: 500,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          padding: 0,
                          flexShrink: 0
                        }}
                      >
                        −
                      </button>

                      <div
                        style={{
                          fontSize: hasChronoHours ? 25 : 34,
                          fontWeight: 500,
                          letterSpacing: '0.01em',
                          lineHeight: 1,
                          color: 'var(--lg-label)',
                          fontVariantNumeric: 'tabular-nums',
                          minWidth: hasChronoHours ? 104 : 92,
                          textAlign: 'center'
                        }}
                      >
                        {formatChronometerDigits(timerGoalSeconds)}
                      </div>

                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          setTimerGoalSeconds((cur) => {
                            const curMin = Math.round(cur / 60);
                            const step = curMin < 10 ? 1 : 5;
                            return Math.min(180 * 60, (curMin + step) * 60);
                          });
                        }}
                        title="Increase Time"
                        aria-label="Increase Time"
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: '50%',
                          border: '1px solid rgba(var(--lg-ink), 0.24)',
                          background: 'rgba(var(--lg-ink), 0.08)',
                          color: 'var(--lg-label)',
                          fontSize: 16,
                          fontWeight: 500,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          padding: 0,
                          flexShrink: 0
                        }}
                      >
                        +
                      </button>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {[10, 25, 45, 60].map((mins) => {
                        const isChosen = Math.round(timerGoalSeconds / 60) === mins;
                        return (
                          <button
                            key={mins}
                            onClick={() => {
                              audioManager.playButtonHum();
                              setTimerGoalSeconds(mins * 60);
                            }}
                            style={{
                              height: 30,
                              padding: '0 10px',
                              borderRadius: 999,
                              border: isChosen
                                ? '1px solid rgba(var(--lg-ink), 0.72)'
                                : '1px solid rgba(var(--lg-ink), 0.16)',
                              background: isChosen ? 'var(--lg-label)' : 'rgba(var(--lg-ink), 0.06)',
                              color: isChosen ? 'var(--lg-label-inv)' : 'var(--lg-label-2)',
                              fontSize: 11,
                              fontWeight: 600,
                              cursor: 'pointer'
                            }}
                          >
                            {mins}m
                          </button>
                        );
                      })}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 2 }}>
                      <button
                        onClick={() => {
                          audioManager.playPageTurn();
                          audioManager.playDeepSoftWhoosh();
                          setIsPickingTimerDuration(false);
                          setTableStage('flying-to-shelf');
                        }}
                        title="Return Book to Shelf"
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: '50%',
                          border: '1px solid rgba(var(--lg-ink), 0.22)',
                          background: 'rgba(var(--lg-ink), 0.08)',
                          color: 'var(--lg-label)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          padding: 0
                        }}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                        >
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>

                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          audioManager.primeTimerAlarmFromGesture();
                          liveReadingActivity.unlockFromUserGesture(
                            notifPrefs.liveActivityEnabled !== false
                          );
                          elapsedSecondsRef.current = 0;
                          setElapsedSeconds(0);
                          setTimerAlarmTriggered(false);
                          setIsPickingTimerDuration(false);
                          setIsChronoRunning(true);
                        }}
                        title="Start Timer"
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: '50%',
                          border: '1px solid rgba(var(--lg-ink), 0.5)',
                          background: 'var(--lg-label)',
                          color: 'var(--lg-label-inv)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          padding: 0
                        }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M8 5.5v13l11-6.5-11-6.5z" />
                        </svg>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      position: 'relative',
                      zIndex: 2,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center'
                    }}
                  >
                    <button
                      onClick={() => {
                        audioManager.playButtonHum();
                        setIsSceneChronoMinimized(true);
                      }}
                      title="Minimize timer in scene"
                      aria-label="Minimize timer in scene"
                      style={{
                        height: 30,
                        minWidth: 44,
                        padding: '0 12px',
                        borderRadius: 999,
                        border: '1px solid rgba(var(--lg-ink), 0.22)',
                        background: 'rgba(var(--lg-ink), 0.09)',
                        color: 'var(--lg-label)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        marginBottom: 7
                      }}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="17 14 12 9 7 14" />
                      </svg>
                    </button>

                    <div
                      style={{
                        fontSize: hasChronoHours ? 32 : 42,
                        fontWeight: 500,
                        letterSpacing: '0.01em',
                        lineHeight: 1,
                        color: 'var(--lg-label)',
                        fontVariantNumeric: 'tabular-nums',
                        marginBottom: 13
                      }}
                    >
                      {formatChronometerDigits(displayChronoSeconds)}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          if (!isChronoRunning) {
                            if (chronoMode === 'timer') {
                              audioManager.primeTimerAlarmFromGesture();
                            }
                            liveReadingActivity.unlockFromUserGesture(
                              notifPrefs.liveActivityEnabled !== false
                            );
                          }
                          setIsChronoRunning((r) => !r);
                        }}
                        title={isChronoRunning ? 'Pause' : 'Resume'}
                        style={{
                          width: 38,
                          height: 38,
                          borderRadius: '50%',
                          border: '1px solid rgba(var(--lg-ink), 0.24)',
                          background: isChronoRunning
                            ? 'rgba(var(--lg-ink), 0.09)'
                            : 'rgba(var(--lg-ink), 0.22)',
                          color: 'var(--lg-label)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          padding: 0,
                          transition: 'all 0.18s ease'
                        }}
                      >
                        {isChronoRunning ? (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                            <rect x="6" y="5" width="4" height="14" rx="1.2" />
                            <rect x="14" y="5" width="4" height="14" rx="1.2" />
                          </svg>
                        ) : (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M7 5.5v13l11-6.5-11-6.5z" />
                          </svg>
                        )}
                      </button>

                      {chronoMode === 'timer' && !isChronoRunning && (
                        <button
                          onClick={() => {
                            audioManager.playButtonHum();
                            setIsPickingTimerDuration(true);
                          }}
                          title="Change Reading Duration"
                          style={{
                            width: 38,
                            height: 38,
                            borderRadius: '50%',
                            border: '1px solid rgba(var(--lg-ink), 0.24)',
                            background: 'rgba(var(--lg-ink), 0.09)',
                            color: 'var(--lg-label)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            padding: 0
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
                            <circle cx="12" cy="12" r="9" />
                            <polyline points="12 7 12 12 15 14" />
                          </svg>
                        </button>
                      )}

                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          setIsChronoRunning(false);
                          setTimerAlarmTriggered(false);
                          setTableStage('confirm-stop');
                        }}
                        title="Stop"
                        style={{
                          width: 38,
                          height: 38,
                          borderRadius: '50%',
                          border: '1px solid rgba(var(--lg-ink), 0.24)',
                          background: 'rgba(var(--lg-ink), 0.09)',
                          color: 'var(--lg-label)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          padding: 0,
                          transition: 'all 0.18s ease'
                        }}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                          <rect x="5" y="5" width="14" height="14" rx="2.4" />
                        </svg>
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <div
                  style={{
                    position: 'relative',
                    zIndex: 2,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    padding: '0 18px',
                    textAlign: 'center',
                    gap: 9
                  }}
                >
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: 'var(--lg-label)',
                      lineHeight: 1.3,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6
                    }}
                  >
                    {timerAlarmTriggered && chronoMode === 'timer' ? (
                      <>
                        <span className={isTimerAlarmRinging ? 'alarm-bell-ring' : undefined}>
                          <IconBell size={14} />
                        </span>
                        <span>Time is up!</span>
                      </>
                    ) : (
                      'Stopped reading?'
                    )}
                  </div>

                  {timerAlarmTriggered && chronoMode === 'timer' && (
                    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
                      {isTimerAlarmRinging && (
                        <button
                          type="button"
                          data-stop-alarm="1"
                          onClick={(e) => {
                            e.stopPropagation();
                            audioManager.stopTimerAlarm();
                          }}
                          style={{
                            padding: '5px 10px',
                            borderRadius: 999,
                            border: '1px solid rgba(246, 194, 118, 0.58)',
                            background: 'rgba(246, 189, 114, 0.24)',
                            color: 'var(--lg-warm-label)',
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                        >
                          Stop Alarm
                        </button>
                      )}
                      <button
                        onClick={() => handleExtendReadingTimer(5)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: 999,
                          border: '1px solid rgba(var(--lg-ink), 0.26)',
                          background: 'rgba(var(--lg-ink), 0.11)',
                          color: 'var(--lg-label)',
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        +5m
                      </button>
                      <button
                        onClick={() => handleExtendReadingTimer(10)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: 999,
                          border: '1px solid rgba(var(--lg-ink), 0.26)',
                          background: 'rgba(var(--lg-ink), 0.11)',
                          color: 'var(--lg-label)',
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        +10m
                      </button>
                    </div>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 2
                    }}
                  >
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6
                      }}
                    >
                      <span style={{ fontSize: 11, color: 'var(--lg-label-2)', fontWeight: 600 }}>
                        Page
                      </span>
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          height: 28,
                          padding: '0 8px',
                          borderRadius: 9,
                          background: 'rgba(var(--lg-ink), 0.08)',
                          border: '1px solid rgba(var(--lg-ink), 0.16)'
                        }}
                      >
                        <input
                          className="hig-page-dash-input"
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={tableSession.book.pageCount || 9999}
                          placeholder="-"
                          value={finishPageDraft}
                          onFocus={() => audioManager.stopTimerAlarm()}
                          onChange={(e) => setFinishPageDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              void handleConfirmFinishReading();
                            }
                          }}
                          aria-label="Current page reached (optional)"
                          style={{
                            width: 44,
                            background: 'transparent',
                            border: 'none',
                            outline: 'none',
                            color: 'var(--lg-label)',
                            fontSize: 12,
                            fontWeight: 700,
                            textAlign: 'center',
                            fontVariantNumeric: 'tabular-nums'
                          }}
                        />
                      </div>
                      {tableSession.book.pageCount ? (
                        <span style={{ fontSize: 10.5, color: 'var(--lg-label-2)' }}>
                          / {tableSession.book.pageCount}
                        </span>
                      ) : null}
                    </div>
                    <span
                      style={{
                        fontSize: 10,
                        color: 'var(--lg-label-3)',
                        lineHeight: 1.1
                      }}
                    >
                      (optional)
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    {!(timerAlarmTriggered && chronoMode === 'timer') && (
                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          setTableStage('reading-active');
                          setIsChronoRunning(true);
                        }}
                        title="Keep Reading"
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: '50%',
                          border: '1px solid rgba(var(--lg-ink), 0.24)',
                          background: 'rgba(var(--lg-ink), 0.08)',
                          color: 'var(--lg-label)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          padding: 0
                        }}
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    )}

                    <button
                      onClick={handleConfirmFinishReading}
                      title="Save & Return Book"
                      style={{
                        height: 38,
                        padding:
                          timerAlarmTriggered && chronoMode === 'timer' ? '0 15px' : 0,
                        width:
                          timerAlarmTriggered && chronoMode === 'timer' ? 'auto' : 40,
                        borderRadius: 999,
                        border: '1px solid rgba(var(--lg-ink), 0.45)',
                        background: 'var(--lg-label)',
                        color: 'var(--lg-label-inv)',
                        fontSize: 12,
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 5,
                        cursor: 'pointer'
                      }}
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                      {timerAlarmTriggered && chronoMode === 'timer' && <span>Finish</span>}
                    </button>
                  </div>
                </div>
              )}
            </div>
            )}

            {/* PHONE ERGONOMIC BOTTOM CONTROLS (Interactive buttons positioned cleanly below the open book!) */}
            {isMobile &&
              !(
                isSceneChronoMinimized &&
                tableStage === 'reading-active' &&
                !(chronoMode === 'timer' && isPickingTimerDuration)
              ) && (
              <div
                style={{
                  position: 'absolute',
                  bottom: mobileBottomInset(18),
                  left: '50%',
                  transform: 'translateX(-50%)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 12,
                  zIndex: 96,
                  width: 'calc(100% - 28px)',
                  maxWidth: 360,
                  userSelect: 'none'
                }}
              >
                {tableStage === 'reading-active' ? (
                  chronoMode === 'timer' && isPickingTimerDuration ? (
                    <>
                      {/* Duration Preset & Step Pill Bar Below Book */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '6px 8px',
                          borderRadius: 999,
                          background: uiPillBg,
                          backdropFilter: 'var(--lg-backdrop-strong)',
                          WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                          border: uiPillBorder,
                          boxShadow: uiPillShadow,
                          width: '100%',
                          boxSizing: 'border-box'
                        }}
                      >
                        <button
                          onClick={() => {
                            audioManager.playButtonHum();
                            setTimerGoalSeconds((cur) => {
                              const curMin = Math.round(cur / 60);
                              const step = curMin <= 10 ? 1 : 5;
                              return Math.max(60, (curMin - step) * 60);
                            });
                          }}
                          title="Decrease Time"
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: '50%',
                            border: '1px solid rgba(var(--lg-ink), 0.22)',
                            background: 'rgba(var(--lg-ink), 0.09)',
                            color: 'var(--lg-label)',
                            fontSize: 19,
                            fontWeight: 500,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            padding: 0,
                            flexShrink: 0
                          }}
                        >
                          −
                        </button>

                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 5,
                            flex: 1
                          }}
                        >
                          {[10, 25, 45, 60].map((mins) => {
                            const isChosen = Math.round(timerGoalSeconds / 60) === mins;
                            return (
                              <button
                                key={mins}
                                onClick={() => {
                                  audioManager.playButtonHum();
                                  setTimerGoalSeconds(mins * 60);
                                }}
                                style={{
                                  height: 32,
                                  padding: '0 10px',
                                  borderRadius: 999,
                                  border: isChosen
                                    ? '1px solid rgba(var(--lg-ink), 0.78)'
                                    : '1px solid rgba(var(--lg-ink), 0.16)',
                                  background: isChosen ? 'var(--lg-label)' : 'rgba(var(--lg-ink), 0.06)',
                                  color: isChosen ? 'var(--lg-label-inv)' : 'var(--lg-label)',
                                  fontSize: 12,
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                              >
                                {mins}m
                              </button>
                            );
                          })}
                        </div>

                        <button
                          onClick={() => {
                            audioManager.playButtonHum();
                            setTimerGoalSeconds((cur) => {
                              const curMin = Math.round(cur / 60);
                              const step = curMin < 10 ? 1 : 5;
                              return Math.min(180 * 60, (curMin + step) * 60);
                            });
                          }}
                          title="Increase Time"
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: '50%',
                            border: '1px solid rgba(var(--lg-ink), 0.22)',
                            background: 'rgba(var(--lg-ink), 0.09)',
                            color: 'var(--lg-label)',
                            fontSize: 19,
                            fontWeight: 500,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            padding: 0,
                            flexShrink: 0
                          }}
                        >
                          +
                        </button>
                      </div>

                      {/* Primary Cancel & Play Buttons Below Book */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
                        <button
                          onClick={() => {
                            audioManager.playPageTurn();
                            audioManager.playDeepSoftWhoosh();
                            setIsPickingTimerDuration(false);
                            setTableStage('flying-to-shelf');
                          }}
                          title="Return Book to Shelf"
                          className="lg-glass-btn" style={{
                            ...glossyRoundBtnStyle,
                            width: 50,
                            height: 50
                          }}
                        >
                          <svg
                            width="17"
                            height="17"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                          >
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>

                        <button
                          onClick={() => {
                            audioManager.playButtonHum();
                            audioManager.primeTimerAlarmFromGesture();
                            liveReadingActivity.unlockFromUserGesture(
                              notifPrefs.liveActivityEnabled !== false
                            );
                            elapsedSecondsRef.current = 0;
                            setElapsedSeconds(0);
                            setTimerAlarmTriggered(false);
                            setIsPickingTimerDuration(false);
                            setIsChronoRunning(true);
                          }}
                          title="Start Timer"
                          className="lg-glass-btn" style={{
                            ...glossyRoundBtnStyle,
                            width: 54,
                            height: 54,
                            background: 'var(--lg-label)',
                            color: 'var(--lg-label-inv)',
                            border: '1px solid rgba(var(--lg-ink), 0.72)'
                          }}
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M8 5.5v13l11-6.5-11-6.5z" />
                          </svg>
                        </button>
                      </div>
                    </>
                  ) : (
                    /* Active / Paused Timer or Stopwatch Controls Below Book */
                    <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          if (!isChronoRunning) {
                            if (chronoMode === 'timer') {
                              audioManager.primeTimerAlarmFromGesture();
                            }
                            liveReadingActivity.unlockFromUserGesture(
                              notifPrefs.liveActivityEnabled !== false
                            );
                          }
                          setIsChronoRunning((r) => !r);
                        }}
                        title={isChronoRunning ? 'Pause' : 'Resume'}
                        className="lg-glass-btn" style={{
                          ...glossyRoundBtnStyle,
                          width: 52,
                          height: 52,
                          background: isChronoRunning ? uiPillBg : 'var(--lg-label)',
                          color: isChronoRunning ? 'var(--lg-label)' : 'var(--lg-label-inv)'
                        }}
                      >
                        {isChronoRunning ? (
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
                            <rect x="6" y="5" width="4" height="14" rx="1.2" />
                            <rect x="14" y="5" width="4" height="14" rx="1.2" />
                          </svg>
                        ) : (
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M8 5.5v13l11-6.5-11-6.5z" />
                          </svg>
                        )}
                      </button>

                      {chronoMode === 'timer' && !isChronoRunning && (
                        <button
                          onClick={() => {
                            audioManager.playButtonHum();
                            setIsPickingTimerDuration(true);
                          }}
                          title="Change Reading Duration"
                          className="lg-glass-btn" style={{
                            ...glossyRoundBtnStyle,
                            width: 52,
                            height: 52
                          }}
                        >
                          <svg
                            width="19"
                            height="19"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.1"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <circle cx="12" cy="12" r="9" />
                            <polyline points="12 7 12 12 15 14" />
                          </svg>
                        </button>
                      )}

                      <button
                        onClick={() => {
                          audioManager.playButtonHum();
                          setIsChronoRunning(false);
                          setTimerAlarmTriggered(false);
                          setTableStage('confirm-stop');
                        }}
                        title="Stop Reading"
                        className="lg-glass-btn" style={{
                          ...glossyRoundBtnStyle,
                          width: 52,
                          height: 52
                        }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                          <rect x="5" y="5" width="14" height="14" rx="2.4" />
                        </svg>
                      </button>
                    </div>
                  )
                ) : (
                  /* Stop Confirmation / Timer 00:00 Alarm Prompt Below Book (with optional page bookmark prompt!) */
                  <div
                    className="lg-fresnel"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'stretch',
                      gap: 9,
                      padding: '10px 12px 10px 15px',
                      borderRadius: 24,
                      background: uiPillBg,
                      backdropFilter: 'var(--lg-backdrop-strong)',
                      WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                      border: uiPillBorder,
                      boxShadow: uiPillShadow,
                      minWidth: 282,
                      maxWidth: 'calc(100vw - 28px)'
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 10
                      }}
                    >
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: 'var(--lg-label)',
                          whiteSpace: 'nowrap',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6
                        }}
                      >
                        {timerAlarmTriggered && chronoMode === 'timer' ? (
                          <>
                            <span className={isTimerAlarmRinging ? 'alarm-bell-ring' : undefined}>
                              <IconBell size={14} />
                            </span>
                            <span>Time is up!</span>
                          </>
                        ) : (
                          'Stopped reading?'
                        )}
                      </span>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {timerAlarmTriggered && chronoMode === 'timer' ? (
                          <>
                            {isTimerAlarmRinging && (
                              <button
                                type="button"
                                data-stop-alarm="1"
                                onClick={() => audioManager.stopTimerAlarm()}
                                title="Stop Alarm"
                                style={{
                                  height: 36,
                                  padding: '0 10px',
                                  borderRadius: 999,
                                  border: '1px solid rgba(246, 194, 118, 0.58)',
                                  background: 'rgba(246, 189, 114, 0.24)',
                                  color: 'var(--lg-warm-label)',
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  cursor: 'pointer'
                                }}
                              >
                                Stop Alarm
                              </button>
                            )}
                            <button
                              onClick={() => handleExtendReadingTimer(5)}
                              title="Add 5 minutes"
                              style={{
                                height: 36,
                                padding: '0 11px',
                                borderRadius: 999,
                                border: '1px solid rgba(var(--lg-ink), 0.24)',
                                background: 'rgba(var(--lg-ink), 0.10)',
                                color: 'var(--lg-label)',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: 'pointer'
                              }}
                            >
                              +5m
                            </button>
                            <button
                              onClick={() => handleExtendReadingTimer(10)}
                              title="Add 10 minutes"
                              style={{
                                height: 36,
                                padding: '0 11px',
                                borderRadius: 999,
                                border: '1px solid rgba(var(--lg-ink), 0.24)',
                                background: 'rgba(var(--lg-ink), 0.10)',
                                color: 'var(--lg-label)',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: 'pointer'
                              }}
                            >
                              +10m
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => {
                              audioManager.playButtonHum();
                              setTableStage('reading-active');
                              setIsChronoRunning(true);
                            }}
                            title="Keep Reading"
                            style={{
                              width: 40,
                              height: 40,
                              borderRadius: '50%',
                              border: '1px solid rgba(var(--lg-ink), 0.22)',
                              background: 'rgba(var(--lg-ink), 0.09)',
                              color: 'var(--lg-label)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                              padding: 0
                            }}
                          >
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                            >
                              <line x1="18" y1="6" x2="6" y2="18" />
                              <line x1="6" y1="6" x2="18" y2="18" />
                            </svg>
                          </button>
                        )}

                        <button
                          onClick={handleConfirmFinishReading}
                          title="Save & Return Book"
                          style={{
                            height: 38,
                            width:
                              timerAlarmTriggered && chronoMode === 'timer' ? 'auto' : 42,
                            padding:
                              timerAlarmTriggered && chronoMode === 'timer' ? '0 14px' : 0,
                            borderRadius: 999,
                            border: '1px solid rgba(var(--lg-ink), 0.65)',
                            background: 'var(--lg-label)',
                            color: 'var(--lg-label-inv)',
                            fontSize: 12.5,
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 5,
                            cursor: 'pointer'
                          }}
                        >
                          <svg
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                          {timerAlarmTriggered && chronoMode === 'timer' && <span>Finish</span>}
                        </button>
                      </div>
                    </div>

                    {/* Optional Current Page Bookmark Prompt */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: 10,
                        paddingTop: 7,
                        borderTop: '1px solid rgba(var(--lg-ink), 0.10)'
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 500,
                          color: 'var(--lg-label-2)',
                          whiteSpace: 'nowrap',
                          paddingTop: 6
                        }}
                      >
                        What page are you on?
                      </span>
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 3
                        }}
                      >
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6
                          }}
                        >
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              height: 30,
                              padding: '0 8px',
                              borderRadius: 10,
                              background: 'rgba(var(--lg-ink), 0.08)',
                              border: '1px solid rgba(var(--lg-ink), 0.16)'
                            }}
                          >
                            <input
                              className="hig-page-dash-input"
                              type="number"
                              inputMode="numeric"
                              min={0}
                              max={tableSession.book.pageCount || 9999}
                              placeholder="-"
                              value={finishPageDraft}
                              onFocus={() => audioManager.stopTimerAlarm()}
                              onChange={(e) => setFinishPageDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  void handleConfirmFinishReading();
                                }
                              }}
                              aria-label="What page are you on (optional)"
                              style={{
                                width: 52,
                                background: 'transparent',
                                border: 'none',
                                outline: 'none',
                                color: 'var(--lg-label)',
                                fontSize: 12.5,
                                fontWeight: 700,
                                textAlign: 'center',
                                fontVariantNumeric: 'tabular-nums'
                              }}
                            />
                          </div>
                          {tableSession.book.pageCount ? (
                            <span
                              style={{
                                fontSize: 11.5,
                                color: 'var(--lg-label-2)',
                                fontVariantNumeric: 'tabular-nums',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              / {tableSession.book.pageCount}
                            </span>
                          ) : null}
                        </div>
                        <span
                          style={{
                            fontSize: 10.5,
                            color: 'var(--lg-label-3)',
                            lineHeight: 1.1
                          }}
                        >
                          (optional)
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

      {/* RESTORED GLOSSY TRANSPARENT MAIN-PAGE BOTTOM LEFT (MOON/SUN) & BOTTOM RIGHT (GEAR) BUTTONS */}
      {!isHoldingPlacingBook &&
        !isSelected &&
        !isPageModalExpanded &&
        !isDeletingBook &&
        !isTableActive &&
        !isOnboardingOpen &&
        !isWelcomeRitualActive && (
        <>
          <button
            onClick={() => {
              audioManager.playButtonHum();
              setTheme((prev) => {
                const nextTheme = prev === 'dark' ? 'light' : 'dark';
                try {
                  localStorage.setItem(USER_SETTING_KEYS.theme, nextTheme);
                } catch {
                  // ignore
                }
                audioManager.setTheme(nextTheme);
                return nextTheme;
              });
            }}
            title={isLight ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
            className="lg-glass-btn" style={{
              ...glossyRoundBtnStyle,
              position: 'absolute',
              bottom: isMobile ? mobileBottomInset(16) : 34,
              left: isMobile ? 16 : 32,
              zIndex: 55
            }}
          >
            {isLight ? (
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="5" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
              </svg>
            ) : (
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>

          {isSettingsOpen && (
            <div
              className="lg-materialize lg-fresnel"
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                transformOrigin: 'calc(100% - 26px) calc(100% + 50px)',
                bottom: isMobile ? mobileBottomInset(76) : 94,
                left: isMobile ? 16 : 'auto',
                right: isMobile ? 16 : 32,
                width: isMobile ? 'auto' : 304,
                maxWidth: isMobile ? 352 : 308,
                margin: isMobile ? '0 auto' : 0,
                maxHeight: isMobile
                  ? 'calc(var(--app-height, 100dvh) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - var(--vv-bottom-offset, 0px) - 148px)'
                  : '78vh',
                overflow: 'hidden',
                background: 'var(--lg-glass-thick)',
                backdropFilter: 'var(--lg-backdrop-strong)',
                WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                border: uiPillBorder,
                borderRadius: 28,
                boxShadow: 'var(--lg-shadow-float)',
                zIndex: 75,
                color: 'var(--lg-label)',
                display: 'flex',
                flexDirection: 'column'
              }}
            >
              <div
                style={{
                  flexShrink: 0,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '13px 15px 10px',
                  borderBottom: '1px solid rgba(var(--lg-ink), 0.075)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <AppLogoBadge size={26} isLight={isLight} />
                  <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.018em' }}>
                    Settings
                  </span>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 600,
                      fontVariantNumeric: 'tabular-nums',
                      color: 'var(--lg-label-2)',
                      background: 'rgba(var(--lg-ink), 0.07)',
                      border: '1px solid rgba(var(--lg-ink), 0.11)',
                      padding: '1px 6px',
                      borderRadius: 999
                    }}
                  >
                    {APP_BUILD_VERSION}
                  </span>
                </div>
                <UserProfileAvatarButton
                  user={cloudAuth.user}
                  syncStatus={cloudAuth.syncStatus}
                  size={34}
                  onClick={() => {
                    audioManager.playButtonHum();
                    setIsSettingsOpen(false);
                    setIsGraphicsExpanded(false);
                    setIsAccountModalOpen(true);
                  }}
                />
              </div>

              <div
                data-settings-scroll="1"
                className="seamless-glass-scroll"
                style={{
                  flex: '1 1 auto',
                  minHeight: 0,
                  overflowY: 'auto',
                  overflowX: 'hidden',
                  WebkitOverflowScrolling: 'touch',
                  touchAction: 'pan-y',
                  overscrollBehavior: 'contain',
                  padding: '11px 12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 11
                }}
              >
              {/* Section 1: Shelf & Appearance (iOS insetGrouped — zero nested row borders) */}
              <div className="hig-grouped-section">
                <div
                  className="hig-grouped-row"
                  style={{
                    background: isFestiveSkin
                      ? isLight
                        ? 'rgba(53, 122, 75, 0.07)'
                        : 'rgba(164, 58, 48, 0.11)'
                      : 'transparent'
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 9,
                      fontSize: 14,
                      fontWeight: 600
                    }}
                  >
                    <IconSparkles size={16} />
                    Festive Skin
                  </span>
                  <HigSwitch
                    checked={isFestiveSkin}
                    isLight={isLight}
                    ariaLabel="Festive Skin"
                    onChange={() => {
                      audioManager.playButtonHum();
                      const next = !isFestiveSkin;
                      setIsFestiveSkin(next);
                      persistFestiveSkinEnabled(next);
                    }}
                  />
                </div>

                <div className="hig-grouped-row no-icon-divider">
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>Book Tilt</div>
                    <div style={{ fontSize: 12, color: 'var(--lg-label-2)', marginTop: 1 }}>
                      Lean end book against holder
                    </div>
                  </div>
                  <HigSwitch
                    checked={bookTiltEnabled}
                    isLight={isLight}
                    ariaLabel="Book Tilt"
                    onChange={() => {
                      audioManager.playButtonHum();
                      const next = !bookTiltEnabled;
                      setBookTiltEnabled(next);
                      if (next) {
                        setRelaxedRows({});
                      }
                      try {
                        localStorage.setItem('books_v3_tilt_enabled', next ? '1' : '0');
                      } catch {
                        // ignore
                      }
                    }}
                  />
                </div>

                {/* Expandable Adaptive Device Graphics Row */}
                <div
                  ref={graphicsSectionRef}
                  className="hig-grouped-row"
                  style={{
                    flexDirection: 'column',
                    alignItems: 'stretch',
                    padding: 0,
                    gap: 0
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      audioManager.playButtonHum();
                      setIsGraphicsExpanded((prev) => {
                        const next = !prev;
                        if (next) {
                          window.setTimeout(() => {
                            graphicsSectionRef.current?.scrollIntoView({
                              block: 'nearest',
                              behavior: 'smooth'
                            });
                          }, 30);
                        }
                        return next;
                      });
                    }}
                    style={{
                      width: '100%',
                      background: 'transparent',
                      border: 'none',
                      minHeight: 48,
                      padding: '0 12px 0 13px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      color: 'var(--lg-label)',
                      cursor: 'pointer',
                      touchAction: 'manipulation',
                      textAlign: 'left'
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 9,
                        fontSize: 14,
                        fontWeight: 600
                      }}
                    >
                      <IconShelf3D size={16} />
                      Graphics
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          padding: '1.5px 7.5px',
                          borderRadius: 999,
                          background: 'rgba(var(--lg-ink), 0.075)',
                          color: 'var(--lg-label-2)'
                        }}
                      >
                        {graphicsPref === 'auto'
                          ? `Auto (${effectiveQualityTier === 'high' ? 'High' : effectiveQualityTier === 'balanced' ? 'Med' : 'Fast'})`
                          : effectiveQualityTier === 'high'
                          ? 'High'
                          : effectiveQualityTier === 'balanced'
                          ? 'Med'
                          : 'Fast'}
                      </span>
                      <span
                        style={{
                          color: 'var(--lg-label-2)',
                          display: 'inline-flex',
                          transform: isGraphicsExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                          transition: 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)'
                        }}
                      >
                        <IconChevronRight size={14} />
                      </span>
                    </div>
                  </button>

                  {isGraphicsExpanded && (
                    <div
                      style={{
                        padding: '0 12px 11px',
                        display: 'grid',
                        gridTemplateColumns: 'repeat(4, 1fr)',
                        gap: 5
                      }}
                    >
                      {(
                        [
                          { id: 'auto', label: 'Auto' },
                          { id: 'low', label: 'Fast' },
                          { id: 'balanced', label: 'Med' },
                          { id: 'high', label: 'High' }
                        ] as Array<{ id: GraphicsPreference; label: string }>
                      ).map((opt) => {
                        const active = graphicsPref === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className="hig-press"
                            onClick={() => {
                              audioManager.playButtonHum();
                              setGraphicsPref(opt.id);
                              saveGraphicsPreference(opt.id);
                              if (opt.id === 'auto') {
                                const detected = detectHardwareQualityTier();
                                setAutoQualityTier(detected);
                                setGlobalActiveQualityTier(detected);
                              } else {
                                setGlobalActiveQualityTier(opt.id);
                              }
                            }}
                            style={{
                              minHeight: 38,
                              padding: 0,
                              borderRadius: 9,
                              border: active
                                ? '1px solid rgba(132, 169, 140, 0.5)'
                                : '1px solid rgba(var(--lg-ink), 0.12)',
                              background: active ? 'rgba(132, 169, 140, 0.22)' : 'rgba(var(--lg-ink), 0.035)',
                              color: active ? 'var(--lg-accent-label)' : 'var(--lg-label-2)',
                              fontSize: 11.5,
                              fontWeight: 600,
                              touchAction: 'manipulation',
                              cursor: 'pointer'
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Section 2: Audio & Tactile Controls (single-line 48px rows matching all other Settings rows) */}
              <div className="hig-grouped-section">
                <div className="hig-grouped-row" style={{ gap: 8 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 9,
                      fontSize: 14,
                      fontWeight: 600,
                      flexShrink: 0,
                      width: 94
                    }}
                  >
                    <IconSpeaker size={16} high={bgMusicEnabled} />
                    Ambience
                  </span>
                  <FluidVolumeSlider
                    ariaLabel="Ambience volume"
                    disabled={!bgMusicEnabled}
                    value={bgMusicVolume}
                    onLiveChange={(val) => audioManager.setBgVolume(val)}
                    onCommit={(val) => setBgMusicVolume(val)}
                  />
                  <HigSwitch
                    checked={bgMusicEnabled}
                    isLight={isLight}
                    ariaLabel="Ambience"
                    onChange={() => {
                      audioManager.playButtonHum();
                      const next = !bgMusicEnabled;
                      setBgMusicEnabled(next);
                      audioManager.setBgEnabled(next);
                    }}
                  />
                </div>

                <div className="hig-grouped-row" style={{ gap: 8 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 9,
                      fontSize: 14,
                      fontWeight: 600,
                      flexShrink: 0,
                      width: 94
                    }}
                  >
                    <IconSpeaker size={16} high={sfxEnabled} />
                    Effects
                  </span>
                  <FluidVolumeSlider
                    ariaLabel="Sound effects volume"
                    disabled={!sfxEnabled}
                    value={sfxVolume}
                    onLiveChange={(val) => audioManager.setSfxVolume(val)}
                    onCommit={(val) => setSfxVolume(val)}
                  />
                  <HigSwitch
                    checked={sfxEnabled}
                    isLight={isLight}
                    ariaLabel="Sound Effects"
                    onChange={() => {
                      audioManager.playButtonHum();
                      const next = !sfxEnabled;
                      setSfxEnabled(next);
                      audioManager.setSfxEnabled(next);
                    }}
                  />
                </div>
              </div>

              {/* Section 3: Library, Alerts & Tour */}
              <div className="hig-grouped-section">
                <button
                  type="button"
                  className="hig-grouped-row"
                  onClick={() => {
                    audioManager.playButtonHum();
                    setIsSettingsOpen(false);
                    setSettingsPopup('notifications');
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 9,
                      fontSize: 14,
                      fontWeight: 600
                    }}
                  >
                    <IconBell size={16} />
                    Notifications
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {hasAnyEnabledPushReminder(notifPrefs, allBooks) && (
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 600,
                          padding: '1.5px 7px',
                          borderRadius: 999,
                          background: 'rgba(132, 169, 140, 0.22)',
                          color: 'var(--lg-accent-label)'
                        }}
                      >
                        Push ON
                      </span>
                    )}
                    <span style={{ color: 'var(--lg-label-2)', display: 'inline-flex' }}>
                      <IconChevronRight size={14} />
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  className="hig-grouped-row"
                  onClick={() => {
                    audioManager.playButtonHum();
                    setIsSettingsOpen(false);
                    setSettingsPopup('data-update');
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 9,
                      fontSize: 14,
                      fontWeight: 600
                    }}
                  >
                    <IconSyncUpdate size={16} />
                    Update &amp; Backup
                  </span>
                  <span style={{ color: 'var(--lg-label-2)', display: 'inline-flex' }}>
                    <IconChevronRight size={14} />
                  </span>
                </button>

                <button
                  type="button"
                  className="hig-grouped-row"
                  onClick={handleStartOnboardingReplay}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 9,
                      fontSize: 14,
                      fontWeight: 600
                    }}
                  >
                    <IconSparkles size={16} />
                    Welcome Tour
                  </span>
                  <span style={{ color: 'var(--lg-label-2)', display: 'inline-flex' }}>
                    <IconChevronRight size={14} />
                  </span>
                </button>
              </div>
              </div>
            </div>
          )}

          <button
            onClick={() => {
              audioManager.playButtonHum();
              setSettingsPopup(null);
              if (isSettingsOpen) setIsGraphicsExpanded(false);
              setIsSettingsOpen(!isSettingsOpen);
            }}
            title="Settings"
            className="lg-glass-btn" style={{
              ...glossyRoundBtnStyle,
              position: 'absolute',
              bottom: isMobile ? mobileBottomInset(16) : 34,
              right: isMobile ? 16 : 32,
              background: isSettingsOpen ? 'var(--lg-selected-solid)' : uiPillBg,
              border: isSettingsOpen ? 'var(--lg-border-selected)' : uiPillBorder,
              boxShadow: isSettingsOpen
                ? 'var(--lg-shadow-selected)'
                : uiPillShadow,
              transform: isSettingsOpen ? 'scale(1.05) rotate(36deg)' : 'scale(1.0) rotate(0deg)',
              zIndex: 55
            }}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </>
      )}

      {/* 3D SCENE (mounted right after splash motion settles so 0 shader/canvas spikes occur during tilt) */}
      <div
        onTouchStartCapture={(e) => {
          if (sameDayIsoPhase === 'holding-far') {
            setSameDayIsoPhase('gliding-in');
          }
          if (
            e.touches.length === 1 &&
            isBrowseMode &&
            sortedBooks.length > 1 &&
            !isSelected &&
            !isHoldingPlacingBook &&
            !isTableActive &&
            !isDeletingBook &&
            !isStudyDimmedForLampPull
          ) {
            const t = e.touches[0];
            browseDragRef.current = {
              source: 'touch',
              pointerId: null,
              startX: t.clientX,
              startY: t.clientY,
              startBrowse: browseFloatLiveRef.current,
              dragging: false
            };
          }
        }}
        onTouchMove={(e) => {
          const st = browseDragRef.current;
          if (
            st.source !== 'touch' ||
            e.touches.length !== 1 ||
            !isBrowseMode ||
            sortedBooks.length <= 1
          ) {
            return;
          }
          const t = e.touches[0];
          const dx = t.clientX - st.startX;
          const dy = t.clientY - st.startY;
          if (!st.dragging) {
            if (Math.abs(dx) > 5 && Math.abs(dx) >= Math.abs(dy) * 0.65) {
              st.dragging = true;
            } else {
              return;
            }
          }
          const pxPerBook = isMobile ? 74 : 115;
          const maxIdx = Math.max(0, sortedBooks.length - 1);
          const nextVal = THREE.MathUtils.clamp(st.startBrowse - dx / pxPerBook, 0, maxIdx);
          handleBrowseSliderInput(nextVal);
        }}
        onTouchEnd={() => {
          if (browseDragRef.current.source === 'touch') {
            browseDragRef.current.source = null;
            browseDragRef.current.dragging = false;
          }
        }}
        onTouchCancel={() => {
          if (browseDragRef.current.source === 'touch') {
            browseDragRef.current.source = null;
            browseDragRef.current.dragging = false;
          }
        }}
        onPointerDownCapture={(e) => {
          if (sameDayIsoPhase === 'holding-far') {
            setSameDayIsoPhase('gliding-in');
          }
          if (e.pointerType === 'touch' || browseDragRef.current.source === 'touch') return;
          if (
            isBrowseMode &&
            sortedBooks.length > 1 &&
            !isSelected &&
            !isHoldingPlacingBook &&
            !isTableActive &&
            !isDeletingBook &&
            !isStudyDimmedForLampPull &&
            (e.pointerType !== 'mouse' || e.button === 0)
          ) {
            browseDragRef.current = {
              source: 'pointer',
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              startBrowse: browseFloatLiveRef.current,
              dragging: false
            };
          }
        }}
        onPointerMove={(e) => {
          const st = browseDragRef.current;
          if (
            st.source !== 'pointer' ||
            st.pointerId !== e.pointerId ||
            !isBrowseMode ||
            sortedBooks.length <= 1
          ) {
            return;
          }
          const dx = e.clientX - st.startX;
          const dy = e.clientY - st.startY;
          if (!st.dragging) {
            if (Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy) * 0.7) {
              st.dragging = true;
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
            } else {
              return;
            }
          }
          const pxPerBook = isMobile ? 74 : 115;
          const maxIdx = Math.max(0, sortedBooks.length - 1);
          const nextVal = THREE.MathUtils.clamp(st.startBrowse - dx / pxPerBook, 0, maxIdx);
          handleBrowseSliderInput(nextVal);
        }}
        onPointerUp={(e) => {
          if (
            browseDragRef.current.source === 'pointer' &&
            browseDragRef.current.pointerId === e.pointerId
          ) {
            browseDragRef.current.source = null;
            browseDragRef.current.pointerId = null;
            browseDragRef.current.dragging = false;
          }
        }}
        onPointerCancel={(e) => {
          if (
            browseDragRef.current.source === 'pointer' &&
            browseDragRef.current.pointerId === e.pointerId
          ) {
            browseDragRef.current.source = null;
            browseDragRef.current.pointerId = null;
            browseDragRef.current.dragging = false;
          }
        }}
        onWheel={(e) => {
          if (sameDayIsoPhase === 'holding-far') {
            setSameDayIsoPhase('gliding-in');
          }
          if (
            isBrowseMode &&
            sortedBooks.length > 1 &&
            !isSelected &&
            !isHoldingPlacingBook &&
            !isTableActive &&
            !isDeletingBook
          ) {
            const rawDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            const px = e.deltaMode === 1 ? rawDelta * 24 : rawDelta;
            if (Math.abs(px) > 0.2) {
              const maxIdx = Math.max(0, sortedBooks.length - 1);
              setBrowseFloat((prev) => THREE.MathUtils.clamp(prev + px / 120, 0, maxIdx));
            }
          }
        }}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          ...(isIOSStandalone ? { height: `${windowHeight}px` } : { bottom: 0, height: '100%' }),
          width: '100%',
          zIndex: 1,
          touchAction: 'none',
          visibility: activeTab === 'shelf' ? 'visible' : 'hidden',
          pointerEvents:
            activeTab === 'shelf' && !isStudyDimmedForLampPull ? 'auto' : 'none'
        }}
      >
        {isSceneMounted && (
        <Canvas
          frameloop={
            activeTab === 'shelf' &&
            !isDocHidden &&
            !isModalOpen &&
            modalEditingBook === null &&
            repositionModalBook === null &&
            !isAccountModalOpen &&
            !bookReminderModalState.open &&
            settingsPopup === null
              ? effectiveQualityTier === 'low'
                ? 'demand'
                : 'always'
              : 'never'
          }
          dpr={qualityProfile.initialDpr}
          camera={{ position: [0, 0.15, 9.94], fov: 45 }}
          shadows={qualityProfile.shadowsEnabled ? { type: THREE.PCFShadowMap } : false}
          gl={{
            powerPreference: 'high-performance',
            antialias: qualityProfile.antialias,
            stencil: false,
            depth: true,
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.18
          }}
          onPointerLeave={() => {
            setHoveredBookId(null);
            document.body.style.cursor = 'default';
          }}
          onPointerDown={(e) => {
            if (sameDayIsoPhase === 'holding-far') {
              setSameDayIsoPhase('gliding-in');
            }
            if (isActionMenuOpen) {
              setIsActionMenuOpen(false);
              return;
            }
            if (e.target === e.currentTarget && selectedId !== null && !isBookOpen) {
              audioManager.playThump();
              setSelectedId(null);
              setIsFlipped(false);
              setShowDetailsSheet(false);
            }
            if (isDropdownOpen) setIsDropdownOpen(false);
            if (isSettingsOpen) setIsSettingsOpen(false);
          }}
        >
          <SceneFirstFramesNotifier onPainted={handleSceneFirstFramesPainted} />

          <AdaptivePerformanceGovernor
            preference={graphicsPref}
            profile={qualityProfile}
            isMobile={isMobile}
            isHeavyTransition={
              isLoading ||
              isSelected ||
              isDeletingBook ||
              isTableActive ||
              isBrowseMode ||
              isHoldingPlacingBook ||
              isOnboardingOpen ||
              isWelcomeRitualActive ||
              isSameDayIsoActive
            }
            onAutoDowngradeTier={handleAutoDowngradeTier}
          />

          <SceneThemeController
            theme={effectiveSceneTheme}
            themeProgressRef={themeProgressRef}
            shadowsEnabled={qualityProfile.shadowsEnabled}
            cinemaDawnTransition={isCinemaDawnTransition}
            shadowActivityKey={`${books.length}:${totalShelves}:${isHoldingPlacingBook ? `${hoveredPlacement?.row ?? 0}-${hoveredPlacement?.slot ?? 0}` : '0'}:${bookTiltEnabled ? 't' : 'f'}:${isFestiveSkin ? 'xmas' : 'std'}`}
          />

          <CameraController
            isSelected={isSelected}
            isDeleting={isDeletingBook || isTableActive}
            isPickingPosition={isHoldingPlacingBook}
            isBrowseMode={isBrowseMode}
            isIdle={isIdle}
            onboardingStage={activeCameraStage}
            books={books}
            bookShelfPositions={bookShelfPositions}
            totalShelves={totalShelves}
            browsedTargetPos={browsedTargetPos}
            isUserInteracting={isUserInteracting}
            isMobile={isMobile}
            isFestive={isFestiveSkin}
            controlsRef={controlsRef}
          />

          <NeutralLibraryLightingRig
            totalShelves={totalShelves}
            isSelected={isSelected}
            isPickingPosition={isHoldingPlacingBook}
            disableLampInteraction={isHoldingFarIsometric}
            isMobile={isMobile}
            lampMood={lampMood}
            studyDimmed={isStudyDimmedForLampPull}
            lampPullSignal={lampPullSignal}
            directChainInputRef={directChainInputRef}
            quality={qualityProfile}
            onLampPullPhaseChange={isOnboardingOpen ? setLampPullPhase : undefined}
            onToggleLampMood={handleToggleLampMood}
            themeProgressRef={themeProgressRef}
          />

          <DarkFocusCurtain
            active={isSelected}
            fastDismiss={isDeletingBook || isTableActive}
            softDim={true}
            quality={qualityProfile}
            themeProgressRef={themeProgressRef}
          />

          <FastModeFrameDirector
            enabled={
              effectiveQualityTier === 'low' &&
              activeTab === 'shelf' &&
              !isDocHidden &&
              !isModalOpen &&
              modalEditingBook === null &&
              repositionModalBook === null &&
              !isAccountModalOpen &&
              !bookReminderModalState.open &&
              settingsPopup === null
            }
            activityKey={`${activeShelfId}:${books.length}:${theme}:${lampMood}:${lampPullSignal}:${selectedId ?? 'n'}:${isFlipped ? 1 : 0}:${isBookOpen ? 1 : 0}:${openPageIndex}:${pageTurnSignal}:${isBrowseMode ? browseFloat.toFixed(3) : 'nb'}:${effectiveHoveredId ?? 'nh'}:${highlightedBookId ?? 'nhl'}:${hoveredPlacement ? `${hoveredPlacement.row}-${hoveredPlacement.slot}` : 'np'}:${isFestiveSkin ? 'f' : 's'}:${tableStage}:${overlayChoiceHighlight ?? 'nc'}:${sameDayIsoPhase}`}
            isMotionScene={
              isLoading ||
              isDeletingBook ||
              isHoldingPlacingBook ||
              isOnboardingOpen ||
              isWelcomeRitualActive ||
              (isSameDayIsoActive && sameDayIsoPhase === 'gliding-in') ||
              (isTableActive &&
                !isTableMinimized &&
                (tableStage === 'flying-to-table' || tableStage === 'flying-to-shelf'))
            }
            isAmbientScene={(isTableActive && !isTableMinimized) || isIdle}
            themeProgressRef={themeProgressRef}
          />
          <group userData={{ isMainShelfGroup: true }}>
          <ArchitecturalBookcase
            shelfCount={totalShelves}
            shelfTitle={
              (isOnboardingOpen && onboardingLivePlaqueTitle) ||
              activeShelfObj?.name ||
              'Main Shelf'
            }
            onboardingStage={activeCameraStage}
            quality={qualityProfile}
            themeProgressRef={themeProgressRef}
          />

          {isFestiveSkin && (
            <group userData={{ isSpotlightBg: true }}>
              <FestiveHolidaySkin
                totalShelves={totalShelves}
                studyDimmed={isStudyDimmedForLampPull}
                quality={qualityProfile}
                themeProgressRef={themeProgressRef}
              />
            </group>
          )}

          {!isHoldingPlacingBook &&
            shelfLayout.bookends.map((be) => (
              <ShelfBookend
                key={`bookend-${be.row}`}
                x={be.rightEdgeX}
                shelfRow={be.row}
                totalShelves={totalShelves}
                isRelaxedLean={bookTiltEnabled && (relaxedRows[be.row] ?? true)}
                isFestive={isFestiveSkin}
                interactive={!isSelected && !isTableActive && !isHoldingFarIsometric}
                quality={qualityProfile}
                onToggleLean={handleToggleRowLean}
              />
            ))}

          {isHoldingPlacingBook && placementMode === 'glide' && editingBook && (
            <GlidedPlacementPlane
              totalShelves={totalShelves}
              books={books}
              editingBook={editingBook}
              isMobile={isMobile}
              hoveredPlacement={hoveredPlacement}
              onHoverSlot={setHoveredPlacement}
              onConfirmPlacement={handleConfirmPlacement}
              onStartDrag={() => setIsDraggingShelf(true)}
              onEndDrag={() => setIsDraggingShelf(false)}
            />
          )}

          {isHoldingPlacingBook && (
            <GhostBookPreview
              totalShelves={totalShelves}
              books={books}
              editingBook={editingBook}
              hoveredPlacement={hoveredPlacement}
            />
          )}

          {books
            .filter(
              (b) =>
                b.id !== activeDeleteRun?.book.id &&
                !(isTableActive && b.id === tableSession?.book.id)
            )
            .map((book) => {
              const pos = bookShelfPositions.get(book.id!) || { x: 0, row: 0, leanZ: 0 };
              const isThisSelected = selectedId === book.id;
              const isNeighbor =
                effectiveHoveredId !== null &&
                effectiveHoveredId !== undefined &&
                (pos.prevId === effectiveHoveredId || pos.nextId === effectiveHoveredId);

              return (
                <BookMesh
                  key={book.id}
                  book={book}
                  shelfX={pos.x}
                  shelfRow={pos.row}
                  leanAngleZ={pos.leanZ}
                  totalShelves={totalShelves}
                  isSelected={isThisSelected}
                  isFlipped={isThisSelected && isFlipped}
                  isBookOpen={isThisSelected && isBookOpen}
                  showDetailsSheet={isThisSelected && showDetailsSheet}
                  activeLeftEntry={isThisSelected ? openLeftEntry : undefined}
                  activeRightEntry={isThisSelected ? openRightEntry : undefined}
                  entryCount={(book.id !== undefined && entriesCountMap.get(book.id)) || 0}
                  pageTurnSignal={pageTurnSignal}
                  isDeleting={false}
                  isHighlighted={highlightedBookId === book.id}
                  isPlacing={editingBook?.id === book.id}
                  isHovered={effectiveHoveredId === book.id}
                  isNeighborHovered={isNeighbor}
                  isEditingOrAdding={false}
                  isBrowseMode={isBrowseMode}
                  isMobile={isMobile}
                  hasSelection={false}
                  sceneInteractionRef={sceneInteractionRef}
                  keepShelfVisibleOnSelect={true}
                  shadowsEnabled={qualityProfile.shadowsEnabled}
                  isLowQuality={effectiveQualityTier === 'low'}
                  livePosesRef={liveBookPosesRef}
                  placementMode={placementMode}
                  ghostNormPos={ghostNormPos}
                  pointerPos={pointerPos}
                  onHover={handleBookHover}
                  onUnhover={handleBookUnhover}
                  onSelect={handleBookSelect}
                  onTurnOpenPage={handleTurn3DOpenPage}
                />
              );
            })}
          </group>

          <TrashcanDeleteDirector
            activeRun={activeDeleteRun}
            totalShelves={totalShelves}
            isMobile={isMobile}
            neutralCamZ={adaptiveNeutralShelfCamZ}
            controlsRef={controlsRef}
            onRunFinished={handleFinishDeleteRun}
          />

          <ReadingTableDirector
            session={tableSession}
            stage={isTableMinimized ? 'idle' : tableStage}
            externalChoiceHighlight={overlayChoiceHighlight}
            deferPrewarm={
              isLoading ||
              isWelcomeRitualActive ||
              isSameDayIsoActive ||
              isOnboardingOpen ||
              isHoldingPlacingBook ||
              isDeletingBook
            }
            totalShelves={totalShelves}
            neutralCamZ={adaptiveNeutralShelfCamZ}
            isFestive={isFestiveSkin}
            quality={qualityProfile}
            themeProgressRef={themeProgressRef}
            controlsRef={controlsRef}
            onFlightToTableComplete={() => setTableStage('choosing-mode')}
            onSelectMode={handleChooseChronoMode}
            onFlightToShelfComplete={() => {
              setTableStage('idle');
              setTableSession(null);
            }}
          />

          {!isTableActive && (
            <OrbitControls
              ref={controlsRef}
              enabled={
                !selectedId &&
                !isDeletingBook &&
                !isHoldingPlacingBook &&
                !isBrowseMode &&
                !isIdle &&
                !isOnboardingOpen &&
                !isWelcomeRitualActive &&
                !isSameDayIsoActive
              }
              maxPolarAngle={Math.PI / 2 - 0.03}
              minDistance={3.5}
              maxDistance={48}
              onStart={() => {
                isUserInteracting.current = true;
              }}
              onEnd={() => {
                isUserInteracting.current = false;
              }}
            />
          )}
        </Canvas>
        )}
      </div>

      {/* ADD OR EDIT BOOK MODAL */}
      <AddBookModal
        isOpen={isModalOpen || modalEditingBook !== null}
        isLight={isLight}
        isMobile={isMobile}
        uiPillBorder={uiPillBorder}
        bookToEdit={modalEditingBook}
        onClose={() => {
          setIsModalOpen(false);
          setModalEditingBook(null);
        }}
        onSaveBook={async (payload) => {
          const addedId = await handleSaveNewBook(payload);
          if (isOnboardingOpen) {
            onboardingDraftBookIdRef.current = addedId;
          }
        }}
        onUpdateBook={handleUpdateExistingBook}
      />

      {/* BOOK-SPECIFIC READING REMINDER MODAL */}
      <BookReminderModal
        isOpen={bookReminderModalState.open}
        isLight={isLight}
        isMobile={isMobile}
        uiPillBorder={uiPillBorder}
        books={allBooks.filter((b) => b.id === undefined || !pendingDeletedIds.includes(b.id))}
        initialBook={bookReminderModalState.initialBook}
        existingRule={bookReminderModalState.existingRule}
        isBusy={isPushBusy}
        statusMessage={bookReminderStatusMsg}
        onClose={() => {
          audioManager.playButtonHum();
          setBookReminderModalState({ open: false, initialBook: null, existingRule: null });
        }}
        onSave={handleSaveBookReminder}
        onDelete={handleDeleteBookReminder}
        onTestPush={handleTestBookReminderPush}
      />

      {/* ZERO-RAYCAST DIRECT DOM TOUCH ZONE FOR BRASS CORD PULL (0.00ms Three.js raycasting at 120Hz!) */}
      {activeTab === 'shelf' &&
        isStudyDimmedForLampPull &&
        !isLoading &&
        (!isOnboardingOpen || onboardingCameraStage === 'lamp-unlit') && (
          <DirectLampChainTouchZone
            inputRef={directChainInputRef}
            onPullPhaseChange={isOnboardingOpen ? setLampPullPhase : undefined}
            onIgniteLamp={handleToggleLampMood}
          />
        )}

      {/* RETURNING-READER "WELCOME BACK" FLOATING WHITE CURSIVE QUOTE & ACORN PULL SEQUENCE */}
      <WelcomeBackRitualOverlay
        isOpen={isWelcomeRitualActive && !isLoading}
        phase={welcomePhase}
        readerName={welcomeReaderName}
        bookPhrase={welcomeBookPhrase}
        isMobile={isMobile}
      />

      {/* FIRST-TIME INTERACTIVE 3D LIBRARY ONBOARDING (starts with Add to Home Screen!) */}
      <LibraryOnboardingFlow
        key={`${onboardingNonce}-${isOnboardingOpen ? 'open' : 'closed'}`}
        isOpen={isOnboardingOpen && !isAccountModalOpen && !isModalOpen}
        isReplay={isOnboardingReplay}
        theme={theme}
        isMobile={isMobile}
        uiPillBorder={uiPillBorder}
        initialShelfName={activeShelfObj?.name || 'Main Shelf'}
        booksCount={books.length}
        isHoldingPlacingBook={isHoldingPlacingBook}
        placementConfirmedNonce={placementConfirmedNonce}
        isStudyLit={isOnboardingStudyLit}
        lampPullPhase={lampPullPhase}
        isBrowseMode={isBrowseMode}
        activeBrowseIndex={activeBrowseIndex}
        browseFloat={clampedBrowseFloat}
        browsedBookTitle={browsedBook?.title || ''}
        dailyReminderEnabled={notifPrefs.streakReminderEnabled}
        dailyReminderTime={notifPrefs.reminderTime}
        isSignedIn={cloudAuth.user !== null}
        signedInDisplayName={cloudAuth.user?.displayName || cloudAuth.user?.email}
        onSessionInteract={() => setIsOnboardingSessionActive(true)}
        onCameraStageChange={setOnboardingCameraStage}
        onLiveDraftShelfName={setOnboardingLivePlaqueTitle}
        onRequestPlacementMode={setPlacementMode}
        onSetBrowseMode={handleOnboardingSetBrowseMode}
        onPullLampChainWithTheme={(chosenTheme) => {
          markCordPulledToday();
          setIsOnboardingSessionActive(true);
          setLampPullSignal((s) => s + 1);
          audioManager.playLampSwitch();
          setTheme(chosenTheme);
          audioManager.setTheme(chosenTheme);
          setOnboardingLitNonce(onboardingNonce);
        }}
        onSaveShelfName={async (nextName) => {
          setIsOnboardingSessionActive(true);
          const clean = nextName.trim() || 'Main Shelf';
          if (activeShelfObj?.id !== undefined && clean !== activeShelfObj.name) {
            await handleRenameShelfCollection(activeShelfObj.id, clean);
          }
        }}
        onPickStarterOrResolvedBook={async (resolved: ResolvedBookData, dominantColor?: string) => {
          setIsOnboardingSessionActive(true);
          const addedId = await handleSaveNewBook({
            resolvedBook: resolved,
            pageCount: resolved.pageCount || 320,
            format: resolved.format || 'Hardcover',
            bindingFinish: 'auto',
            readingStatus: 'reading',
            rating: 5,
            personalNotes: '',
            ...(dominantColor ? { spineDominantColor: dominantColor } : {})
          });
          onboardingDraftBookIdRef.current = addedId;
        }}
        onOpenFullAddBookScanner={() => {
          setIsOnboardingSessionActive(true);
          setIsModalOpen(true);
        }}
        onOpenAccountSignIn={() => {
          setIsOnboardingSessionActive(true);
          setAccountModalInitialTab('signin');
          setIsAccountModalOpen(true);
        }}
        onOpenAccountSignUp={() => {
          setIsOnboardingSessionActive(true);
          setAccountModalInitialTab('signup');
          setIsAccountModalOpen(true);
        }}
        onToggleDailyReminder={() => {
          void handleToggleStreakPush();
        }}
        onChangeDailyReminderTime={(nextTime) => {
          handleUpdateNotifPrefs({ reminderTime: nextTime });
        }}
        onCompleteOnboarding={handleCompleteOnboarding}
      />

      {/* REPOSITION, MOVE OR DUPLICATE BOOK ACROSS SHELVES (WITH OR WITHOUT TIMESTAMPS) */}
      <RepositionBookModal
        isOpen={repositionModalBook !== null}
        book={repositionModalBook}
        shelves={shelves}
        currentShelfId={activeShelfId}
        bookCountByShelf={bookCountByShelfMap}
        sessionCount={repositionBookSessionStats.count}
        totalSessionSeconds={repositionBookSessionStats.totalSeconds}
        isLight={isLight}
        isMobile={isMobile}
        uiPillBorder={uiPillBorder}
        onClose={() => setRepositionModalBook(null)}
        onRepositionOnCurrentShelf={(targetBook) => {
          setRepositionModalBook(null);
          setSelectedId(null);
          setIsFlipped(false);
          setIsBookOpen(false);
          setShowDetailsSheet(false);
          setIsActionMenuOpen(false);
          startPlacingBook(targetBook);
        }}
        onCreateNewShelfInline={handleCreateShelfInlineForTransfer}
        onTransferBookToShelf={handleTransferBookToShelf}
      />

      {/* OPTIONAL USER ACCOUNT, PROFILE IMAGE & CLOUD SYNC MODAL */}
      <UserAccountModal
        isOpen={isAccountModalOpen}
        isLight={isLight}
        isMobile={isMobile}
        uiPillBorder={uiPillBorder}
        authSnapshot={cloudAuth}
        initialTab={accountModalInitialTab}
        backLabel={isOnboardingOpen ? '‹ Tour' : '‹ Settings'}
        localCounts={{
          books: allBooks.length,
          shelves: shelves.length,
          entries: allEntries.length,
          sessions: allSessions.length
        }}
        onBackToSettings={() => {
          setIsAccountModalOpen(false);
          if (!isOnboardingOpen) {
            setIsSettingsOpen(true);
          }
        }}
        onClose={() => {
          setIsAccountModalOpen(false);
        }}
      />
    </div>
  );
}
