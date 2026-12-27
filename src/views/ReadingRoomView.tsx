import {
  useState,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type UIEvent,
  type WheelEvent
} from 'react';
import { createPortal } from 'react-dom';
import type { BookPageEntry, BookReadingSession, ReadingStatus, SavedBook } from '../db';
import {
  getBookDimensions,
  getFoilColors,
  prewarmBookCovers
} from '../books/bookUtils';
import type {
  NotificationPrefs,
  ReadingStreakStats
} from '../notifications/notificationManager';
import { audioManager } from '../audio/SoundSystem';
import { TypesetBookPageView } from '../components/OpenBookStudio';
import { FestiveTabBackdrop } from '../components/FestiveTabBackdrop';
import { getHigThemeTokens, type HigThemeTokens } from '../styles/higTheme';
import {
  AppLogoBadge,
  BookCoverImg,
  HigCloseButton,
  HigPullDownSelect,
  HigSwipeSheet,
  IconBell,
  IconBookOpen,
  IconChevronLeft,
  IconChevronRight,
  IconPlus,
  IconSearch,
  IconShelf3D,
  IconXMark
} from '../components/HigPrimitives';

export type SubViewMode = 'covers' | 'commonplace' | 'spectrum';
export interface ReadingRoomFocusTarget {
  subView: SubViewMode;
  bookId?: number;
  nonce: number;
}
type SortMode = 'recent' | 'rating' | 'pages' | 'title' | 'shelf';
type FilterMode = 'all' | 'with-pages' | 'hardcover' | ReadingStatus;

interface BookReadingStatsSummary {
  totalSeconds: number;
  sessionCount: number;
  longestSeconds: number;
  avgSeconds: number;
  daysMap: Map<string, number>;
  uniqueDaysCount: number;
  lastPickedUpKey: string | null;
  sessions: BookReadingSession[];
}

function modIndex(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function cosineMorph01(absD: number): number {
  if (absD >= 1) return 0;
  if (absD <= 0) return 1;
  return 0.5 * (1 + Math.cos(absD * Math.PI));
}

function formatCompactSessionDate(dateKey: string): string {
  const todayKey = daysAgoDateKey(0);
  const yesterdayKey = daysAgoDateKey(1);
  if (dateKey === todayKey) return 'Today';
  if (dateKey === yesterdayKey) return 'Yest';
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function computePeakReadingWindow(sessions: BookReadingSession[]): string {
  if (sessions.length === 0) return '—';
  const buckets = { Morning: 0, Afternoon: 0, Evening: 0, Night: 0 };
  for (const s of sessions) {
    const hr = new Date(s.createdAt).getHours();
    const w = Math.max(60, s.durationSeconds || 60);
    if (hr >= 5 && hr <= 11) buckets.Morning += w;
    else if (hr >= 12 && hr <= 16) buckets.Afternoon += w;
    else if (hr >= 17 && hr <= 20) buckets.Evening += w;
    else buckets.Night += w;
  }
  let best: keyof typeof buckets = 'Evening';
  let bestVal = -1;
  for (const k of ['Morning', 'Afternoon', 'Evening', 'Night'] as const) {
    if (buckets[k] > bestVal) {
      bestVal = buckets[k];
      best = k;
    }
  }
  return best;
}

function computeLongestLibraryStreak(sessions: BookReadingSession[]): number {
  const uniqueKeys = Array.from(
    new Set(sessions.filter((s) => s.durationSeconds > 0).map((s) => s.dateKey))
  ).sort();
  if (uniqueKeys.length === 0) return 0;
  let best = 1;
  let cur = 1;
  for (let i = 1; i < uniqueKeys.length; i++) {
    const [y1, m1, d1] = uniqueKeys[i - 1].split('-').map(Number);
    const [y2, m2, d2] = uniqueKeys[i].split('-').map(Number);
    const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
    const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
    const diffDays = Math.round((t2 - t1) / 86400000);
    if (diffDays === 1) {
      cur += 1;
      if (cur > best) best = cur;
    } else if (diffDays > 1) {
      cur = 1;
    }
  }
  return best;
}

function computeCurrentMondayWeek(sessions: BookReadingSession[]) {
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const jsDay = now.getDay(); // 0=Sun..6=Sat
  const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;
  const monday = new Date(now);
  monday.setDate(now.getDate() + mondayOffset);
  const todayKey = toLocalDateKey(now.getTime());

  const secByDate = new Map<string, number>();
  for (const s of sessions) {
    if (s.durationSeconds > 0) {
      secByDate.set(s.dateKey, (secByDate.get(s.dateKey) || 0) + s.durationSeconds);
    }
  }

  const labels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return labels.map((lbl, idx) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + idx);
    const key = toLocalDateKey(d.getTime());
    const mins = Math.round((secByDate.get(key) || 0) / 60);
    return { label: lbl, key, minutes: mins, isToday: key === todayKey };
  });
}

const SPECTRUM_WINDOW_OFFSETS = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6] as const;
const SCRUBBER_TICK_INDICES = Array.from({ length: 49 }, (_, i) => i - 24);

interface VirtualBookNode {
  root: HTMLDivElement;
  spine: HTMLDivElement | null;
  cover: HTMLDivElement | null;
  lastW: number;
  lastH: number;
  lastZ: number;
}

