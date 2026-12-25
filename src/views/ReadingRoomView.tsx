import {
  useState,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type UIEvent
} from 'react';
import { createPortal } from 'react-dom';
import type { BookPageEntry, BookReadingSession, ReadingStatus, SavedBook } from '../db';
import {
  getBookDimensions,
  getBookHue,
  getFoilColors,
  getInstantCoverSrc,
  prewarmBookCovers
} from '../books/bookUtils';
import type {
  NotificationPrefs,
  ReadingStreakStats
} from '../notifications/notificationManager';
import { audioManager } from '../audio/SoundSystem';
import { TypesetBookPageView } from '../components/OpenBookStudio';
import {
  FestiveTabBackdrop,
  MiniBronzeTreeBookend,
  MiniShelfGarlandTrim
} from '../components/FestiveTabBackdrop';
import { getHigThemeTokens } from '../styles/higTheme';
import {
  AppLogoBadge,
  HigCloseButton,
  IconBell,
  IconBookOpen,
  IconPlus,
  IconSearch,
  IconShelf3D
} from '../components/HigPrimitives';

export type SubViewMode = 'covers' | 'commonplace' | 'spectrum';
export interface ReadingRoomFocusTarget {
  subView: SubViewMode;
  bookId?: number;
  nonce: number;
}
type SortMode = 'recent' | 'rating' | 'pages' | 'title' | 'shelf';
type FilterMode = 'all' | 'with-pages' | 'hardcover' | ReadingStatus;
type SpectrumSort = 'color' | 'time' | 'height' | 'pages' | 'rating';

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
  onAddBookClick,
  onScrollCompactChange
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
  onAddBookClick: () => void;
  onScrollCompactChange?: (compact: boolean) => void;
}) {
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
  const [spectrumSort, setSpectrumSort] = useState<SpectrumSort>('color');
  const [selectedSpectrumId, setSelectedSpectrumId] = useState<number | null>(
    () => initialFocus?.bookId ?? null
  );
  const [failedCoverIds, setFailedCoverIds] = useState<Record<number, boolean>>({});
  const [isAddTimeOpen, setIsAddTimeOpen] = useState(false);
  const [isSpectrumInfoExpanded, setIsSpectrumInfoExpanded] = useState(false);
  const [manualMinutes, setManualMinutes] = useState<number>(25);
  const [manualDateKey, setManualDateKey] = useState<string>(() => daysAgoDateKey(0));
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

  useEffect(() => {
    if (!initialFocus) return;
    if (initialFocus.bookId !== undefined) {
      const targetBookId = initialFocus.bookId;
      window.requestAnimationFrame(() => {
        const el = document.querySelector(`[data-spine-book-id="${targetBookId}"]`);
        if (el && 'scrollIntoView' in el) {
          (el as HTMLElement).scrollIntoView({
            behavior: 'smooth',
            inline: 'center',
            block: 'nearest'
          });
        }
      });
    }
    onConsumeInitialFocus?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFocus?.nonce]);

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

  const totalPages = useMemo(
    () => books.reduce((sum, b) => sum + (b.pageCount || 300), 0),
    [books]
  );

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

  const last28Days = useMemo(() => {
    return Array.from({ length: 28 }, (_, idx) => {
      const daysAgo = 27 - idx;
      const key = daysAgoDateKey(daysAgo);
      return { key, label: formatFriendlyDateKey(key), daysAgo };
    });
  }, []);

  const spectrumBooks = useMemo(() => {
    const arr = [...books];
    arr.sort((a, b) => {
      if (spectrumSort === 'time') {
        const ta = (a.id !== undefined && statsByBookId.get(a.id)?.totalSeconds) || 0;
        const tb = (b.id !== undefined && statsByBookId.get(b.id)?.totalSeconds) || 0;
        return tb - ta;
      }
      if (spectrumSort === 'color') {
        return getBookHue(a.extractedColor || a.color) - getBookHue(b.extractedColor || b.color);
      }
      if (spectrumSort === 'height') {
        return getBookDimensions(b).height - getBookDimensions(a).height;
      }
      if (spectrumSort === 'pages') {
        return (b.pageCount || 300) - (a.pageCount || 300);
      }
      return (b.rating || 0) - (a.rating || 0);
    });
    return arr;
  }, [books, spectrumSort, statsByBookId]);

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

  const activeSpectrumBook =
    spectrumBooks.find((b) => b.id === selectedSpectrumId) || spectrumBooks[0] || null;

  const pageBg = isFestive
    ? isLight
      ? 'radial-gradient(circle at 50% 0%, #ebf0e8 0%, #e7ded0 55%, #dcd0be 100%)'
      : 'radial-gradient(circle at 50% 0%, #17231b 0%, #120f0d 58%, #0c0a09 100%)'
    : isLight
    ? 'radial-gradient(circle at 50% 0%, #f2ece2 0%, #e7ddd0 65%, #ddd1c0 100%)'
    : 'radial-gradient(circle at 50% 0%, #191513 0%, #110e0c 60%, #0c0a09 100%)';

  const cardBg = hig.cardBg;
  const cardBorder = hig.cardBorder;
  const primaryText = hig.labelPrimary;
  const secondaryText = hig.labelSecondary;
  const selectBg = isLight ? 'rgba(252, 249, 244, 0.92)' : 'rgba(30, 26, 23, 0.90)';

  return (
    <div
      className="seamless-glass-scroll"
      onScroll={handleContentScroll}
      style={{
        position: 'absolute',
        inset: 0,
        background: pageBg,
        overflowY: 'auto',
        overflowX: 'hidden',
        WebkitOverflowScrolling: 'touch',
        paddingTop: isMobile ? 'calc(env(safe-area-inset-top, 0px) + 76px)' : 92,
        paddingBottom: isMobile
          ? 'calc(env(safe-area-inset-bottom, 16px) + var(--kb-inset, 0px) + 92px)'
          : 64,
        paddingLeft: isMobile
          ? 'max(16px, calc(env(safe-area-inset-left, 0px) + 16px))'
          : 40,
        paddingRight: isMobile
          ? 'max(16px, calc(env(safe-area-inset-right, 0px) + 16px))'
          : 40,
        zIndex: 25,
        boxSizing: 'border-box',
        touchAction: 'pan-y'
      }}
    >
      {isFestive && <FestiveTabBackdrop isLight={isLight} />}

      {/* Scroll Edge Effect: soft progressive blur under the floating glass nav */}
      <div
        className="lg-scroll-edge"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: isMobile ? 'calc(env(safe-area-inset-top, 0px) + 68px)' : 80,
          background: isLight ? 'rgba(240, 233, 222, 0.55)' : 'rgba(18, 15, 13, 0.55)',
          pointerEvents: 'none',
          zIndex: 35
        }}
      />

      <div style={{ maxWidth: 1180, margin: '0 auto', position: 'relative', zIndex: 2 }}>
        {/* Apple HIG Large Title Header + Inline Summary */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 20
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <AppLogoBadge size={isMobile ? 34 : 38} isLight={isLight} />
            <div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <h1
                  style={{
                    margin: 0,
                    fontSize: isMobile ? 26 : 32,
                    lineHeight: 1.15,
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
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 7,
                  fontSize: 13,
                  color: secondaryText,
                  fontWeight: 500,
                  fontVariantNumeric: 'tabular-nums',
                  marginTop: 2
                }}
              >
                <span>
                  {books.length} {books.length === 1 ? 'book' : 'books'}
                </span>
                <span style={{ opacity: 0.4 }}>·</span>
                <span>{totalPages.toLocaleString()} pages</span>
                {entries.length > 0 && (
                  <>
                    <span style={{ opacity: 0.4 }}>·</span>
                    <span>{entries.length} saved</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Unified 44pt Control Bar: Segmented Sub-Tabs + Search + Filter/Sort */}
        <div
          style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            justifyContent: 'space-between',
            alignItems: isMobile ? 'stretch' : 'center',
            gap: 12,
            marginBottom: 22
          }}
        >
          {/* Apple iOS Segmented Control (44pt outer height) */}
          <div
            ref={segBarRef}
            role="tablist"
            aria-label="Reading Room Views"
            style={{
              position: 'relative',
              overflow: 'hidden',
              display: 'flex',
              gap: 4,
              padding: 4,
              minHeight: 44,
              background: isLight ? 'rgba(96, 80, 62, 0.085)' : 'rgba(255, 248, 240, 0.06)',
              borderRadius: 13,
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
                  borderRadius: 9.5,
                  background: hig.activeSegmentBg,
                  border:
                    isFestive
                      ? '1px solid rgba(223, 180, 106, 0.44)'
                      : isLight
                      ? '1px solid rgba(96, 80, 62, 0.12)'
                      : '1px solid rgba(255, 248, 240, 0.12)',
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
                    borderRadius: 9.5,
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

          {/* Search + Dropdown Filter & Sort (44pt height) */}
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
                    fontSize: 14,
                    padding: 0
                  }}
                >
                  ✕
                </button>
              )}
            </div>

            {subView === 'covers' && (
              <>
                <select
                  value={filterMode}
                  onChange={(e) => {
                    audioManager.playButtonHum();
                    setFilterMode(e.target.value as FilterMode);
                  }}
                  title="Filter Collection"
                  aria-label="Filter Collection"
                  className={`hig-select ${isLight ? 'hig-select-light' : 'hig-select-dark'}`}
                  style={{
                    height: 44,
                    padding: '0 12px',
                    borderRadius: 12,
                    background: selectBg,
                    border: cardBorder,
                    color: primaryText,
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    outline: 'none'
                  }}
                >
                  <option value="all">All Books</option>
                  <option value="with-pages">Saved Pages</option>
                  <option value="reading">Reading</option>
                  <option value="finished">Finished</option>
                  <option value="favorite">Favorites</option>
                  <option value="hardcover">Hardcovers</option>
                </select>

                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  title="Sort Order"
                  aria-label="Sort Order"
                  className={`hig-select ${isLight ? 'hig-select-light' : 'hig-select-dark'}`}
                  style={{
                    height: 44,
                    padding: '0 12px',
                    borderRadius: 12,
                    background: selectBg,
                    border: cardBorder,
                    color: primaryText,
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    outline: 'none'
                  }}
                >
                  <option value="recent">Recent</option>
                  <option value="rating">Rating</option>
                  <option value="pages">Pages</option>
                  <option value="title">A–Z</option>
                  <option value="shelf">Shelf</option>
                </select>
              </>
            )}

            {subView === 'spectrum' && (
              <select
                value={spectrumSort}
                onChange={(e) => {
                  audioManager.playButtonHum();
                  setSpectrumSort(e.target.value as SpectrumSort);
                }}
                aria-label="Sort Spine Spectrum"
                className={`hig-select ${isLight ? 'hig-select-light' : 'hig-select-dark'}`}
                style={{
                  height: 44,
                  padding: '0 12px',
                  borderRadius: 12,
                  background: selectBg,
                  border: cardBorder,
                  color: primaryText,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  outline: 'none'
                }}
              >
                <option value="color">By Color</option>
                <option value="time">By Reading Time</option>
                <option value="height">By Height</option>
                <option value="pages">By Thickness</option>
                <option value="rating">By Rating</option>
              </select>
            )}
          </div>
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
              const instantCover =
                book.id !== undefined && failedCoverIds[book.id] ? '' : getInstantCoverSrc(book);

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
                        {instantCover ? (
                          <img
                            src={instantCover}
                            alt={book.title}
                            decoding="async"
                            loading={cardIdx < 16 ? 'eager' : 'lazy'}
                            onError={() => {
                              if (book.id !== undefined) {
                                setFailedCoverIds((prev) => ({ ...prev, [book.id!]: true }));
                              }
                            }}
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

        {/* 2. SPINE SPECTRUM */}
        {books.length > 0 && subView === 'spectrum' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div
              className="seamless-glass-scroll"
              style={{
                position: 'relative',
                background: cardBg,
                border: cardBorder,
                borderRadius: 22,
                padding: '24px 20px 0',
                overflowX: 'auto',
                boxShadow: hig.cardShadow
              }}
            >
              {isFestive && <MiniShelfGarlandTrim isLight={isLight} />}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-end',
                  gap: 4,
                  minHeight: isMobile ? 228 : 265,
                  paddingBottom: 2
                }}
              >
                {spectrumBooks.map((book) => {
                  const dim = getBookDimensions(book);
                  const mobileSpineScale = isMobile ? 0.86 : 1;
                  const wPx = Math.max(
                    24,
                    Math.min(66, Math.round(dim.thickness * 102 * mobileSpineScale))
                  );
                  const hPx = Math.max(
                    144,
                    Math.min(258, Math.round(dim.height * 98 * mobileSpineScale))
                  );
                  const bg = book.extractedColor || book.color || '#3d3028';
                  const foil = getFoilColors(bg, book.foilStyle || 'auto');
                  const isChosen = activeSpectrumBook?.id === book.id;
                  const hasPages =
                    book.id !== undefined && (entriesByBook.get(book.id)?.length || 0) > 0;
                  const bStats = book.id !== undefined ? statsByBookId.get(book.id) : undefined;
                  const hasReadTime = (bStats?.totalSeconds || 0) > 0;

                  return (
                    <div
                      key={book.id}
                      data-spine-book-id={book.id}
                      onClick={() => {
                        audioManager.playSpineTick();
                        setSelectedSpectrumId(book.id ?? null);
                        setIsAddTimeOpen(false);
                        setIsSpectrumInfoExpanded(false);
                      }}
                      title={`${book.title} — ${book.author}${hasReadTime ? ` · ${formatDurationHuman(bStats?.totalSeconds || 0)} read` : ''}`}
                      style={{
                        width: wPx,
                        height: hPx,
                        flexShrink: 0,
                        borderRadius: dim.isHardcover ? '5px 5px 2px 2px' : '3px 3px 2px 2px',
                        background: book.spineUrl
                          ? `url(${book.spineUrl}) center / 100% 100% no-repeat`
                          : `linear-gradient(90deg, rgba(0,0,0,0.34) 0%, rgba(255,255,255,0.09) 20%, transparent 50%, rgba(0,0,0,0.38) 100%), ${bg}`,
                        border: isChosen
                          ? isFestive
                            ? '2px solid #dfb46a'
                            : '2px solid #88c298'
                          : `1px solid ${foil.border}`,
                        transform: isChosen ? 'translateY(-12px)' : 'translateY(0)',
                        transition: 'transform 0.22s cubic-bezier(0.32, 0.72, 0, 1)',
                        cursor: 'pointer',
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      {!book.spineUrl && (
                        <div
                          style={{
                            writingMode: 'vertical-rl',
                            textOrientation: 'mixed',
                            color: foil.text,
                            fontWeight: 600,
                            fontSize: Math.max(11, Math.min(13, Math.round(wPx * 0.32))),
                            letterSpacing: '0.05em',
                            maxHeight: hPx - 26,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            userSelect: 'none'
                          }}
                        >
                          {book.title.split(':')[0].toUpperCase()}
                        </div>
                      )}

                      {hasReadTime && (
                        <div
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 5,
                            width: 5,
                            height: 14,
                            background: '#d9a962',
                            borderRadius: '0 0 2px 2px'
                          }}
                        />
                      )}

                      {hasPages && (
                        <div
                          style={{
                            position: 'absolute',
                            top: 0,
                            right: 5,
                            width: 5,
                            height: 14,
                            background: '#8fb999',
                            borderRadius: '0 0 2px 2px'
                          }}
                        />
                      )}
                    </div>
                  );
                })}
                {isFestive && spectrumBooks.length > 0 && (
                  <div style={{ marginLeft: 4, paddingBottom: 1 }}>
                    <MiniBronzeTreeBookend height={isMobile ? 68 : 82} />
                  </div>
                )}
              </div>
              <div
                style={{
                  position: 'relative',
                  height: 14,
                  margin: '0 -20px',
                  background: isLight
                    ? 'linear-gradient(180deg, #d7c1a5 0%, #bfa483 100%)'
                    : 'linear-gradient(180deg, #3a2a1f 0%, #241912 100%)',
                  borderRadius: '0 0 22px 22px'
                }}
              >
                {isFestive && (
                  <>
                    <span
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: 16,
                        top: -3,
                        width: 64,
                        height: 5,
                        borderRadius: '8px 8px 2px 2px',
                        background: isLight ? '#ffffff' : 'rgba(238, 234, 226, 0.86)'
                      }}
                    />
                    <span
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        right: 18,
                        top: -3,
                        width: 54,
                        height: 5,
                        borderRadius: '8px 8px 2px 2px',
                        background: isLight ? '#ffffff' : 'rgba(238, 234, 226, 0.86)'
                      }}
                    />
                  </>
                )}
              </div>
            </div>

            {/* Streak, Weekly Reading Goal & Daily Reminder Bar */}
            {streakStats && notifPrefs && (
              <div
                style={{
                  background: cardBg,
                  border: cardBorder,
                  borderRadius: 20,
                  padding: isMobile ? '14px 16px' : '16px 20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                  boxShadow: hig.cardShadow
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        minHeight: 36,
                        gap: 6,
                        padding: '0 12px',
                        borderRadius: 999,
                        fontSize: 12.5,
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                        background:
                          streakStats.currentStreak > 0 ? hig.accentWarmSoft : hig.subtleFill,
                        border:
                          streakStats.currentStreak > 0 ? hig.accentWarmBorder : cardBorder,
                        color:
                          streakStats.currentStreak > 0
                            ? isLight
                              ? '#7d5010'
                              : '#f2cf94'
                            : secondaryText
                      }}
                    >
                      <span>Streak:</span>
                      <strong>
                        {streakStats.currentStreak}{' '}
                        {streakStats.currentStreak === 1 ? 'day' : 'days'}
                      </strong>
                      {streakStats.hasReadToday && (
                        <span style={{ opacity: 0.85 }}>· Read today</span>
                      )}
                    </span>

                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        minHeight: 36,
                        gap: 8,
                        padding: '0 12px',
                        borderRadius: 999,
                        fontSize: 12.5,
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                        background: hig.subtleFill,
                        border: cardBorder,
                        color: primaryText
                      }}
                    >
                      <span>
                        Week: {streakStats.weeklyReadMinutes}m / {notifPrefs.weeklyGoalMinutes}m
                      </span>
                      <select
                        aria-label="Weekly reading goal"
                        value={notifPrefs.weeklyGoalMinutes}
                        onChange={(e) => {
                          audioManager.playButtonHum();
                          onUpdateNotifPrefs?.({
                            weeklyGoalMinutes: Number(e.target.value) || 120
                          });
                        }}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: hig.accentPrimaryText,
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: 'pointer',
                          outline: 'none',
                          padding: '4px 0'
                        }}
                      >
                        <option value={60} style={{ color: '#1a1613' }}>
                          1h goal
                        </option>
                        <option value={120} style={{ color: '#1a1613' }}>
                          2h goal
                        </option>
                        <option value={180} style={{ color: '#1a1613' }}>
                          3h goal
                        </option>
                        <option value={300} style={{ color: '#1a1613' }}>
                          5h goal
                        </option>
                      </select>
                    </div>
                  </div>

                  {/* Daily Streak Push Toggle & Time Picker (40-44pt touch height) */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
                        height: 40,
                        padding: '0 10px',
                        borderRadius: 10,
                        border: cardBorder,
                        background: hig.subtleFill,
                        color: primaryText,
                        fontSize: 13,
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
                        minHeight: 40,
                        padding: '0 14px',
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
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: isPushBusy ? 'default' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6
                      }}
                    >
                      <IconBell size={14} />
                      <span>
                        {isPushBusy
                          ? 'Connecting…'
                          : notifPrefs.streakReminderEnabled
                          ? 'Reminders On'
                          : 'Reminders Off'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Weekly Goal Progress Track */}
                <div
                  style={{
                    width: '100%',
                    height: 6,
                    borderRadius: 999,
                    background: hig.subtleFill,
                    overflow: 'hidden'
                  }}
                >
                  <div
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (streakStats.weeklyReadMinutes /
                            Math.max(1, notifPrefs.weeklyGoalMinutes)) *
                            100
                        )
                      )}%`,
                      height: '100%',
                      borderRadius: 999,
                      background:
                        streakStats.weeklyReadMinutes >= notifPrefs.weeklyGoalMinutes
                          ? hig.accentPrimary
                          : hig.accentWarm,
                      transition: 'width 0.35s cubic-bezier(0.32, 0.72, 0, 1)'
                    }}
                  />
                </div>

                {pushStatusMsg && (
                  <div
                    style={{
                      fontSize: 12,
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
            )}

            {activeSpectrumBook &&
              (() => {
                const activeStats =
                  (activeSpectrumBook.id !== undefined &&
                    statsByBookId.get(activeSpectrumBook.id)) || {
                    totalSeconds: 0,
                    sessionCount: 0,
                    longestSeconds: 0,
                    avgSeconds: 0,
                    daysMap: new Map<string, number>(),
                    uniqueDaysCount: 0,
                    lastPickedUpKey: null,
                    sessions: []
                  };

                const activeDim = getBookDimensions(activeSpectrumBook);
                const savedEntriesCount =
                  activeSpectrumBook.id !== undefined
                    ? entriesByBook.get(activeSpectrumBook.id)?.length || 0
                    : 0;
                const statusKey = activeSpectrumBook.readingStatus || 'unread';
                const statusLabel =
                  statusKey === 'reading'
                    ? 'Currently Reading'
                    : statusKey === 'finished'
                    ? 'Finished'
                    : statusKey === 'favorite'
                    ? 'Favorite'
                    : 'To Read';
                const userReviewText = (activeSpectrumBook.personalNotes || '').trim();
                const pubSynopsisText =
                  activeSpectrumBook.review &&
                  activeSpectrumBook.review.trim() !== 'No publisher synopsis recorded.'
                    ? activeSpectrumBook.review.trim()
                    : '';
                const combinedSpectrumText = userReviewText || pubSynopsisText;
                const hasRealSynopsis = Boolean(combinedSpectrumText);

                const pillBadgeStyle: CSSProperties = {
                  fontSize: 11.5,
                  fontWeight: 600,
                  padding: '3.5px 10px',
                  borderRadius: 999,
                  background: hig.subtleFill,
                  border: cardBorder,
                  color: secondaryText,
                  whiteSpace: 'nowrap'
                };

                return (
                  <div
                    style={{
                      background: cardBg,
                      border: cardBorder,
                      borderRadius: 22,
                      padding: isMobile ? 18 : 24,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 18,
                      boxShadow: hig.cardShadow
                    }}
                  >
                    {/* Header Block */}
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: isMobile ? 'column' : 'row',
                        flexWrap: isMobile ? 'nowrap' : 'wrap',
                        justifyContent: 'space-between',
                        alignItems: isMobile ? 'stretch' : 'flex-start',
                        gap: 16
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          gap: 14,
                          alignItems: 'flex-start',
                          minWidth: isMobile ? 0 : 260,
                          flex: isMobile ? 'none' : '1 1 280px'
                        }}
                      >
                        {getInstantCoverSrc(activeSpectrumBook) ? (
                          <img
                            src={getInstantCoverSrc(activeSpectrumBook)}
                            alt={activeSpectrumBook.title}
                            decoding="async"
                            style={{
                              width: isMobile ? 66 : 72,
                              height: isMobile ? 98 : 108,
                              objectFit: 'cover',
                              borderRadius: 8,
                              flexShrink: 0,
                              boxShadow: '0 6px 16px rgba(0, 0, 0, 0.28)'
                            }}
                          />
                        ) : (
                          <div
                            style={{
                              width: isMobile ? 66 : 72,
                              height: isMobile ? 98 : 108,
                              borderRadius: 8,
                              background:
                                activeSpectrumBook.extractedColor ||
                                activeSpectrumBook.color ||
                                '#4a372c',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: '#f5f0e8',
                              fontSize: 11,
                              fontWeight: 700,
                              textAlign: 'center',
                              padding: 6,
                              flexShrink: 0,
                              boxSizing: 'border-box',
                              boxShadow: '0 6px 16px rgba(0, 0, 0, 0.28)'
                            }}
                          >
                            {activeSpectrumBook.title.split(' ').slice(0, 3).join(' ')}
                          </div>
                        )}

                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: isMobile ? 17.5 : 20,
                              fontWeight: 700,
                              letterSpacing: '-0.018em',
                              color: primaryText,
                              lineHeight: 1.25,
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                              overflow: 'hidden',
                              wordBreak: 'break-word'
                            }}
                          >
                            {activeSpectrumBook.title}
                          </div>

                          <div
                            style={{
                              fontSize: 13.5,
                              color: secondaryText,
                              marginTop: 4,
                              display: 'flex',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                              gap: 6
                            }}
                          >
                            <span style={{ fontWeight: 500 }}>{activeSpectrumBook.author}</span>
                            {activeSpectrumBook.rating > 0 && (
                              <>
                                <span style={{ opacity: 0.45 }}>·</span>
                                <span style={{ color: hig.accentWarm, fontSize: 12.5 }}>
                                  {'★'.repeat(activeSpectrumBook.rating)}
                                </span>
                              </>
                            )}
                          </div>

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                            <span
                              style={{
                                ...pillBadgeStyle,
                                background:
                                  statusKey === 'reading'
                                    ? hig.accentPrimarySoft
                                    : statusKey === 'finished'
                                    ? hig.accentWarmSoft
                                    : pillBadgeStyle.background,
                                border:
                                  statusKey === 'reading'
                                    ? hig.accentPrimaryBorder
                                    : statusKey === 'finished'
                                    ? hig.accentWarmBorder
                                    : cardBorder,
                                color:
                                  statusKey === 'reading'
                                    ? hig.accentPrimaryText
                                    : statusKey === 'finished'
                                    ? isLight
                                      ? '#7d5010'
                                      : '#edd09d'
                                    : secondaryText
                              }}
                            >
                              {statusLabel}
                            </span>

                            {(activeSpectrumBook.isFavorite ||
                              activeSpectrumBook.readingStatus === 'favorite') && (
                              <span
                                style={{
                                  ...pillBadgeStyle,
                                  background: 'rgba(232, 111, 140, 0.16)',
                                  border: '1px solid rgba(232, 111, 140, 0.42)',
                                  color: isLight ? '#9c2444' : '#f9c2d1'
                                }}
                              >
                                ♥ Favorite
                              </span>
                            )}

                            <span style={pillBadgeStyle}>
                              {activeSpectrumBook.pageCount || 300} p ·{' '}
                              {activeDim.isHardcover ? 'Hardcover' : 'Paperback'}
                            </span>

                            {savedEntriesCount > 0 && (
                              <span
                                style={{
                                  ...pillBadgeStyle,
                                  color: hig.accentPrimaryText,
                                  background: hig.accentPrimarySoft,
                                  border: hig.accentPrimaryBorder
                                }}
                              >
                                {savedEntriesCount} saved
                              </span>
                            )}

                            {activeSpectrumBook.isbn && (
                              <span style={pillBadgeStyle}>ISBN {activeSpectrumBook.isbn}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* 44pt Action Buttons Bar (2x2 grid on phones so labels never clip) */}
                      <div
                        style={{
                          display: isMobile ? 'grid' : 'flex',
                          gridTemplateColumns: isMobile ? '1fr 1fr' : undefined,
                          flexWrap: 'nowrap',
                          gap: 8,
                          alignItems: 'center',
                          width: isMobile ? '100%' : 'auto'
                        }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            activeSpectrumBook.id !== undefined &&
                            onStartBookTimer(activeSpectrumBook.id)
                          }
                          className="hig-press"
                          style={{
                            flex: isMobile ? 1 : 'initial',
                            height: 44,
                            padding: isMobile ? '0 12px' : '0 16px',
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
                            fontSize: 13.5,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 7,
                            whiteSpace: 'nowrap'
                          }}
                        >
                          <svg
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.05"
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
                            setIsAddTimeOpen((v) => !v);
                          }}
                          className="hig-press"
                          style={{
                            flex: isMobile ? 1 : 'initial',
                            height: 44,
                            padding: isMobile ? '0 12px' : '0 15px',
                            borderRadius: 12,
                            border: cardBorder,
                            background: hig.subtleFill,
                            color: primaryText,
                            fontSize: 13.5,
                            fontWeight: 600,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {isAddTimeOpen ? 'Cancel' : '+ Add Time'}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            activeSpectrumBook.id !== undefined &&
                            onOpenBookReader(activeSpectrumBook.id, 0)
                          }
                          title="Open Saved Pages"
                          aria-label="Open Saved Pages"
                          className="hig-press"
                          style={{
                            width: isMobile ? '100%' : 44,
                            height: 44,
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
                          <IconBookOpen size={17} />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            activeSpectrumBook.id !== undefined &&
                            onInspectOnShelf(activeSpectrumBook.id)
                          }
                          title="Locate on 3D Shelf"
                          aria-label="Locate on 3D Shelf"
                          className="hig-press"
                          style={{
                            width: isMobile ? '100%' : 44,
                            height: 44,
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
                          <IconShelf3D size={17} />
                        </button>
                      </div>
                    </div>

                    {/* Expandable Synopsis Preview */}
                    {hasRealSynopsis && (
                      <div
                        onClick={() => setIsSpectrumInfoExpanded((v) => !v)}
                        style={{
                          padding: '12px 15px',
                          borderRadius: 14,
                          background: hig.groupedSectionBg,
                          border: cardBorder,
                          cursor: 'pointer'
                        }}
                      >
                        <div
                          style={{
                            fontSize: 13.5,
                            lineHeight: 1.52,
                            color: secondaryText,
                            ...(isSpectrumInfoExpanded
                              ? {}
                              : {
                                  display: '-webkit-box',
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: 'vertical',
                                  overflow: 'hidden'
                                })
                          }}
                        >
                          {combinedSpectrumText}
                        </div>
                        {combinedSpectrumText.length > 135 && (
                          <div
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              color: hig.accentPrimaryText,
                              marginTop: 5
                            }}
                          >
                            {isSpectrumInfoExpanded ? 'Show less' : 'Read synopsis'}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Inline Manual "+ Add Time" Drawer */}
                    {isAddTimeOpen && activeSpectrumBook.id !== undefined && (
                      <div
                        className="hig-popover-enter"
                        style={{
                          padding: isMobile ? 14 : 16,
                          borderRadius: 16,
                          background: hig.groupedSectionBg,
                          border: cardBorder,
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: 8
                          }}
                        >
                          <span style={{ fontSize: 13, fontWeight: 600, color: secondaryText }}>
                            Quick log:
                          </span>
                          {[15, 30, 45, 60].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setManualMinutes(preset)}
                              className="hig-press"
                              style={{
                                minHeight: 38,
                                padding: '0 12px',
                                borderRadius: 9,
                                border:
                                  manualMinutes === preset
                                    ? hig.accentPrimaryBorder
                                    : cardBorder,
                                background:
                                  manualMinutes === preset
                                    ? hig.accentPrimarySoft
                                    : 'transparent',
                                color:
                                  manualMinutes === preset
                                    ? hig.accentPrimaryText
                                    : primaryText,
                                fontSize: 13,
                                fontWeight: 600,
                                cursor: 'pointer'
                              }}
                            >
                              +{preset}m
                            </button>
                          ))}
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: 8
                          }}
                        >
                          <input
                            type="number"
                            min={1}
                            max={720}
                            value={manualMinutes}
                            onChange={(e) => setManualMinutes(Number(e.target.value) || 1)}
                            style={{
                              width: 74,
                              height: 42,
                              padding: '0 10px',
                              borderRadius: 10,
                              border: hig.inputBorder,
                              background: isLight ? '#ffffff' : '#181411',
                              color: primaryText,
                              fontSize: 14,
                              fontWeight: 600,
                              fontVariantNumeric: 'tabular-nums'
                            }}
                          />
                          <span style={{ fontSize: 13, color: secondaryText }}>min on</span>
                          <input
                            type="date"
                            value={manualDateKey}
                            onChange={(e) => setManualDateKey(e.target.value)}
                            style={{
                              height: 42,
                              padding: '0 11px',
                              borderRadius: 10,
                              border: hig.inputBorder,
                              background: isLight ? '#ffffff' : '#181411',
                              color: primaryText,
                              fontSize: 13,
                              colorScheme: isLight ? 'light' : 'dark'
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onAddManualReadingTime(
                                activeSpectrumBook.id!,
                                manualMinutes,
                                manualDateKey
                              );
                              setIsAddTimeOpen(false);
                            }}
                            className="hig-press"
                            style={{
                              height: 42,
                              padding: '0 16px',
                              borderRadius: 10,
                              border: 'none',
                              background: isLight ? '#1c1815' : '#faf5ec',
                              color: isLight ? '#faf6ef' : '#181411',
                              fontSize: 13.5,
                              fontWeight: 600,
                              cursor: 'pointer'
                            }}
                          >
                            Save Time
                          </button>
                        </div>
                      </div>
                    )}

                    {/* 4 Key Reading Progress Statistics Cards */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)',
                        gap: 12
                      }}
                    >
                      <div
                        style={{
                          padding: '14px 16px',
                          borderRadius: 15,
                          background: hig.groupedSectionBg,
                          border: cardBorder
                        }}
                      >
                        <div style={{ fontSize: 12, color: secondaryText, fontWeight: 600 }}>
                          Total Time Read
                        </div>
                        <div
                          style={{
                            fontSize: 22,
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            color: primaryText,
                            marginTop: 5
                          }}
                        >
                          {formatDurationHuman(activeStats.totalSeconds)}
                        </div>
                      </div>

                      <div
                        style={{
                          padding: '14px 16px',
                          borderRadius: 15,
                          background: hig.groupedSectionBg,
                          border: cardBorder
                        }}
                      >
                        <div style={{ fontSize: 12, color: secondaryText, fontWeight: 600 }}>
                          Days Picked Up
                        </div>
                        <div
                          style={{
                            fontSize: 22,
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            color: primaryText,
                            marginTop: 5
                          }}
                        >
                          {activeStats.uniqueDaysCount}{' '}
                          <span style={{ fontSize: 13.5, fontWeight: 500, color: secondaryText }}>
                            {activeStats.uniqueDaysCount === 1 ? 'day' : 'days'}
                          </span>
                        </div>
                      </div>

                      <div
                        style={{
                          padding: '14px 16px',
                          borderRadius: 15,
                          background: hig.groupedSectionBg,
                          border: cardBorder
                        }}
                      >
                        <div style={{ fontSize: 12, color: secondaryText, fontWeight: 600 }}>
                          Sessions · Average
                        </div>
                        <div
                          style={{
                            fontSize: 22,
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            color: primaryText,
                            marginTop: 5
                          }}
                        >
                          {activeStats.sessionCount}{' '}
                          <span style={{ fontSize: 13, fontWeight: 500, color: secondaryText }}>
                            · {formatDurationHuman(activeStats.avgSeconds)}
                          </span>
                        </div>
                      </div>

                      <div
                        style={{
                          padding: '14px 16px',
                          borderRadius: 15,
                          background: hig.groupedSectionBg,
                          border: cardBorder
                        }}
                      >
                        <div style={{ fontSize: 12, color: secondaryText, fontWeight: 600 }}>
                          Last Picked Up
                        </div>
                        <div
                          style={{
                            fontSize: 19,
                            fontWeight: 700,
                            color: primaryText,
                            marginTop: 7
                          }}
                        >
                          {activeStats.lastPickedUpKey
                            ? formatFriendlyDateKey(activeStats.lastPickedUpKey)
                            : 'Not yet'}
                        </div>
                      </div>
                    </div>

                    {/* Visual 28-Day Pickup Strip + Recent Reading Days Chips */}
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 11,
                        padding: '16px 18px',
                        borderRadius: 16,
                        background: hig.groupedSectionBg,
                        border: cardBorder
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 6
                        }}
                      >
                        <span style={{ fontSize: 13, fontWeight: 600, color: primaryText }}>
                          Activity (Last 28 Days)
                        </span>
                        {activeStats.longestSeconds > 0 && (
                          <span
                            style={{
                              fontSize: 12,
                              color: secondaryText,
                              fontVariantNumeric: 'tabular-nums'
                            }}
                          >
                            Longest session: {formatDurationHuman(activeStats.longestSeconds)}
                          </span>
                        )}
                      </div>

                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: isMobile ? 'repeat(14, 1fr)' : 'repeat(28, 1fr)',
                          gap: 5
                        }}
                      >
                        {last28Days.map((day) => {
                          const sec = activeStats.daysMap.get(day.key) || 0;
                          const intensity =
                            sec <= 0 ? 0 : sec < 20 * 60 ? 0.42 : sec < 45 * 60 ? 0.72 : 0.96;

                          return (
                            <div
                              key={day.key}
                              title={`${day.label}: ${sec > 0 ? formatDurationHuman(sec) : 'No session'}`}
                              style={{
                                height: 24,
                                borderRadius: 6,
                                background:
                                  intensity === 0
                                    ? hig.subtleFill
                                    : isFestive
                                    ? `rgba(46, 114, 64, ${Math.min(1, intensity + 0.08)})`
                                    : `rgba(88, 156, 106, ${intensity})`,
                                border:
                                  day.daysAgo === 0
                                    ? `1.5px solid ${hig.accentWarm}`
                                    : '1px solid transparent',
                                transition: 'all 0.15s ease'
                              }}
                            />
                          );
                        })}
                      </div>

                      {activeStats.sessions.length > 0 ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                          {activeStats.sessions.slice(0, 10).map((sess) => (
                            <div
                              key={sess.id}
                              style={{
                                padding: '6px 12px',
                                borderRadius: 999,
                                background: hig.subtleFill,
                                border: cardBorder,
                                fontSize: 12,
                                fontVariantNumeric: 'tabular-nums',
                                color: primaryText,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6
                              }}
                            >
                              <span style={{ fontWeight: 600 }}>
                                {formatFriendlyDateKey(sess.dateKey)}
                              </span>
                              <span style={{ opacity: 0.45 }}>·</span>
                              <span
                                style={{
                                  color: hig.accentPrimaryText,
                                  fontWeight: 700
                                }}
                              >
                                {formatDurationHuman(sess.durationSeconds)}
                              </span>
                              <span style={{ fontSize: 11, color: secondaryText }}>
                                ({sess.mode === 'manual' ? 'added' : sess.mode})
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div style={{ fontSize: 13, color: secondaryText, marginTop: 2 }}>
                          No reading sessions logged yet — tap <strong>Start Timer</strong> or{' '}
                          <strong>+ Add Time</strong> above.
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
          </div>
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
                          {getInstantCoverSrc(sourceBook) && (
                            <img
                              src={getInstantCoverSrc(sourceBook)}
                              alt=""
                              decoding="async"
                              style={{
                                width: 30,
                                height: 44,
                                objectFit: 'cover',
                                borderRadius: 5,
                                flexShrink: 0
                              }}
                            />
                          )}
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
  );
}