function SpectrumInfiniteTab({
  books,
  entriesByBook,
  statsByBookId,
  readingSessions,
  initialBookId,
  isLight,
  isMobile,
  isFestive,
  hig,
  bottomDockHost,
  bottomControlInset,
  streakStats,
  notifPrefs,
  pushStatusMsg,
  isPushBusy,
  onToggleStreakPush,
  onUpdateNotifPrefs,
  onInspectOnShelf,
  onOpenBookReader,
  onStartBookTimer,
  onAddManualReadingTime,
  onUpdateBookCurrentPage
}: {
  books: SavedBook[];
  entriesByBook: Map<number, BookPageEntry[]>;
  statsByBookId: Map<number, BookReadingStatsSummary>;
  readingSessions: BookReadingSession[];
  initialBookId: number | null;
  isLight: boolean;
  isMobile: boolean;
  isFestive: boolean;
  hig: HigThemeTokens;
  bottomDockHost: HTMLDivElement | null;
  bottomControlInset: string;
  streakStats?: ReadingStreakStats;
  notifPrefs?: NotificationPrefs;
  pushStatusMsg?: string;
  isPushBusy: boolean;
  onToggleStreakPush?: () => void;
  onUpdateNotifPrefs?: (patch: Partial<NotificationPrefs>) => void;
  onInspectOnShelf: (bookId: number) => void;
  onOpenBookReader: (bookId: number, entryIndex?: number) => void;
  onStartBookTimer: (bookId: number) => void;
  onAddManualReadingTime: (bookId: number, durationMinutes: number, dateKey: string) => void;
  onUpdateBookCurrentPage?: (bookId: number, currentPage: number) => void;
}) {
  const initialIndex = useMemo(() => {
    if (initialBookId === null) return 0;
    const found = books.findIndex((b) => b.id === initialBookId);
    return found >= 0 ? found : 0;
  }, [books, initialBookId]);

  const [windowCenter, setWindowCenter] = useState<number>(initialIndex);
  const [activeWorld, setActiveWorld] = useState<number>(initialIndex);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState<boolean>(false);
  const [isRhythmSheetOpen, setIsRhythmSheetOpen] = useState<boolean>(false);
  const [localPageMap, setLocalPageMap] = useState<Record<number, number>>({});

  // Continuous 60/120fps physics refs (world-index keyed — zero slot-swap teleportation or layout thrashing!)
  const currentPosRef = useRef<number>(initialIndex);
  const targetPosRef = useRef<number>(initialIndex);
  const dragTargetPosRef = useRef<number>(initialIndex);
  const velocityRef = useRef<number>(0);
  const windowCenterRef = useRef<number>(initialIndex);
  const activeWorldRef = useRef<number>(initialIndex);
  const syncVisualsRef = useRef<(() => void) | null>(null);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startPos: number;
    lastX: number;
    lastTime: number;
    pxPerBook: number;
    movedPx: number;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startPos: 0,
    lastX: 0,
    lastTime: 0,
    pxPerBook: 54,
    movedPx: 0
  });

  const virtualNodesRef = useRef<Map<number, VirtualBookNode>>(new Map());
  const ticksTrackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isRhythmSheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsRhythmSheetOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isRhythmSheetOpen]);

  const virtualWorldIndices = useMemo(
    () =>
      books.length <= 1
        ? [0]
        : SPECTRUM_WINDOW_OFFSETS.map((offset) => windowCenter + offset),
    [books.length, windowCenter]
  );

  const coverW = isMobile ? 82 : 98;
  const coverH = isMobile ? 124 : 148;

  // Enlarged proportional spine dimensions for each book
  const bookMetrics = useMemo(() => {
    const scale = isMobile ? 0.94 : 1.1;
    return books.map((b) => {
      const dim = getBookDimensions(b);
      const sw = Math.max(18, Math.min(31, Math.round(dim.thickness * 70 * scale)));
      const sh = Math.max(86, Math.min(114, Math.round(dim.height * 44 * scale)));
      return { sw, sh };
    });
  }, [books, isMobile]);

  // Synchronously position any newly mounted far-edge virtual book nodes before paint
  useLayoutEffect(() => {
    syncVisualsRef.current?.();
  }, [virtualWorldIndices, bookMetrics, coverW, coverH]);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    const singleBook = books.length <= 1;
    const totalCount = Math.max(1, books.length);
    const baseGap = isMobile ? 5.5 : 6.5;
    const centerExtraGap = isMobile ? 4.5 : 5.5;
    const xMap = new Map<number, number>();
    const morphMap = new Map<number, number>();

    const applyVisualTransforms = () => {
      const pos = singleBook ? 0 : currentPosRef.current;

      // Update bottom scroller ruler ticks via pure GPU translate3d (3 ticks * 8px = 24px per book)
      if (ticksTrackRef.current) {
        const tickOffset = -(((pos * 24) % 24 + 24) % 24);
        ticksTrackRef.current.style.transform = `translate3d(${tickOffset.toFixed(2)}px, 0, 0)`;
      }

      if (singleBook) {
        const node = virtualNodesRef.current.get(0);
        if (node) {
          if (node.lastW !== coverW) {
            node.root.style.width = `${coverW}px`;
            node.lastW = coverW;
          }
          if (node.lastH !== coverH) {
            node.root.style.height = `${coverH}px`;
            node.lastH = coverH;
          }
          node.root.style.transform = `translate3d(${(-coverW * 0.5).toFixed(2)}px, ${(-coverH * 0.5).toFixed(2)}px, 0)`;
          node.root.style.borderRadius = '3px 8px 8px 3px';
          node.root.style.opacity = '1';
          node.root.style.pointerEvents = 'auto';
          node.root.style.zIndex = '50';
          if (node.spine) node.spine.style.opacity = '0';
          if (node.cover) {
            node.cover.style.opacity = '1';
            node.cover.style.transform = 'scale3d(1, 1, 1)';
          }
        }
        return;
      }

      // Compute C1-continuous cumulative half-span positions across the active virtual range.
      // Because cosineMorph01(frac) + cosineMorph01(1 - frac) === 1 identically, the combined width
      // of the two center-transitioning books is invariant and flanking spines move at 100% constant speed!
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const minI = Math.min(i0 - 7, windowCenterRef.current - 7);
      const maxI = Math.max(i0 + 8, windowCenterRef.current + 7);

      xMap.clear();
      morphMap.clear();

      const spanOf = (worldIdx: number): number => {
        const bIdx = modIndex(worldIdx, totalCount);
        const bm = bookMetrics[bIdx] || { sw: 22, sh: 96 };
        const m = cosineMorph01(Math.abs(worldIdx - pos));
        morphMap.set(worldIdx, m);
        const w = m <= 0.0004 ? bm.sw : bm.sw + (coverW - bm.sw) * m;
        const g = baseGap + centerExtraGap * m;
        return w + g;
      };

      const span0 = spanOf(i0);
      const span1 = spanOf(i0 + 1);
      const dist01 = 0.5 * (span0 + span1);
      const x0 = -frac * dist01;
      xMap.set(i0, x0);
      xMap.set(i0 + 1, x0 + dist01);

      let prevSpanR = span1;
      let prevXR = x0 + dist01;
      for (let i = i0 + 2; i <= maxI; i++) {
        const sp = spanOf(i);
        prevXR += 0.5 * (prevSpanR + sp);
        xMap.set(i, prevXR);
        prevSpanR = sp;
      }

      let prevSpanL = span0;
      let prevXL = x0;
      for (let i = i0 - 1; i >= minI; i--) {
        const sp = spanOf(i);
        prevXL -= 0.5 * (prevSpanL + sp);
        xMap.set(i, prevXL);
        prevSpanL = sp;
      }

      for (const [worldIdx, node] of virtualNodesRef.current) {
        const d = worldIdx - pos;
        const absD = Math.abs(d);
        if (absD > 5.35) {
          node.root.style.opacity = '0';
          node.root.style.pointerEvents = 'none';
          continue;
        }

        const bIdx = modIndex(worldIdx, totalCount);
        const bm = bookMetrics[bIdx] || { sw: 22, sh: 96 };
        const morph = morphMap.get(worldIdx) ?? cosineMorph01(absD);
        const isPureSpine = morph <= 0.0004;

        const w = isPureSpine ? bm.sw : bm.sw + (coverW - bm.sw) * morph;
        const h = isPureSpine ? bm.sh : bm.sh + (coverH - bm.sh) * morph;

        // Flanking spines have constant integer bm.sw x bm.sh -> zero width/height layout writes!
        if (Math.abs(w - node.lastW) > 0.04) {
          node.root.style.width = isPureSpine ? `${bm.sw}px` : `${w.toFixed(2)}px`;
          node.lastW = w;
        }
        if (Math.abs(h - node.lastH) > 0.04) {
          node.root.style.height = isPureSpine ? `${bm.sh}px` : `${h.toFixed(2)}px`;
          node.lastH = h;
        }

        const x = xMap.get(worldIdx) ?? d * (bm.sw + baseGap);
        const yLift = isPureSpine ? 0 : -2.5 * morph;
        const tx = x - w * 0.5;
        const ty = yLift - h * 0.5;
        const depthScale = 1 - Math.min(0.16, Math.max(0, absD - 1.0) * 0.042);
        const edgeFade = absD <= 3.7 ? 1 : Math.max(0, 1 - (absD - 3.7) / 1.55);
        const z = Math.round(60 - absD * 10);

        if (z !== node.lastZ) {
          node.root.style.zIndex = String(z);
          node.lastZ = z;
        }
        node.root.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${depthScale.toFixed(3)})`;
        node.root.style.borderRadius = morph > 0.45 ? '3px 8px 8px 3px' : '3px 3px 2px 2px';
        node.root.style.opacity = edgeFade >= 0.999 ? '1' : edgeFade.toFixed(3);
        node.root.style.pointerEvents = edgeFade > 0.18 ? 'auto' : 'none';

        if (node.spine) {
          node.spine.style.opacity = isPureSpine ? '1' : (1 - morph).toFixed(3);
        }
        if (node.cover) {
          if (isPureSpine) {
            node.cover.style.opacity = '0';
          } else {
            node.cover.style.opacity = morph.toFixed(3);
            node.cover.style.transform = `scale3d(${(w / coverW).toFixed(4)}, ${(h / coverH).toFixed(4)}, 1)`;
          }
        }
      }
    };

    syncVisualsRef.current = applyVisualTransforms;

    const tick = (now: number) => {
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (singleBook) {
        currentPosRef.current = 0;
        targetPosRef.current = 0;
        dragTargetPosRef.current = 0;
        velocityRef.current = 0;
      } else if (dragRef.current.active) {
        // Tight frame-rate-independent finger tracking filters 1px touch digitizer staircase jitter
        const alpha = 1 - Math.exp(-dtSec * 46);
        currentPosRef.current += (dragTargetPosRef.current - currentPosRef.current) * alpha;
      } else {
        // Closed-form analytical critically-damped spring (zeta = 1.0, omega = 16.5 -> zero overshoot!)
        const omega = 16.5;
        const xDiff = currentPosRef.current - targetPosRef.current;
        if (Math.abs(xDiff) < 0.0006 && Math.abs(velocityRef.current) < 0.004) {
          currentPosRef.current = targetPosRef.current;
          velocityRef.current = 0;
        } else {
          const expTerm = Math.exp(-omega * dtSec);
          const temp = (velocityRef.current + omega * xDiff) * dtSec;
          currentPosRef.current = targetPosRef.current + (xDiff + temp) * expTerm;
          velocityRef.current = (velocityRef.current - temp * omega) * expTerm;
        }
      }

      if (!singleBook) {
        // Shift the 13-slot virtual window smoothly in the background when pos moves >= 1 book
        if (Math.abs(currentPosRef.current - windowCenterRef.current) >= 1.0) {
          const nextWin = Math.round(currentPosRef.current);
          windowCenterRef.current = nextWin;
          setWindowCenter(nextWin);
        }

        // Hysteresis deadzone (0.57) prevents midpoint tick/re-render chatter when scrubbing slowly across 0.5
        const distFromActive = Math.abs(currentPosRef.current - activeWorldRef.current);
        const settledAtTarget =
          !dragRef.current.active &&
          Math.abs(currentPosRef.current - targetPosRef.current) < 0.08;
        const nearestWorld = Math.round(currentPosRef.current);

        if (
          nearestWorld !== activeWorldRef.current &&
          (distFromActive > 0.57 || settledAtTarget)
        ) {
          activeWorldRef.current = nearestWorld;
          audioManager.playSpineTick();
          setActiveWorld(nearestWorld);
          setIsQuickAddOpen(false);
        }
      }

      applyVisualTransforms();
      rafId = window.requestAnimationFrame(tick);
    };

    applyVisualTransforms();
    rafId = window.requestAnimationFrame(tick);
    return () => {
      syncVisualsRef.current = null;
      window.cancelAnimationFrame(rafId);
    };
  }, [books.length, bookMetrics, isMobile, coverW, coverH]);

  const beginScrubPointer = (
    e: PointerEvent<HTMLDivElement>,
    pxPerBook: number
  ) => {
    if (books.length <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    dragTargetPosRef.current = currentPosRef.current;
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startPos: currentPosRef.current,
      lastX: e.clientX,
      lastTime: performance.now(),
      pxPerBook,
      movedPx: 0
    };
    velocityRef.current = 0;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const moveScrubPointer = (e: PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    st.movedPx = Math.max(st.movedPx, Math.abs(dx));
    const now = performance.now();
    const dtSec = Math.max(0.004, (now - st.lastTime) / 1000);
    const instVel = -(e.clientX - st.lastX) / st.pxPerBook / dtSec;
    const clampedVel = Math.max(-10, Math.min(10, instVel));
    velocityRef.current = velocityRef.current * 0.55 + clampedVel * 0.45;
    dragTargetPosRef.current = st.startPos - dx / st.pxPerBook;
    st.lastX = e.clientX;
    st.lastTime = now;
  };

  const endScrubPointer = (e: PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    st.active = false;
    st.pointerId = -1;
    // Decay velocity if finger paused before lifting
    const idleMs = performance.now() - st.lastTime;
    const releaseVel = idleMs > 65 ? 0 : velocityRef.current;
    targetPosRef.current = Math.round(dragTargetPosRef.current + releaseVel * 0.16);
  };

  const handleHorizontalWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (books.length <= 1) return;
    const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(raw) < 1) return;
    const deltaBooks = Math.max(-1.5, Math.min(1.5, raw / 90));
    targetPosRef.current = Math.round((targetPosRef.current + deltaBooks) * 4) / 4;
    window.clearTimeout((handleHorizontalWheel as unknown as { _t?: number })._t);
    (handleHorizontalWheel as unknown as { _t?: number })._t = window.setTimeout(() => {
      targetPosRef.current = Math.round(targetPosRef.current);
    }, 110);
  };

  const activeBookIndex = modIndex(activeWorld, Math.max(1, books.length));
  const activeBook = books[activeBookIndex] || books[0];

  const last14Days = useMemo(() => {
    return Array.from({ length: 14 }, (_, idx) => {
      const daysAgo = 13 - idx;
      const key = daysAgoDateKey(daysAgo);
      return { key, label: formatFriendlyDateKey(key), daysAgo };
    });
  }, []);

  const overallLibraryTotals = useMemo(() => {
    const totalSec = readingSessions.reduce((acc, s) => acc + (s.durationSeconds || 0), 0);
    const longestStreak = computeLongestLibraryStreak(readingSessions);
    const finishedCount = books.filter((b) => b.readingStatus === 'finished').length;
    const weekDays = computeCurrentMondayWeek(readingSessions);
    const activeWeekDaysCount = weekDays.filter((d) => d.minutes > 0).length;
    return {
      totalSec,
      longestStreak,
      sessionsCount: readingSessions.length,
      finishedCount,
      weekDays,
      activeWeekDaysCount
    };
  }, [books, readingSessions]);

  if (!activeBook) return null;

  const activeStats: BookReadingStatsSummary =
    (activeBook.id !== undefined && statsByBookId.get(activeBook.id)) || {
      totalSeconds: 0,
      sessionCount: 0,
      longestSeconds: 0,
      avgSeconds: 0,
      daysMap: new Map<string, number>(),
      uniqueDaysCount: 0,
      lastPickedUpKey: null,
      sessions: []
    };

  const savedEntriesCount =
    activeBook.id !== undefined ? entriesByBook.get(activeBook.id)?.length || 0 : 0;
  const statusKey = activeBook.readingStatus || 'unread';
  const statusLabel =
    statusKey === 'reading'
      ? 'Reading'
      : statusKey === 'finished'
      ? 'Finished'
      : statusKey === 'favorite'
      ? 'Favorite'
      : 'To Read';

  const cardBg = hig.cardBg;
  const cardBorder = hig.cardBorder;
  const primaryText = hig.labelPrimary;
  const secondaryText = hig.labelSecondary;
  const ringTrackColor = isLight ? 'rgba(92, 76, 58, 0.15)' : 'rgba(255, 248, 240, 0.14)';

  const totalBookPages = Math.max(1, activeBook.pageCount || 300);
  const rawBookmarkedPage =
    activeBook.id !== undefined && localPageMap[activeBook.id] !== undefined
      ? localPageMap[activeBook.id]
      : activeBook.currentPage ?? (statusKey === 'finished' ? totalBookPages : 0);
  const curBookPage = Math.min(totalBookPages, Math.max(0, rawBookmarkedPage));
  const pagePct = Math.min(100, Math.round((curBookPage / totalBookPages) * 100));
  const totalMinRead = activeStats.totalSeconds / 60;

  let paceEtaText = `~${formatDurationHuman(totalBookPages * 66)} est.`;
  let paceEtaColor = secondaryText;
  let paceRateText = 'Slide to bookmark current page';
  if (curBookPage >= totalBookPages) {
    paceEtaText = 'Completed';
    paceEtaColor = hig.accentWarm;
    const rate = totalMinRead > 1 ? Math.round((totalBookPages / totalMinRead) * 60) : 0;
    paceRateText = rate > 0 ? `Pace: ~${rate} pg/hr` : 'Finished';
  } else if (curBookPage > 0 && totalMinRead >= 5) {
    const pagesPerMin = curBookPage / totalMinRead;
    const remPages = Math.max(0, totalBookPages - curBookPage);
    const remSeconds = (remPages / pagesPerMin) * 60;
    paceEtaText = `~${formatDurationHuman(remSeconds)} left`;
    paceEtaColor = hig.accentPrimaryText;
    paceRateText = `Pace: ~${Math.max(1, Math.round(pagesPerMin * 60))} pg/hr`;
  } else if (curBookPage > 0) {
    const remPages = Math.max(0, totalBookPages - curBookPage);
    paceEtaText = `~${formatDurationHuman(remPages * 66)} left`;
    paceEtaColor = hig.accentPrimaryText;
    paceRateText = `${remPages} pages remaining`;
  }

  const peakWindowLabel = computePeakReadingWindow(activeStats.sessions);
  const recentThreeSessions = activeStats.sessions.slice(0, 3);

  // Top-Right Spectrum-Exclusive Streak & Weekly Goal Progress Circle
  const streakCount = streakStats?.currentStreak ?? 0;
  const weeklyReadMin = streakStats?.weeklyReadMinutes ?? 0;
  const weeklyGoalMin = Math.max(1, notifPrefs?.weeklyGoalMinutes ?? 120);
  const weeklyRatio = Math.min(1, weeklyReadMin / weeklyGoalMin);
  const smallR = 15.6;
  const smallCirc = 2 * Math.PI * smallR;
  const smallDashOffset = smallCirc * (1 - weeklyRatio);
  const ringStrokeColor =
    weeklyRatio >= 1
      ? hig.accentPrimary
      : streakCount > 0 || weeklyReadMin > 0
      ? hig.accentWarm
      : secondaryText;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 10 : 14 }}>
      {/* UPPER BOOK SELECTOR UNIT: Spectrum Streak Circle + Smaller Infinite Spine-to-Cover Carousel + Caption + Wider Smooth Scroller */}
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: isMobile ? 5 : 8
        }}
      >
        {/* Rounded Streak & Weekly Goal Progress Circle (Exclusive to Spectrum Tab — Pure Numeral, Zero Emoji, Zero "d"!) */}
        {streakStats && notifPrefs && (
          <button
            type="button"
            onClick={() => {
              audioManager.playButtonHum();
              setIsRhythmSheetOpen(true);
            }}
            title="Reading Rhythm & Weekly Goal"
            aria-label="Open Reading Rhythm and Weekly Goal"
            className="hig-press"
            style={{
              position: 'absolute',
              right: 0,
              top: 0,
              zIndex: 30,
              width: 40,
              height: 40,
              padding: 0,
              borderRadius: '50%',
              background: cardBg,
              border: cardBorder,
              boxShadow: hig.cardShadow,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer'
            }}
          >
            <svg
              width="40"
              height="40"
              viewBox="0 0 40 40"
              style={{
                position: 'absolute',
                inset: 0,
                transform: 'rotate(-90deg)'
              }}
              aria-hidden="true"
            >
              <circle
                cx="20"
                cy="20"
                r={smallR}
                fill="none"
                stroke={ringTrackColor}
                strokeWidth="2.7"
              />
              <circle
                cx="20"
                cy="20"
                r={smallR}
                fill="none"
                stroke={ringStrokeColor}
                strokeWidth="2.7"
                strokeLinecap="round"
                strokeDasharray={smallCirc.toFixed(2)}
                strokeDashoffset={smallDashOffset.toFixed(2)}
              />
            </svg>
            <span
              style={{
                position: 'relative',
                zIndex: 2,
                fontSize: 13.5,
                fontWeight: 700,
                letterSpacing: '-0.02em',
                lineHeight: 1,
                color: primaryText,
                fontVariantNumeric: 'tabular-nums'
              }}
            >
              {streakCount}
            </span>
          </button>
        )}

        {/* Enlarged Infinite Spine-to-Cover Carousel Viewport (Zero-Jitter GPU Track) */}
        <div
          onPointerDown={(e) => beginScrubPointer(e, isMobile ? 54 : 64)}
          onPointerMove={moveScrubPointer}
          onPointerUp={endScrubPointer}
          onPointerCancel={endScrubPointer}
          onWheel={handleHorizontalWheel}
          style={{
            position: 'relative',
            width: '100%',
            height: isMobile ? 132 : 162,
            overflow: 'hidden',
            touchAction: 'pan-y',
            cursor: books.length > 1 ? 'grab' : 'default',
            userSelect: 'none',
            WebkitMaskImage:
              'linear-gradient(90deg, transparent 0%, #000 8%, #000 92%, transparent 100%)',
            maskImage:
              'linear-gradient(90deg, transparent 0%, #000 8%, #000 92%, transparent 100%)'
          }}
        >
          <div
            data-spectrum-gpu="1"
            style={{
              position: 'absolute',
              inset: 0,
              contain: 'layout style'
            }}
          >
            {virtualWorldIndices.map((worldIdx) => {
              const bIdx = modIndex(worldIdx, Math.max(1, books.length));
              const slotBook = books[bIdx];
              if (!slotBook) return null;
              const bm = bookMetrics[bIdx] || { sw: 22, sh: 96 };
              const bg = slotBook.extractedColor || slotBook.color || '#3d3028';
              const foil = getFoilColors(bg, slotBook.foilStyle || 'auto');

              return (
                <div
                  key={`vbook-${worldIdx}`}
                  ref={(el) => {
                    if (el) {
                      const prev = virtualNodesRef.current.get(worldIdx);
                      if (!prev || prev.root !== el) {
                        virtualNodesRef.current.set(worldIdx, {
                          root: el,
                          spine: el.querySelector<HTMLDivElement>('[data-vbook-spine="1"]'),
                          cover: el.querySelector<HTMLDivElement>('[data-vbook-cover="1"]'),
                          lastW: bm.sw,
                          lastH: bm.sh,
                          lastZ: -1
                        });
                      }
                    } else {
                      virtualNodesRef.current.delete(worldIdx);
                    }
                  }}
                  onClick={() => {
                    if (dragRef.current.movedPx > 6) return;
                    if (books.length <= 1) return;
                    if (Math.abs(worldIdx - currentPosRef.current) < 0.15) return;
                    targetPosRef.current = worldIdx;
                  }}
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    width: bm.sw,
                    height: bm.sh,
                    opacity: 0,
                    overflow: 'hidden',
                    transformOrigin: '50% 50%',
                    backfaceVisibility: 'hidden',
                    WebkitBackfaceVisibility: 'hidden',
                    border: `1px solid ${foil.border}`,
                    boxShadow: '0 6px 14px rgba(0, 0, 0, 0.28)',
                    cursor: books.length > 1 ? 'pointer' : 'default',
                    willChange: 'transform, opacity'
                  }}
                >
                  {/* Flanking Vertical Spine Layer (Fixed natural spine box -> zero vertical text reflow!) */}
                  <div
                    data-vbook-spine="1"
                    style={{
                      position: 'absolute',
                      top: '50%',
                      left: '50%',
                      width: bm.sw,
                      height: bm.sh,
                      transform: 'translate3d(-50%, -50%, 0)',
                      background: slotBook.spineUrl
                        ? `url(${slotBook.spineUrl}) center / 100% 100% no-repeat`
                        : `linear-gradient(90deg, rgba(0,0,0,0.36) 0%, rgba(255,255,255,0.12) 22%, transparent 52%, rgba(0,0,0,0.40) 100%), ${bg}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      pointerEvents: 'none'
                    }}
                  >
                    {!slotBook.spineUrl && (
                      <span
                        style={{
                          writingMode: 'vertical-rl',
                          textOrientation: 'mixed',
                          color: foil.text,
                          fontWeight: 600,
                          fontSize: isMobile ? 10 : 11,
                          letterSpacing: '0.04em',
                          maxHeight: Math.max(36, bm.sh - 16),
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          pointerEvents: 'none'
                        }}
                      >
                        {slotBook.title.split(':')[0].toUpperCase()}
                      </span>
                    )}
                  </div>

                  {/* Center Unfolded Front Cover Layer (Fixed coverW x coverH scaled purely on GPU!) */}
                  <div
                    data-vbook-cover="1"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: coverW,
                      height: coverH,
                      opacity: 0,
                      transformOrigin: '0 0',
                      pointerEvents: 'none',
                      willChange: 'transform, opacity'
                    }}
                  >
                    <BookCoverImg
                      coverDataUrl={slotBook.coverDataUrl}
                      coverUrl={slotBook.coverUrl}
                      isbn={slotBook.isbn}
                      title={slotBook.title}
                      author={slotBook.author}
                      accentColor={bg}
                      isLight={isLight}
                      width="100%"
                      height="100%"
                      borderRadius={0}
                      showTitleFallback
                    />
                    <div
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        inset: '0 auto 0 0',
                        width: 5,
                        background:
                          'linear-gradient(90deg, rgba(0,0,0,0.38) 0%, rgba(255,255,255,0.18) 55%, transparent 100%)'
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Title, Author & Status Centered Right Below the Cover */}
        <div
          style={{
            width: '100%',
            padding: '0 10px',
            textAlign: 'center',
            boxSizing: 'border-box'
          }}
        >
          <div
            style={{
              fontSize: isMobile ? 15 : 16.5,
              fontWeight: 700,
              letterSpacing: '-0.015em',
              color: primaryText,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              lineHeight: 1.24
            }}
          >
            {activeBook.title}
          </div>
          <div
            style={{
              fontSize: 12,
              color: secondaryText,
              marginTop: 2,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              whiteSpace: 'nowrap',
              overflow: 'hidden'
            }}
          >
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: isMobile ? 215 : 320,
                fontWeight: 500
              }}
            >
              {activeBook.author}
            </span>
            <span style={{ opacity: 0.4 }}>·</span>
            <span
              style={{
                fontWeight: 600,
                flexShrink: 0,
                color:
                  statusKey === 'finished'
                    ? hig.accentWarm
                    : statusKey === 'reading'
                    ? hig.accentPrimaryText
                    : secondaryText
              }}
            >
              {statusLabel}
            </span>
          </div>
        </div>
      </div>

      {/* LOWER INFORMATION CARD: Higher Up, Concise Single-Row Stats + Page Bookmark + Depth + 14-Day Circles */}
      <div
        style={{
          background: cardBg,
          border: cardBorder,
          borderRadius: 22,
          padding: isMobile ? '11px 12px' : '16px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: isMobile ? 8 : 11,
          boxShadow: hig.cardShadow,
          boxSizing: 'border-box'
        }}
      >
        {/* 1. Concise Single-Row 4-Stat Strip (Total · Days · Avg · Last Read) */}
        <div
          style={{
            borderRadius: 15,
            padding: isMobile ? '7px 4px' : '10px 8px',
            background: hig.groupedSectionBg,
            border: cardBorder,
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            textAlign: 'center'
          }}
        >
          {[
            { val: formatDurationHuman(activeStats.totalSeconds), lbl: 'Total' },
            { val: String(activeStats.uniqueDaysCount), lbl: 'Days' },
            {
              val:
                activeStats.sessionCount > 0
                  ? formatDurationHuman(activeStats.avgSeconds)
                  : '—',
              lbl: 'Avg'
            },
            {
              val: activeStats.lastPickedUpKey
                ? formatFriendlyDateKey(activeStats.lastPickedUpKey)
                : 'Not yet',
              lbl: 'Last Read'
            }
          ].map((col, idx) => (
            <div
              key={col.lbl}
              style={{
                padding: '0 4px',
                minWidth: 0,
                borderLeft: idx > 0 ? cardBorder : 'none'
              }}
            >
              <div
                style={{
                  fontSize: isMobile ? 13 : 14.5,
                  fontWeight: 700,
                  color: primaryText,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {col.val}
              </div>
              <div style={{ fontSize: 10.5, color: secondaryText, marginTop: 2 }}>{col.lbl}</div>
            </div>
          ))}
        </div>

        {/* 2. Interactive Page Bookmark + Live Reading Pace & Est. Time Left */}
        <div
          style={{
            borderRadius: 15,
            padding: isMobile ? '8px 11px' : '11px 14px',
            background: hig.groupedSectionBg,
            border: cardBorder,
            display: 'flex',
            flexDirection: 'column',
            gap: 5
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 12
            }}
          >
            <span style={{ color: primaryText, fontWeight: 600 }}>
              Page{' '}
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{curBookPage}</strong>{' '}
              <span style={{ color: secondaryText, fontWeight: 400 }}>/ {totalBookPages}p</span>
            </span>
            <span
              style={{
                color: paceEtaColor,
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums'
              }}
            >
              {paceEtaText}
            </span>
          </div>

          <div style={{ position: 'relative', height: 14, display: 'flex', alignItems: 'center' }}>
            <div
              style={{
                width: '100%',
                height: 5,
                borderRadius: 999,
                background: ringTrackColor,
                overflow: 'hidden'
              }}
            >
              <div
                style={{
                  width: `${pagePct}%`,
                  height: '100%',
                  borderRadius: 999,
                  background:
                    curBookPage >= totalBookPages ? hig.accentWarm : hig.accentPrimary,
                  transition: 'width 0.12s ease'
                }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={totalBookPages}
              value={curBookPage}
              aria-label="Bookmark current page"
              onChange={(e) => {
                if (activeBook.id === undefined) return;
                const nextP = Number(e.target.value) || 0;
                setLocalPageMap((prev) => ({ ...prev, [activeBook.id!]: nextP }));
                onUpdateBookCurrentPage?.(activeBook.id, nextP);
              }}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                margin: 0,
                opacity: 0,
                cursor: 'pointer'
              }}
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 10.5
            }}
          >
            <span style={{ color: secondaryText, fontVariantNumeric: 'tabular-nums' }}>
              {paceRateText}
            </span>
            <span
              style={{
                color: primaryText,
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums'
              }}
            >
              {pagePct}% read
            </span>
          </div>
        </div>

        {/* 3. Automatic Session Depth & Peak Reading Window Row */}
        <div
          style={{
            borderRadius: 15,
            padding: isMobile ? '6.5px 4px' : '9px 8px',
            background: hig.groupedSectionBg,
            border: cardBorder,
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            textAlign: 'center'
          }}
        >
          {[
            {
              val:
                activeStats.longestSeconds > 0
                  ? formatDurationHuman(activeStats.longestSeconds)
                  : '—',
              lbl: 'Longest'
            },
            { val: String(activeStats.sessionCount), lbl: 'Sessions' },
            { val: peakWindowLabel, lbl: 'Peak Time' },
            { val: `${savedEntriesCount} pg`, lbl: 'Saved' }
          ].map((col, idx) => (
            <div
              key={col.lbl}
              onClick={
                col.lbl === 'Saved' && savedEntriesCount > 0 && activeBook.id !== undefined
                  ? () => onOpenBookReader(activeBook.id!, 0)
                  : undefined
              }
              style={{
                padding: '0 4px',
                minWidth: 0,
                borderLeft: idx > 0 ? cardBorder : 'none',
                cursor:
                  col.lbl === 'Saved' && savedEntriesCount > 0 ? 'pointer' : 'default'
              }}
            >
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color:
                    col.lbl === 'Saved' && savedEntriesCount > 0
                      ? hig.accentPrimaryText
                      : primaryText,
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {col.val}
              </div>
              <div style={{ fontSize: 10, color: secondaryText, marginTop: 1.5 }}>{col.lbl}</div>
            </div>
          ))}
        </div>

        {/* 4. Last 14 Days Circular Dots + Non-Overflowing Recent Sessions Grid (No "% of library time"!) */}
        <div
          style={{
            borderRadius: 15,
            padding: isMobile ? '8px 11px' : '11px 14px',
            background: hig.groupedSectionBg,
            border: cardBorder,
            display: 'flex',
            flexDirection: 'column',
            gap: 6
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 11.5
            }}
          >
            <span style={{ fontWeight: 600, color: primaryText }}>Last 14 Days</span>
          </div>

          {/* 14 Circular Day Indicators */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            {last14Days.map((day) => {
              const sec = activeStats.daysMap.get(day.key) || 0;
              const lvl = sec <= 0 ? 0 : sec < 20 * 60 ? 1 : sec < 45 * 60 ? 2 : 3;
              const fill =
                lvl === 0
                  ? hig.subtleFill
                  : lvl === 1
                  ? isLight
                    ? 'rgba(45, 110, 68, 0.35)'
                    : 'rgba(136, 196, 152, 0.35)'
                  : lvl === 2
                  ? isLight
                    ? 'rgba(45, 110, 68, 0.66)'
                    : 'rgba(136, 196, 152, 0.66)'
                  : isLight
                  ? 'rgba(45, 110, 68, 0.96)'
                  : 'rgba(136, 196, 152, 0.96)';

              return (
                <span
                  key={day.key}
                  title={`${day.label}: ${sec > 0 ? formatDurationHuman(sec) : 'No session'}`}
                  style={{
                    width: isMobile ? 15 : 17,
                    height: isMobile ? 15 : 17,
                    borderRadius: '50%',
                    background: fill,
                    border:
                      day.daysAgo === 0
                        ? `1.5px solid ${hig.accentWarm}`
                        : lvl > 0
                        ? '1px solid transparent'
                        : cardBorder,
                    boxSizing: 'border-box',
                    flexShrink: 0
                  }}
                />
              );
            })}
          </div>

          {/* Additional Recent Sessions Info — Fitted Cleanly Inside Screen Width (Zero Clipping!) */}
          {recentThreeSessions.length > 0 ? (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${recentThreeSessions.length}, minmax(0, 1fr))`,
                gap: 5,
                paddingTop: 2
              }}
            >
              {recentThreeSessions.map((sess) => (
                <div
                  key={sess.id}
                  style={{
                    padding: '3.5px 6px',
                    borderRadius: 999,
                    background: hig.subtleFill,
                    border: cardBorder,
                    fontSize: 10.5,
                    fontWeight: 600,
                    fontVariantNumeric: 'tabular-nums',
                    color: primaryText,
                    textAlign: 'center',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}
                >
                  {formatCompactSessionDate(sess.dateKey)} ·{' '}
                  <span style={{ color: hig.accentPrimaryText, fontWeight: 700 }}>
                    {formatDurationHuman(sess.durationSeconds)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 11, color: secondaryText, paddingTop: 1 }}>
              No sessions logged yet
            </div>
          )}
        </div>

        {/* 5. Compact Bottom Action Bar (Swaps inline to +15m / +30m / +45m / +60m without growing height) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 7
          }}
        >
          {isQuickAddOpen && activeBook.id !== undefined ? (
            <>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: secondaryText,
                  whiteSpace: 'nowrap'
                }}
              >
                Add:
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flex: 1, justifyContent: 'flex-end' }}>
                {[15, 30, 45, 60].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => {
                      onAddManualReadingTime(activeBook.id!, mins, daysAgoDateKey(0));
                      setIsQuickAddOpen(false);
                    }}
                    className="hig-press"
                    style={{
                      height: 36,
                      padding: '0 10px',
                      borderRadius: 10,
                      border: hig.accentPrimaryBorder,
                      background: hig.accentPrimarySoft,
                      color: hig.accentPrimaryText,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    +{mins}m
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Cancel quick add"
                  onClick={() => setIsQuickAddOpen(false)}
                  className="hig-press"
                  style={{
                    width: 36,
                    height: 36,
                    padding: 0,
                    borderRadius: 10,
                    border: cardBorder,
                    background: hig.subtleFill,
                    color: secondaryText,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  <IconXMark size={13} />
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => activeBook.id !== undefined && onStartBookTimer(activeBook.id)}
                className="hig-press"
                style={{
                  flex: 1,
                  height: isMobile ? 38 : 42,
                  padding: '0 14px',
                  borderRadius: 12,
                  border: isFestive
                    ? '1px solid rgba(223, 180, 106, 0.52)'
                    : isLight
                    ? '1px solid #1c1815'
                    : hig.accentPrimaryBorder,
                  background: isFestive
                    ? isLight
                      ? '#1f3d28'
                      : 'rgba(38, 76, 48, 0.62)'
                    : isLight
                    ? '#1c1815'
                    : hig.accentPrimarySoft,
                  color: isLight ? '#faf6ef' : hig.accentPrimaryText,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  whiteSpace: 'nowrap'
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.15"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <line x1="10" y1="2" x2="14" y2="2" />
                  <line x1="12" y1="2" x2="12" y2="5" />
                  <circle cx="12" cy="13.5" r="8" />
                  <polyline points="12 9.5 12 13.5 14.8 15.2" />
                </svg>
                <span>Start Timer</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  audioManager.playButtonHum();
                  setIsQuickAddOpen(true);
                }}
                className="hig-press"
                style={{
                  height: isMobile ? 38 : 42,
                  padding: '0 13px',
                  borderRadius: 12,
                  border: cardBorder,
                  background: hig.subtleFill,
                  color: primaryText,
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                + Add Time
              </button>

              {savedEntriesCount > 0 && (
                <button
                  type="button"
                  onClick={() => activeBook.id !== undefined && onOpenBookReader(activeBook.id, 0)}
                  title="Open Saved Pages"
                  aria-label="Open Saved Pages"
                  className="hig-press"
                  style={{
                    width: isMobile ? 38 : 42,
                    height: isMobile ? 38 : 42,
                    padding: 0,
                    flexShrink: 0,
                    borderRadius: 12,
                    border: hig.accentPrimaryBorder,
                    background: hig.accentPrimarySoft,
                    color: hig.accentPrimaryText,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  <IconBookOpen size={15} />
                </button>
              )}

              <button
                type="button"
                onClick={() => activeBook.id !== undefined && onInspectOnShelf(activeBook.id)}
                title="Locate on 3D Shelf"
                aria-label="Locate on 3D Shelf"
                className="hig-press"
                style={{
                  width: isMobile ? 38 : 42,
                  height: isMobile ? 38 : 42,
                  padding: 0,
                  flexShrink: 0,
                  borderRadius: 12,
                  border: cardBorder,
                  background: hig.subtleFill,
                  color: primaryText,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <IconShelf3D size={15} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* BOTTOM LIQUID GLASS BOOK SCROLLER TAB — Anchored below the relevant info card right between the Light/Dark Mode & Settings buttons! */}
      {bottomDockHost &&
        createPortal(
          <div
            data-spectrum-scroller-dock="1"
            onPointerDown={(e) => beginScrubPointer(e, 32)}
            onPointerMove={moveScrubPointer}
            onPointerUp={endScrubPointer}
            onPointerCancel={endScrubPointer}
            onWheel={handleHorizontalWheel}
            className="lg-fresnel"
            style={{
              position: 'absolute',
              left: '50%',
              bottom: bottomControlInset,
              transform: 'translateX(-50%)',
              width: isMobile ? 'min(242px, calc(100% - 160px))' : 316,
              height: 52,
              borderRadius: 999,
              padding: '0 7px',
              background: 'var(--lg-gloss-pill)',
              backdropFilter: 'var(--lg-backdrop-strong)',
              WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
              border: 'var(--lg-border)',
              boxShadow: isLight
                ? '0 8px 24px rgba(44, 32, 20, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.84)'
                : '0 10px 28px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 252, 246, 0.24)',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              overflow: 'hidden',
              touchAction: 'none',
              cursor: books.length > 1 ? 'ew-resize' : 'default',
              userSelect: 'none',
              boxSizing: 'border-box',
              zIndex: 40
            }}
          >
            <button
              type="button"
              disabled={books.length <= 1}
              aria-label="Previous book"
              onClick={(e) => {
                e.stopPropagation();
                if (books.length <= 1) return;
                targetPosRef.current = Math.round(targetPosRef.current) - 1;
              }}
              className="hig-press"
              style={{
                width: 36,
                height: 36,
                padding: 0,
                borderRadius: '50%',
                border: 'none',
                background: 'transparent',
                color: primaryText,
                opacity: books.length > 1 ? 0.92 : 0.35,
                cursor: books.length > 1 ? 'pointer' : 'default',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                zIndex: 20
              }}
            >
              <IconChevronLeft size={17} />
            </button>

            <div
              style={{
                position: 'relative',
                flex: 1,
                height: '100%',
                overflow: 'hidden',
                display: 'flex',
                alignItems: 'center',
                WebkitMaskImage:
                  'linear-gradient(90deg, transparent 0%, #000 18%, #000 82%, transparent 100%)',
                maskImage:
                  'linear-gradient(90deg, transparent 0%, #000 18%, #000 82%, transparent 100%)'
              }}
            >
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%, -50%)',
                  width: 2.5,
                  height: 20,
                  borderRadius: 999,
                  background: hig.accentPrimary,
                  zIndex: 15,
                  pointerEvents: 'none'
                }}
              />
              <div
                ref={ticksTrackRef}
                data-spectrum-gpu="1"
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: '50%',
                  pointerEvents: 'none',
                  willChange: 'transform'
                }}
              >
                {SCRUBBER_TICK_INDICES.map((ti) => {
                  const major = modIndex(ti, 3) === 0;
                  return (
                    <span
                      key={ti}
                      style={{
                        position: 'absolute',
                        left: ti * 8,
                        top: '50%',
                        transform: 'translate(-50%, -50%)',
                        width: major ? 1.7 : 1.25,
                        height: major ? 15 : 8.5,
                        borderRadius: 999,
                        background: major
                          ? isLight
                            ? 'rgba(54, 42, 30, 0.42)'
                            : 'rgba(255, 248, 240, 0.42)'
                          : ringTrackColor
                      }}
                    />
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={books.length <= 1}
              aria-label="Next book"
              onClick={(e) => {
                e.stopPropagation();
                if (books.length <= 1) return;
                targetPosRef.current = Math.round(targetPosRef.current) + 1;
              }}
              className="hig-press"
              style={{
                width: 36,
                height: 36,
                padding: 0,
                borderRadius: '50%',
                border: 'none',
                background: 'transparent',
                color: primaryText,
                opacity: books.length > 1 ? 0.92 : 0.35,
                cursor: books.length > 1 ? 'pointer' : 'default',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                zIndex: 20
              }}
            >
              <IconChevronRight size={17} />
            </button>
          </div>,
          bottomDockHost
        )}

      {/* FULL-SCREEN EXPANDED READING RHYTHM & WEEKLY GOAL SHEET (Covers whole screen like User Settings!) */}
      {isRhythmSheetOpen &&
        streakStats &&
        notifPrefs &&
        typeof document !== 'undefined' &&
        createPortal(
          <HigSwipeSheet
            isMobile={isMobile}
            zIndex={1050}
            maxWidth={412}
            maxHeightDesktop="88vh"
            uiPillBorder={hig.glassBorder}
            scrimBg={hig.scrimBg}
            ariaLabel="Reading Rhythm and Weekly Goal"
            onClose={() => setIsRhythmSheetOpen(false)}
          >
            {/* Pinned Sheet Header */}
            <div
              style={{
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '15px 18px 11px',
                borderBottom: `1px solid ${hig.separator}`
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    audioManager.playButtonHum();
                    setIsRhythmSheetOpen(false);
                  }}
                  className="hig-press"
                  style={{
                    background: hig.subtleFill,
                    border: cardBorder,
                    color: primaryText,
                    borderRadius: 999,
                    height: 28,
                    padding: '0 11px',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4
                  }}
                >
                  ‹ Spectrum
                </button>
                <span
                  style={{
                    fontSize: 15.5,
                    fontWeight: 700,
                    letterSpacing: '-0.012em',
                    color: primaryText
                  }}
                >
                  Reading Rhythm
                </span>
              </div>

              <HigCloseButton
                isLight={isLight}
                onClick={() => {
                  audioManager.playButtonHum();
                  setIsRhythmSheetOpen(false);
                }}
              />
            </div>

            {/* Scrollable Full-Sheet Body */}
            <div
              className="seamless-glass-scroll"
              style={{
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                overflowX: 'hidden',
                WebkitOverflowScrolling: 'touch',
                padding: '14px 18px 20px',
                display: 'flex',
                flexDirection: 'column',
                gap: 13
              }}
            >
              {/* Hero Circular Weekly Goal Ring + Clean Streak Pill (No Fire Emoji, No "d"!) */}
              {(() => {
                const bigR = 45;
                const bigCirc = 2 * Math.PI * bigR;
                const bigPct = Math.min(100, Math.round(weeklyRatio * 100));
                const bigOffset = bigCirc * (1 - weeklyRatio);

                return (
                  <div
                    style={{
                      borderRadius: 18,
                      padding: 16,
                      background: hig.groupedSectionBg,
                      border: cardBorder,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 16
                    }}
                  >
                    <div
                      style={{
                        position: 'relative',
                        width: 110,
                        height: 110,
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <svg
                        width="110"
                        height="110"
                        viewBox="0 0 110 110"
                        style={{ transform: 'rotate(-90deg)' }}
                        aria-hidden="true"
                      >
                        <circle
                          cx="55"
                          cy="55"
                          r={bigR}
                          fill="none"
                          stroke={ringTrackColor}
                          strokeWidth="7.5"
                        />
                        <circle
                          cx="55"
                          cy="55"
                          r={bigR}
                          fill="none"
                          stroke={ringStrokeColor}
                          strokeWidth="7.5"
                          strokeLinecap="round"
                          strokeDasharray={bigCirc.toFixed(2)}
                          strokeDashoffset={bigOffset.toFixed(2)}
                        />
                      </svg>
                      <div
                        style={{
                          position: 'absolute',
                          inset: 0,
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          textAlign: 'center'
                        }}
                      >
                        <span
                          style={{
                            fontSize: 17,
                            fontWeight: 700,
                            color: primaryText,
                            fontVariantNumeric: 'tabular-nums'
                          }}
                        >
                          {bigPct}%
                        </span>
                        <span
                          style={{
                            fontSize: 11,
                            color: secondaryText,
                            fontVariantNumeric: 'tabular-nums',
                            marginTop: 1
                          }}
                        >
                          {weeklyReadMin}/{weeklyGoalMin}m
                        </span>
                      </div>
                    </div>

                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div
                        style={{
                           alignSelf: 'flex-start',
                          padding: '3px 10px',
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                          background: streakCount > 0 ? hig.accentWarmSoft : hig.subtleFill,
                          border: streakCount > 0 ? hig.accentWarmBorder : cardBorder,
                          color:
                            streakCount > 0
                              ? isLight
                                ? '#7d5010'
                                : '#f2cf94'
                              : secondaryText
                        }}
                      >
                        Streak · {streakCount}
                      </div>
                      <div style={{ fontSize: 14.5, fontWeight: 700, color: primaryText }}>
                        Weekly Goal
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                        {[60, 120, 180, 300].map((goalMin) => {
                          const active = notifPrefs.weeklyGoalMinutes === goalMin;
                          return (
                            <button
                              key={goalMin}
                              type="button"
                              onClick={() => {
                                audioManager.playButtonHum();
                                onUpdateNotifPrefs?.({ weeklyGoalMinutes: goalMin });
                              }}
                              className="hig-press"
                              style={{
                                height: 30,
                                padding: '0 10px',
                                borderRadius: 9,
                                border: active ? hig.accentPrimaryBorder : cardBorder,
                                background: active ? hig.accentPrimarySoft : 'transparent',
                                color: active ? hig.accentPrimaryText : secondaryText,
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer'
                              }}
                            >
                              {goalMin / 60}h
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* This Week's 7 Circular Day Rings */}
              <div
                style={{
                  borderRadius: 18,
                  padding: '13px 15px',
                  background: hig.groupedSectionBg,
                  border: cardBorder,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 12.5
                  }}
                >
                  <span style={{ fontWeight: 700, color: primaryText }}>This Week</span>
                  <span style={{ color: secondaryText, fontVariantNumeric: 'tabular-nums' }}>
                    {overallLibraryTotals.activeWeekDaysCount} of 7 active
                  </span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between'
                  }}
                >
                  {overallLibraryTotals.weekDays.map((wd) => {
                    const done = wd.minutes > 0;
                    return (
                      <div
                        key={wd.key}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 5
                        }}
                      >
                        <div
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: '50%',
                            background: done ? hig.accentPrimarySoft : 'transparent',
                            border: done
                              ? `1.5px solid ${hig.accentPrimary}`
                              : wd.isToday
                              ? `1.5px solid ${hig.accentWarm}`
                              : cardBorder,
                            color: done ? hig.accentPrimaryText : secondaryText,
                            fontSize: 10.5,
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          {done ? `${wd.minutes}m` : '–'}
                        </div>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: wd.isToday ? hig.accentWarm : secondaryText
                          }}
                        >
                          {wd.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Overall Library Stats 2x2 Grid */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                  gap: 10
                }}
              >
                {[
                  {
                    lbl: 'Total Library Time',
                    val: formatDurationHuman(overallLibraryTotals.totalSec)
                  },
                  {
                    lbl: 'Longest Streak',
                    val: String(overallLibraryTotals.longestStreak)
                  },
                  {
                    lbl: 'Sessions Logged',
                    val: String(overallLibraryTotals.sessionsCount)
                  },
                  {
                    lbl: 'Books Finished',
                    val: `${overallLibraryTotals.finishedCount} / ${books.length}`
                  }
                ].map((tile) => (
                  <div
                    key={tile.lbl}
                    style={{
                      borderRadius: 16,
                      padding: '12px 14px',
                      background: hig.groupedSectionBg,
                      border: cardBorder
                    }}
                  >
                    <div style={{ fontSize: 11.5, color: secondaryText, fontWeight: 500 }}>
                      {tile.lbl}
                    </div>
                    <div
                      style={{
                        fontSize: 18,
                        fontWeight: 700,
                        color: primaryText,
                        fontVariantNumeric: 'tabular-nums',
                        marginTop: 4
                      }}
                    >
                      {tile.val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Daily Reading Reminder Controls */}
              <div
                style={{
                  borderRadius: 18,
                  padding: '13px 15px',
                  background: hig.groupedSectionBg,
                  border: cardBorder,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: primaryText }}>
                      Daily Reading Reminder
                    </div>
                    <div style={{ fontSize: 11.5, color: secondaryText, marginTop: 1 }}>
                      Notification check-in
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0 }}>
                    <input
                      type="time"
                      aria-label="Daily reminder time"
                      value={notifPrefs.reminderTime}
                      onChange={(e) => {
                        if (e.target.value) {
                          onUpdateNotifPrefs?.({ reminderTime: e.target.value });
                        }
                      }}
                      style={{
                        height: 36,
                        padding: '0 8px',
                        borderRadius: 10,
                        border: cardBorder,
                        background: hig.subtleFill,
                        color: primaryText,
                        fontSize: 12.5,
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                        colorScheme: isLight ? 'light' : 'dark',
                        outline: 'none'
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => onToggleStreakPush?.()}
                      disabled={isPushBusy}
                      className="hig-press"
                      style={{
                        height: 36,
                        padding: '0 13px',
                        borderRadius: 999,
                        border: notifPrefs.streakReminderEnabled
                          ? hig.accentPrimaryBorder
                          : cardBorder,
                        background: notifPrefs.streakReminderEnabled
                          ? hig.accentPrimarySoft
                          : hig.subtleFill,
                        color: notifPrefs.streakReminderEnabled
                          ? hig.accentPrimaryText
                          : secondaryText,
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: isPushBusy ? 'default' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5
                      }}
                    >
                      <IconBell size={13} />
                      <span>
                        {isPushBusy
                          ? '…'
                          : notifPrefs.streakReminderEnabled
                          ? 'On'
                          : 'Off'}
                      </span>
                    </button>
                  </div>
                </div>

                {pushStatusMsg && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: pushStatusMsg.startsWith('✓')
                        ? hig.accentPrimaryText
                        : secondaryText,
                      fontWeight: 500
                    }}
                  >
                    {pushStatusMsg}
                  </div>
                )}
              </div>
            </div>
          </HigSwipeSheet>,
          document.body
        )}
    </div>
  );
}

function toLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function daysAgoDateKey(daysAgo: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return toLocalDateKey(d.getTime());
}

function formatFriendlyDateKey(dateKey: string): string {
  const todayKey = daysAgoDateKey(0);
  const yesterdayKey = daysAgoDateKey(1);
  if (dateKey === todayKey) return 'Today';
  if (dateKey === yesterdayKey) return 'Yesterday';
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatDurationHuman(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec === 0) return '0m';
  if (sec < 60) return `${sec}s`;
  const totalMin = Math.floor(sec / 60);
  const remSec = sec % 60;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs > 0) {
    return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  }
  return remSec > 0 && totalMin < 10 ? `${totalMin}m ${remSec}s` : `${totalMin}m`;
}

export function ReadingRoomView({
  books,
  entries,
  readingSessions,
  shelfName,
  unseenSavedCount,
  onMarkSavedPagesSeen,
  onExpandedPageChange,
  isLight,
  isMobile,
  isFestive = false,
  initialFocus = null,
  onConsumeInitialFocus,
  streakStats,
  notifPrefs,
  pushStatusMsg,
  isPushBusy = false,
  onToggleStreakPush,
  onUpdateNotifPrefs,
  onInspectOnShelf,
  onOpenBookReader,
  onStartBookTimer,
  onAddManualReadingTime,
  onUpdateBookCurrentPage,
  onAddBookClick,
  onScrollCompactChange,
  bottomControlInset = '34px'
}: {
  books: SavedBook[];
  entries: BookPageEntry[];
  readingSessions: BookReadingSession[];
  shelfName?: string;
  unseenSavedCount: number;
  onMarkSavedPagesSeen: () => void;
  onExpandedPageChange?: (expanded: boolean) => void;
  isLight: boolean;
  isMobile: boolean;
  isFestive?: boolean;
  initialFocus?: ReadingRoomFocusTarget | null;
  onConsumeInitialFocus?: () => void;
  streakStats?: ReadingStreakStats;
  notifPrefs?: NotificationPrefs;
  pushStatusMsg?: string;
  isPushBusy?: boolean;
  onToggleStreakPush?: () => void;
  onUpdateNotifPrefs?: (patch: Partial<NotificationPrefs>) => void;
  onInspectOnShelf: (bookId: number) => void;
  onOpenBookReader: (bookId: number, entryIndex?: number) => void;
  onStartBookTimer: (bookId: number) => void;
  onAddManualReadingTime: (bookId: number, durationMinutes: number, dateKey: string) => void;
  onUpdateBookCurrentPage?: (bookId: number, currentPage: number) => void;
  onAddBookClick: () => void;
  onScrollCompactChange?: (compact: boolean) => void;
  bottomControlInset?: string;
}) {
  const [bottomDockHost, setBottomDockHost] = useState<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const isCompactRef = useRef(false);
  const handleContentScroll = (e: UIEvent<HTMLDivElement>) => {
    const st = e.currentTarget.scrollTop;
    const delta = st - lastScrollTopRef.current;
    if (st < 18) {
      if (isCompactRef.current) {
        isCompactRef.current = false;
        onScrollCompactChange?.(false);
      }
      lastScrollTopRef.current = st;
    } else if (Math.abs(delta) > 10) {
      const nextCompact = delta > 0 && st > 36;
      if (nextCompact !== isCompactRef.current) {
        isCompactRef.current = nextCompact;
        onScrollCompactChange?.(nextCompact);
      }
      lastScrollTopRef.current = st;
    }
  };

  // Segmented control selection droplet (glides between segments)
  const segBarRef = useRef<HTMLDivElement>(null);
  const [segDroplet, setSegDroplet] = useState<{ x: number; w: number } | null>(null);
  const [subView, setSubView] = useState<SubViewMode>(() => initialFocus?.subView ?? 'covers');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [selectedSpectrumId, setSelectedSpectrumId] = useState<number | null>(
    () => initialFocus?.bookId ?? null
  );
  const [spectrumFocusNonce, setSpectrumFocusNonce] = useState<number>(0);
  const [failedCoverIds, setFailedCoverIds] = useState<Record<number, boolean>>({});
  const [expandedEntry, setExpandedEntry] = useState<{
    entry: BookPageEntry;
    book: SavedBook;
    pageIdx: number;
  } | null>(null);

  const hig = useMemo(() => getHigThemeTokens(isLight, isFestive), [isLight, isFestive]);

  useLayoutEffect(() => {
    const bar = segBarRef.current;
    if (!bar) return;
    const measure = () => {
      const btn = bar.querySelector<HTMLElement>(`[data-seg="${subView}"]`);
      if (!btn) return;
      const next = { x: btn.offsetLeft, w: btn.offsetWidth };
      setSegDroplet((prev) => (prev && prev.x === next.x && prev.w === next.w ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [subView, isMobile, unseenSavedCount]);

  const [prevFocusNonce, setPrevFocusNonce] = useState<number | undefined>(
    () => initialFocus?.nonce
  );
  if (initialFocus && initialFocus.nonce !== prevFocusNonce) {
    setPrevFocusNonce(initialFocus.nonce);
    if (initialFocus.subView) {
      setSubView(initialFocus.subView);
    }
    if (initialFocus.bookId !== undefined) {
      setSelectedSpectrumId(initialFocus.bookId);
      setSpectrumFocusNonce((n) => n + 1);
    }
  }

  useEffect(() => {
    if (!initialFocus) return;
    onConsumeInitialFocus?.();
  }, [initialFocus, onConsumeInitialFocus]);

  useEffect(() => {
    prewarmBookCovers(books);
  }, [books]);

  useEffect(() => {
    onExpandedPageChange?.(expandedEntry !== null);
    return () => {
      onExpandedPageChange?.(false);
    };
  }, [expandedEntry, onExpandedPageChange]);

  useEffect(() => {
    if (!expandedEntry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpandedEntry(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedEntry]);

  const entriesByBook = useMemo(() => {
    const map = new Map<number, BookPageEntry[]>();
    for (const e of entries) {
      const list = map.get(e.bookId) || [];
      list.push(e);
      map.set(e.bookId, list);
    }
    return map;
  }, [entries]);

  const booksById = useMemo(() => {
    const map = new Map<number, SavedBook>();
    for (const b of books) {
      if (b.id !== undefined) map.set(b.id, b);
    }
    return map;
  }, [books]);

  const filteredSortedBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = books.filter((b) => {
      if (q) {
        const matchMeta =
          b.title.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          (b.isbn || '').toLowerCase().includes(q);
        const bookEntries = b.id !== undefined ? entriesByBook.get(b.id) || [] : [];
        const matchEntry = bookEntries.some(
          (e) =>
            e.rawText.toLowerCase().includes(q) ||
            (e.chapterTitle || '').toLowerCase().includes(q)
        );
        if (!matchMeta && !matchEntry) return false;
      }

      if (filterMode === 'with-pages') {
        return b.id !== undefined && (entriesByBook.get(b.id)?.length || 0) > 0;
      }
      if (filterMode === 'hardcover') {
        return getBookDimensions(b).isHardcover;
      }
      if (filterMode === 'favorite') {
        return Boolean(b.isFavorite || b.readingStatus === 'favorite');
      }
      if (filterMode !== 'all') {
        return (b.readingStatus || 'unread') === filterMode;
      }
      return true;
    });

    return filtered.sort((a, b) => {
      if (sortMode === 'recent') return (b.dateAdded || 0) - (a.dateAdded || 0);
      if (sortMode === 'rating') return (b.rating || 0) - (a.rating || 0);
      if (sortMode === 'pages') return (b.pageCount || 0) - (a.pageCount || 0);
      if (sortMode === 'title') return a.title.localeCompare(b.title);
      if ((a.shelfRow ?? 0) !== (b.shelfRow ?? 0)) return (b.shelfRow ?? 0) - (a.shelfRow ?? 0);
      return (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0);
    });
  }, [books, searchQuery, filterMode, sortMode, entriesByBook]);

  const statsByBookId = useMemo(() => {
    const map = new Map<
      number,
      {
        totalSeconds: number;
        sessionCount: number;
        longestSeconds: number;
        avgSeconds: number;
        daysMap: Map<string, number>;
        uniqueDaysCount: number;
        lastPickedUpKey: string | null;
        sessions: BookReadingSession[];
      }
    >();

    for (const b of books) {
      if (b.id === undefined) continue;
      const list = readingSessions
        .filter((s) => s.bookId === b.id)
        .sort((a, c) => c.dateKey.localeCompare(a.dateKey) || c.createdAt - a.createdAt);

      let totalSeconds = 0;
      let longestSeconds = 0;
      const daysMap = new Map<string, number>();

      for (const s of list) {
        totalSeconds += s.durationSeconds;
        if (s.durationSeconds > longestSeconds) longestSeconds = s.durationSeconds;
        daysMap.set(s.dateKey, (daysMap.get(s.dateKey) || 0) + s.durationSeconds);
      }

      const sortedDateKeys = Array.from(daysMap.keys()).sort((a, c) => c.localeCompare(a));
      map.set(b.id, {
        totalSeconds,
        sessionCount: list.length,
        longestSeconds,
        avgSeconds: list.length > 0 ? Math.round(totalSeconds / list.length) : 0,
        daysMap,
        uniqueDaysCount: daysMap.size,
        lastPickedUpKey: sortedDateKeys[0] ?? null,
        sessions: list
      });
    }

    return map;
  }, [books, readingSessions]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...entries].sort((a, b) => b.createdAt - a.createdAt);
    if (!q) return sorted;
    return sorted.filter((e) => {
      const b = booksById.get(e.bookId);
      return (
        e.rawText.toLowerCase().includes(q) ||
        (e.chapterTitle || '').toLowerCase().includes(q) ||
        (b?.title || '').toLowerCase().includes(q) ||
        (b?.author || '').toLowerCase().includes(q)
      );
    });
  }, [entries, searchQuery, booksById]);

  const darkPageGradient = isFestive
    ? 'radial-gradient(circle at 50% 0%, #17221a 0%, #120f0d 58%, #0e0b09 100%)'
    : 'radial-gradient(circle at 50% 0%, #171311 0%, #110e0c 60%, #0e0b09 100%)';
  const lightPageGradient = isFestive
    ? 'radial-gradient(circle at 50% 0%, #ffffff 0%, #f7f9f6 55%, #f0f3ee 100%)'
    : 'radial-gradient(circle at 50% 0%, #ffffff 0%, #faf8f5 62%, #f4f0e9 100%)';
  const pageBaseColor = isLight ? (isFestive ? '#f2f5f0' : '#f5f1ea') : '#0e0b09';

  const cardBg = hig.cardBg;
  const cardBorder = hig.cardBorder;
  const primaryText = hig.labelPrimary;
  const secondaryText = hig.labelSecondary;

  return (
    <div
      ref={setBottomDockHost}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 25,
        overflow: 'hidden'
      }}
    >
      <div
        className="seamless-glass-scroll hig-tab-page"
        onScroll={handleContentScroll}
        style={{
          position: 'absolute',
          inset: 0,
          backgroundColor: pageBaseColor,
          overflowY: 'auto',
          overflowX: 'hidden',
          WebkitOverflowScrolling: 'touch',
          paddingTop: isMobile ? 'calc(env(safe-area-inset-top, 0px) + 65px)' : 80,
          paddingBottom: isMobile
            ? subView === 'spectrum'
              ? 'calc(env(safe-area-inset-bottom, 16px) + 78px)'
              : 'calc(env(safe-area-inset-bottom, 16px) + var(--kb-inset, 0px) + 92px)'
            : subView === 'spectrum'
            ? 100
            : 64,
          paddingLeft: isMobile
            ? 'max(16px, calc(env(safe-area-inset-left, 0px) + 16px))'
            : 40,
          paddingRight: isMobile
            ? 'max(16px, calc(env(safe-area-inset-right, 0px) + 16px))'
            : 40,
          boxSizing: 'border-box',
          touchAction: 'pan-y'
        }}
      >
      {/* Dual GPU-composited radial backdrops for velvety Dark <-> Light crossfade */}
      <div
        aria-hidden="true"
        className="hig-tab-backdrop-layer"
        style={{
          background: darkPageGradient,
          opacity: isLight ? 0 : 1
        }}
      />
      <div
        aria-hidden="true"
        className="hig-tab-backdrop-layer"
        style={{
          background: lightPageGradient,
          opacity: isLight ? 1 : 0
        }}
      />

      {isFestive && <FestiveTabBackdrop isLight={isLight} />}

      {/* Scroll Edge Effect: soft progressive blur under the floating glass nav */}
      <div
        className="lg-scroll-edge"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: isMobile ? 'calc(env(safe-area-inset-top, 0px) + 62px)' : 74,
          backgroundColor: isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(14, 11, 9, 0.72)',
          pointerEvents: 'none',
          zIndex: 35
        }}
      />

      <div style={{ maxWidth: 1180, margin: '0 auto', position: 'relative', zIndex: 2 }}>
        {/* Apple HIG Large Title Header (Clean title only — no book/page/saved count line below, lifting segmented tabs higher) */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: isMobile ? 10 : 14
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <h1
              style={{
                margin: 0,
                fontSize: isMobile ? 26 : 32,
                lineHeight: 1.12,
                color: primaryText,
                fontWeight: 700,
                letterSpacing: '-0.022em'
              }}
            >
              Reading Room
            </h1>
            {shelfName && (
              <span style={{ fontSize: 13.5, fontWeight: 600, color: secondaryText }}>
                · {shelfName}
              </span>
            )}
          </div>
        </div>

        {/* Unified 44pt Control Bar: Segmented Sub-Tabs + Search + Filter/Sort (Search & Sort hidden on Spectrum!) */}
        <div
          style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            justifyContent: 'space-between',
            alignItems: isMobile ? 'stretch' : 'center',
            gap: 12,
            marginBottom: subView === 'spectrum' ? (isMobile ? 7 : 14) : isMobile ? 15 : 20
          }}
        >
          {/* Apple iOS Segmented Control (44pt outer height) */}
          <div
            ref={segBarRef}
            role="tablist"
            aria-label="Reading Room Views"
            className="lg-fresnel"
            style={{
              position: 'relative',
              overflow: 'hidden',
              display: 'flex',
              gap: 4,
              padding: 2.5,
              minHeight: 42,
              background: isLight ? 'rgba(38, 30, 22, 0.055)' : 'rgba(255, 248, 240, 0.06)',
              borderRadius: 999,
              border: cardBorder,
              boxSizing: 'border-box'
            }}
          >
            {segDroplet && (
              <span
                aria-hidden="true"
                className="lg-droplet"
                style={{
                  width: segDroplet.w,
                  transform: `translate3d(${segDroplet.x}px, 0, 0)`,
                  borderRadius: 999,
                  background: hig.activeSegmentBg,
                  border:
                    isFestive
                      ? '0.5px solid rgba(223, 180, 106, 0.28)'
                      : isLight
                      ? '0.5px solid rgba(96, 80, 62, 0.09)'
                      : '0.5px solid rgba(255, 248, 240, 0.1)',
                  boxShadow: isLight
                    ? '0 2px 8px rgba(42, 31, 20, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.9)'
                    : 'inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 8px rgba(0, 0, 0, 0.25)'
                }}
              />
            )}
            {(
              [
                { id: 'covers', label: isMobile ? 'Covers' : 'Cover Table' },
                { id: 'commonplace', label: isMobile ? 'Saved' : 'Saved Pages' },
                { id: 'spectrum', label: isMobile ? 'Spectrum' : 'Spine Spectrum' }
              ] as Array<{ id: SubViewMode; label: string }>
            ).map((tab) => {
              const active = subView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  data-seg={tab.id}
                  aria-selected={active}
                  onClick={() => {
                    audioManager.playButtonHum();
                    setSubView(tab.id);
                    if (tab.id === 'commonplace') {
                      onMarkSavedPagesSeen();
                    }
                  }}
                  className="hig-press"
                  style={{
                    flex: isMobile ? '1 1 0%' : 'initial',
                    minWidth: 0,
                    whiteSpace: 'nowrap',
                    minHeight: 36,
                    padding: isMobile ? '0 8px' : '0 16px',
                    borderRadius: 999,
                    border: '1px solid transparent',
                    position: 'relative',
                    zIndex: 1,
                    cursor: 'pointer',
                    fontSize: 13,
                    fontWeight: 600,
                    letterSpacing: '-0.01em',
                    background: 'transparent',
                    color: active ? hig.activeSegmentText : secondaryText,
                    transition: 'color 0.25s ease',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6
                  }}
                >
                  <span>{tab.label}</span>
                  {tab.id === 'commonplace' && unseenSavedCount > 0 && (
                    <span
                      style={{
                        fontSize: 11,
                        padding: '1px 6px',
                        borderRadius: 999,
                        background: hig.accentPrimarySoft,
                        color: active && isFestive ? '#eaf5ec' : hig.accentPrimaryText,
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      {unseenSavedCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Search + Dropdown Filter & Sort (Hidden on Spectrum so Spectrum stays clean & single-screen) */}
          {subView !== 'spectrum' && (
          <div
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              flexWrap: isMobile ? 'wrap' : 'nowrap'
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                height: 44,
                padding: '0 12px',
                background: cardBg,
                border: cardBorder,
                borderRadius: 12,
                flex: isMobile ? '1 1 100%' : 1,
                minWidth: isMobile ? 0 : 210,
                boxShadow: isLight ? '0 1px 3px rgba(42,31,20,0.04)' : 'none'
              }}
            >
              <span style={{ color: secondaryText, display: 'inline-flex', flexShrink: 0 }}>
                <IconSearch size={15} />
              </span>
              <input
                type="search"
                placeholder="Search library…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  color: primaryText,
                  fontSize: 14,
                  width: '100%'
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                  className="hig-press"
                  style={{
                    width: 32,
                    height: 32,
                    marginRight: -4,
                    background: 'transparent',
                    border: 'none',
                    color: secondaryText,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 0
                  }}
                >
                  <IconXMark size={13} />
                </button>
              )}
            </div>

            {subView === 'covers' && (
              <>
                <HigPullDownSelect<FilterMode>
                  value={filterMode}
                  ariaLabel="Filter Collection"
                  isLight={isLight}
                  align={isMobile ? 'left' : 'right'}
                  onChange={(next) => {
                    audioManager.playButtonHum();
                    setFilterMode(next);
                  }}
                  options={[
                    { value: 'all', label: 'All Books' },
                    { value: 'with-pages', label: 'Saved Pages' },
                    { value: 'reading', label: 'Reading' },
                    { value: 'finished', label: 'Finished' },
                    { value: 'favorite', label: 'Favorites' },
                    { value: 'hardcover', label: 'Hardcovers' }
                  ]}
                />

                <HigPullDownSelect<SortMode>
                  value={sortMode}
                  ariaLabel="Sort Order"
                  isLight={isLight}
                  align="right"
                  onChange={(next) => {
                    audioManager.playButtonHum();
                    setSortMode(next);
                  }}
                  options={[
                    { value: 'recent', label: 'Recent' },
                    { value: 'rating', label: 'Rating' },
                    { value: 'pages', label: 'Pages' },
                    { value: 'title', label: 'A–Z' },
                    { value: 'shelf', label: 'Shelf' }
                  ]}
                />
              </>
            )}
          </div>
          )}
        </div>

        {/* Empty Library */}
        {books.length === 0 && (
          <div
            style={{
              padding: '56px 24px',
              textAlign: 'center',
              background: cardBg,
              border: cardBorder,
              borderRadius: 22,
              boxShadow: hig.cardShadow,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 14
            }}
          >
            <AppLogoBadge size={54} isLight={isLight} />
            <div style={{ fontSize: 17, fontWeight: 600, color: primaryText }}>
              No books on your shelf yet
            </div>
            <div style={{ fontSize: 13.5, color: secondaryText, maxWidth: 320 }}>
              Scan an ISBN barcode or search by title to place your first book on the 3D shelf.
            </div>
            <button
              type="button"
              onClick={onAddBookClick}
              className="hig-press"
              style={{
                minHeight: 46,
                padding: '0 22px',
                borderRadius: 999,
                background: isLight ? '#1c1815' : 'rgba(245, 240, 232, 0.18)',
                color: '#faf6ef',
                border: isLight ? '1px solid #1c1815' : '1px solid rgba(255, 248, 240, 0.24)',
                fontWeight: 600,
                fontSize: 14.5,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                marginTop: 4
              }}
            >
              <IconPlus size={16} />
              <span>Add Book</span>
            </button>
          </div>
        )}

        {/* 1. COVER TABLE */}
        {books.length > 0 && subView === 'covers' && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isMobile
                ? 'repeat(auto-fill, minmax(156px, 1fr))'
                : 'repeat(auto-fill, minmax(210px, 1fr))',
              gap: isMobile ? 14 : 20
            }}
          >
            {filteredSortedBooks.map((book, cardIdx) => {
              const savedEntries = book.id !== undefined ? entriesByBook.get(book.id) || [] : [];
              const spineColor = book.extractedColor || book.color || '#3d3028';
              const foil = getFoilColors(spineColor, book.foilStyle || 'auto');
              const pageEdgePx = Math.max(
                5,
                Math.min(16, Math.round((book.pageCount || 300) / 58))
              );
              const hasAnyCoverSource =
                !(book.id !== undefined && failedCoverIds[book.id]) &&
                Boolean(book.coverDataUrl || book.coverUrl || book.isbn);

              return (
                <div
                  key={book.id}
                  className="hig-card-press"
                  style={{
                    background: cardBg,
                    border: cardBorder,
                    borderRadius: 20,
                    padding: isMobile ? 13 : 16,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    boxShadow: isFestive
                      ? isLight
                        ? '0 8px 22px rgba(48, 76, 54, 0.08), inset 0 1.5px 0 rgba(255, 255, 255, 0.85)'
                        : '0 12px 28px rgba(0, 0, 0, 0.46), inset 0 1px 0 rgba(240, 236, 228, 0.18)'
                      : hig.cardShadow
                  }}
                >
                  <div>
                    <div
                      onClick={() => book.id && onOpenBookReader(book.id, 0)}
                      style={{
                        position: 'relative',
                        height: isMobile ? 178 : 220,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: 12,
                        cursor: 'pointer'
                      }}
                    >
                      <div
                        style={{
                          position: 'relative',
                          width: isMobile ? 112 : 138,
                          height: isMobile ? 164 : 204,
                          borderRadius: '3px 7px 7px 3px',
                          background: spineColor,
                          boxShadow: `-5px 10px 20px rgba(0,0,0,0.38), ${pageEdgePx}px 3px 0 #f2e9d8, ${pageEdgePx + 1}px 4px 9px rgba(0,0,0,0.28)`,
                          transform: 'perspective(800px) rotateY(-13deg)',
                          overflow: 'hidden'
                        }}
                      >
                        {hasAnyCoverSource ? (
                          <BookCoverImg
                            coverDataUrl={book.coverDataUrl}
                            coverUrl={book.coverUrl}
                            isbn={book.isbn}
                            title={book.title}
                            author={book.author}
                            accentColor={spineColor}
                            isLight={isLight}
                            width="100%"
                            height="100%"
                            borderRadius={0}
                            loading={cardIdx < 16 ? 'eager' : 'lazy'}
                            onAllFailed={() => {
                              if (book.id !== undefined) {
                                setFailedCoverIds((prev) => ({ ...prev, [book.id!]: true }));
                              }
                            }}
                          />
                        ) : (
                          <div
                            style={{
                              padding: 12,
                              height: '100%',
                              boxSizing: 'border-box',
                              border: `1px solid ${foil.border}`,
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'center',
                              textAlign: 'center',
                              color: foil.text,
                              fontWeight: 700,
                              fontSize: 13,
                              gap: 6
                            }}
                          >
                            <span>{book.title.split(':')[0]}</span>
                            <span style={{ fontSize: 11, fontWeight: 500, color: foil.mutedText }}>
                              {book.author}
                            </span>
                          </div>
                        )}
                        <div
                          style={{
                            position: 'absolute',
                            inset: '0 auto 0 0',
                            width: 10,
                            background:
                              'linear-gradient(90deg, rgba(0,0,0,0.42) 0%, rgba(255,255,255,0.2) 45%, transparent 100%)',
                            pointerEvents: 'none'
                          }}
                        />
                      </div>

                      {savedEntries.length > 0 && (
                        <div
                          style={{
                            position: 'absolute',
                            top: 4,
                            right: 4,
                            background: isLight ? '#2d6340' : hig.accentPrimarySoft,
                            border: hig.accentPrimaryBorder,
                            color: isLight ? '#f4faf6' : hig.accentPrimaryText,
                            fontSize: 11,
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            padding: '2px 8px',
                            borderRadius: 999
                          }}
                        >
                          {savedEntries.length}
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        fontSize: isMobile ? 14 : 15,
                        fontWeight: 600,
                        letterSpacing: '-0.01em',
                        color: primaryText,
                        lineHeight: 1.3,
                        marginBottom: 2,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {book.title}
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        color: secondaryText,
                        marginBottom: 6,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {book.author}
                    </div>
                    <div
                      style={{
                        minHeight: 18,
                        fontSize: 12,
                        color: hig.accentWarm,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        marginBottom: 12,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden'
                      }}
                    >
                      <span>{'★'.repeat(book.rating)}</span>
                      {(book.isFavorite || book.readingStatus === 'favorite') && (
                        <span style={{ color: '#e86f8c', fontSize: 13 }} title="Favorite">
                          ♥
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Full-width 44pt footer actions (no edge-hugging, never overlaps rating) */}
                  <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => {
                          if (book.id !== undefined) {
                            audioManager.playPageTurn();
                            onOpenBookReader(book.id, 0);
                          }
                        }}
                        title="Open Saved Pages"
                        aria-label={`Open saved pages for ${book.title}`}
                        className="hig-press"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: 44,
                          padding: 0,
                          border: 'none',
                          background: 'transparent',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                      >
                        <span
                          style={{
                            width: '100%',
                            height: 40,
                            borderRadius: 12,
                            border: cardBorder,
                            background: hig.subtleFill,
                            color: primaryText,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <IconBookOpen size={15} />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (book.id !== undefined) {
                            audioManager.playDeepSoftWhoosh();
                            onInspectOnShelf(book.id);
                          }
                        }}
                        title="Locate on 3D Shelf"
                        aria-label={`Locate ${book.title} on 3D Shelf`}
                        className="hig-press"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: 44,
                          padding: 0,
                          border: 'none',
                          background: 'transparent',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                      >
                        <span
                          style={{
                            width: '100%',
                            height: 40,
                            borderRadius: 12,
                            border: cardBorder,
                            background: hig.subtleFill,
                            color: primaryText,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <IconShelf3D size={15} />
                        </span>
                      </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 2. SPINE SPECTRUM (Enlarged Zero-Jitter Carousel + Single-Screen Info Card + Bottom Scroller Between Corner Buttons) */}
        {books.length > 0 && subView === 'spectrum' && (
          <SpectrumInfiniteTab
            key={`spectrum-${spectrumFocusNonce}`}
            books={books}
            entriesByBook={entriesByBook}
            statsByBookId={statsByBookId}
            readingSessions={readingSessions}
            initialBookId={selectedSpectrumId}
            isLight={isLight}
            isMobile={isMobile}
            isFestive={isFestive}
            hig={hig}
            bottomDockHost={bottomDockHost}
            bottomControlInset={bottomControlInset}
            streakStats={streakStats}
            notifPrefs={notifPrefs}
            pushStatusMsg={pushStatusMsg}
            isPushBusy={isPushBusy}
            onToggleStreakPush={onToggleStreakPush}
            onUpdateNotifPrefs={onUpdateNotifPrefs}
            onInspectOnShelf={onInspectOnShelf}
            onOpenBookReader={onOpenBookReader}
            onStartBookTimer={onStartBookTimer}
            onAddManualReadingTime={onAddManualReadingTime}
            onUpdateBookCurrentPage={onUpdateBookCurrentPage}
          />
        )}

        {/* 3. SAVED PAGES */}
        {books.length > 0 && subView === 'commonplace' && (
          <div>
            {filteredEntries.length === 0 ? (
              <div
                style={{
                  padding: '48px 24px',
                  textAlign: 'center',
                  background: cardBg,
                  border: cardBorder,
                  borderRadius: 22,
                  color: secondaryText,
                  fontSize: 14,
                  boxShadow: hig.cardShadow
                }}
              >
                Open any book and tap <strong>Scan Page</strong> to capture a favorite passage or
                quote.
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(360px, 1fr))',
                  gap: 18
                }}
              >
                {filteredEntries.map((entry) => {
                  const sourceBook = booksById.get(entry.bookId);
                  if (!sourceBook) return null;
                  const bookEntries = entriesByBook.get(entry.bookId) || [];
                  const pageIdx = Math.max(
                    0,
                    bookEntries.findIndex((e) => e.id === entry.id)
                  );

                  return (
                    <div
                      key={entry.id}
                      style={{
                        background: cardBg,
                        border: cardBorder,
                        borderRadius: 20,
                        padding: isMobile ? 14 : 18,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 12,
                        boxShadow: hig.cardShadow
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 11,
                            overflow: 'hidden',
                            minWidth: 0
                          }}
                        >
                          <BookCoverImg
                            coverDataUrl={sourceBook.coverDataUrl}
                            coverUrl={sourceBook.coverUrl}
                            isbn={sourceBook.isbn}
                            title={sourceBook.title}
                            author={sourceBook.author}
                            accentColor={sourceBook.extractedColor || sourceBook.color || '#4a372c'}
                            isLight={isLight}
                            width={30}
                            height={44}
                            borderRadius={5}
                          />
                          <div style={{ overflow: 'hidden' }}>
                            <div
                              style={{
                                fontSize: 14.5,
                                fontWeight: 600,
                                letterSpacing: '-0.01em',
                                color: primaryText,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis'
                              }}
                            >
                              {sourceBook.title}
                            </div>
                            <div style={{ fontSize: 12, color: secondaryText, marginTop: 1 }}>
                              {sourceBook.author}
                              {entry.pageNumber ? ` · p. ${entry.pageNumber}` : ''}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                          <button
                            type="button"
                            onClick={() => {
                              audioManager.playButtonHum();
                              setExpandedEntry({ entry, book: sourceBook, pageIdx });
                            }}
                            className="hig-press"
                            style={{
                              minHeight: 38,
                              padding: '0 14px',
                              borderRadius: 10,
                              border: isFestive
                                ? '1px solid rgba(223, 180, 106, 0.48)'
                                : isLight
                                ? '1px solid #1c1815'
                                : hig.accentPrimaryBorder,
                              background: isFestive
                                ? isLight
                                  ? '#1f3d28'
                                  : 'rgba(38, 76, 48, 0.56)'
                                : isLight
                                ? '#1c1815'
                                : hig.accentPrimarySoft,
                              color: isLight ? '#faf6ef' : hig.accentPrimaryText,
                              fontSize: 12.5,
                              fontWeight: 600,
                              cursor: 'pointer'
                            }}
                          >
                            View Page
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              audioManager.playPageTurn();
                              onOpenBookReader(entry.bookId, pageIdx);
                            }}
                            title="Open in 3D Book"
                            aria-label="Open in 3D Book"
                            className="hig-press"
                            style={{
                              width: 44,
                              height: 44,
                              padding: 0,
                              border: 'none',
                              background: 'transparent',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer'
                            }}
                          >
                            <span
                              style={{
                                width: 36,
                                height: 36,
                                borderRadius: 10,
                                border: cardBorder,
                                background: hig.subtleFill,
                                color: primaryText,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center'
                              }}
                            >
                              <IconBookOpen size={15} />
                            </span>
                          </button>
                        </div>
                      </div>

                      <div
                        onClick={() => {
                          audioManager.playButtonHum();
                          setExpandedEntry({ entry, book: sourceBook, pageIdx });
                        }}
                        style={{ cursor: 'pointer' }}
                      >
                        <TypesetBookPageView
                          bookTitle={sourceBook.title}
                          bookAuthor={sourceBook.author}
                          entry={entry}
                          compact
                          previewCollapsed
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Full-Page Reader Modal */}
        {expandedEntry &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              className="hig-backdrop-enter"
              onClick={() => setExpandedEntry(null)}
              role="dialog"
              aria-modal="true"
              aria-label={expandedEntry.book.title}
              style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                height: 'var(--app-height, 100dvh)',
                background: hig.scrimBg,
                backdropFilter: 'blur(20px)',
                WebkitBackdropFilter: 'blur(20px)',
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                zIndex: 2300,
                paddingTop: 'max(22px, calc(env(safe-area-inset-top, 0px) + 18px))',
                paddingBottom: 'max(22px, calc(env(safe-area-inset-bottom, 0px) + 18px))',
                paddingLeft: isMobile ? 16 : 24,
                paddingRight: isMobile ? 16 : 24,
                boxSizing: 'border-box'
              }}
            >
              <div
                className="hig-popover-enter"
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: '100%',
                  maxWidth: 548,
                  maxHeight: '100%',
                  background: hig.sheetGlassBg,
                  backdropFilter: 'var(--lg-backdrop-strong)',
                  WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                  border: hig.glassBorder,
                  borderRadius: 24,
                  padding: isMobile ? 18 : 24,
                  boxShadow: hig.sheetShadow,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 16,
                  overflow: 'hidden',
                  boxSizing: 'border-box'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    flexShrink: 0
                  }}
                >
                  <div style={{ overflow: 'hidden' }}>
                    <div
                      style={{
                        fontSize: 16,
                        fontWeight: 600,
                        letterSpacing: '-0.015em',
                        color: primaryText,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {expandedEntry.book.title}
                    </div>
                    <div style={{ fontSize: 12.5, color: secondaryText, marginTop: 1 }}>
                      {expandedEntry.book.author}
                      {expandedEntry.entry.pageNumber
                        ? ` · Page ${expandedEntry.entry.pageNumber}`
                        : ''}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={() => {
                        const { book, pageIdx } = expandedEntry;
                        setExpandedEntry(null);
                        if (book.id !== undefined) {
                          audioManager.playPageTurn();
                          onOpenBookReader(book.id, pageIdx);
                        }
                      }}
                      className="hig-press"
                      style={{
                        minHeight: 40,
                        padding: '0 14px',
                        borderRadius: 11,
                        border: isLight ? '1px solid #1c1815' : hig.accentPrimaryBorder,
                        background: isLight ? '#1c1815' : hig.accentPrimarySoft,
                        color: isLight ? '#faf6ef' : hig.accentPrimaryText,
                        fontSize: 13,
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      Open in 3D
                    </button>
                    <HigCloseButton
                      isLight={isLight}
                      onClick={() => setExpandedEntry(null)}
                    />
                  </div>
                </div>

                <div
                  className="seamless-glass-scroll"
                  style={{ overflowY: 'auto', flex: 1, paddingRight: 2 }}
                >
                  <TypesetBookPageView
                    bookTitle={expandedEntry.book.title}
                    bookAuthor={expandedEntry.book.author}
                    entry={expandedEntry.entry}
                  />
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
      </div>
    </div>
  );
}
