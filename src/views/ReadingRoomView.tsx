import {
  useState,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type RefObject,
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
  HigStarRatingDisplay,
  HigSwipeSheet,
  IconBell,
  IconBookOpen,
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

function turnMorph01(absD: number): number {
  if (absD >= 1) return 1;
  if (absD <= 0) return 0;
  return 0.5 * (1 - Math.cos(absD * Math.PI));
}

function smoothStep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function resolveBookDisplayStatus(book: SavedBook): {
  statusKey: 'reading' | 'unread' | 'finished';
  statusLabel: 'Reading' | 'To Read' | 'Finished';
  isFavorite: boolean;
} {
  const isFavorite = Boolean(book.isFavorite || book.readingStatus === 'favorite');
  const statusKey: 'reading' | 'unread' | 'finished' =
    book.readingStatus === 'finished'
      ? 'finished'
      : book.readingStatus === 'reading' || book.readingStatus === 'favorite'
      ? 'reading'
      : 'unread';
  const statusLabel =
    statusKey === 'reading'
      ? 'Reading'
      : statusKey === 'finished'
      ? 'Finished'
      : 'To Read';
  return { statusKey, statusLabel, isFavorite };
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

const SPECTRUM_BOOK_OFFSETS = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5] as const;
const SPECTRUM_CARD_OFFSETS = [-4, -3, -2, -1, 0, 1, 2, 3, 4] as const;
const RADIAL_TICK_SLOTS = Array.from({ length: 21 }, (_, i) => i - 10);

// Concentric rounded-corner radial arch sector around (cx=113, cy=242), R_out=236, R_in=204, +-24.5deg, r_top=9, r_bot=8
const RADIAL_SECTOR_PATH =
  'M 23.72 23.54 A 236 236 0 0 1 202.28 23.54 A 9 9 0 0 1 207.06 35.60 L 200.85 49.22 A 8 8 0 0 1 190.53 53.31 A 204 204 0 0 0 35.47 53.31 A 8 8 0 0 1 25.15 49.22 L 18.94 35.60 A 9 9 0 0 1 23.72 23.54 Z';
const RADIAL_RIM_PATH = 'M 24.8 24.0 A 235 235 0 0 1 201.2 24.0';
// Inset concentric clip path (R_out=230, R_in=210, +-20.4deg) guaranteeing ticks never touch or overlap the rounded arch corners
const RADIAL_INNER_CLIP_PATH =
  'M 32.8 26.8 A 230 230 0 0 1 193.2 26.8 L 186.2 45.2 A 210 210 0 0 0 39.8 45.2 Z';

interface VirtualBookNode3D {
  root: HTMLDivElement;
  sheen: HTMLDivElement | null;
  lastZ: number;
}

interface VirtualInfoCardNode3D {
  slot: HTMLDivElement;
  body: HTMLDivElement | null;
  content: HTMLDivElement | null;
  scrim: HTMLDivElement | null;
  lastZ: number;
}

type SpectrumScrubSource = 'books' | 'scroller' | 'cards';

function SpectrumBookInfoCardContent({
  book,
  stats,
  savedEntriesCount,
  last14Days,
  curBookPage,
  isQuickAddOpen,
  onToggleQuickAdd,
  isLight,
  isMobile,
  compactT = 0,
  isFestive,
  hig,
  onInspectOnShelf,
  onOpenBookReader,
  onStartBookTimer,
  onAddManualReadingTime
}: {
  book: SavedBook;
  stats: BookReadingStatsSummary;
  savedEntriesCount: number;
  last14Days: Array<{ key: string; label: string; daysAgo: number }>;
  curBookPage: number;
  isQuickAddOpen: boolean;
  onToggleQuickAdd: (open: boolean) => void;
  isLight: boolean;
  isMobile: boolean;
  compactT?: number;
  isFestive: boolean;
  hig: HigThemeTokens;
  onInspectOnShelf: (bookId: number) => void;
  onOpenBookReader: (bookId: number, entryIndex?: number) => void;
  onStartBookTimer: (bookId: number) => void;
  onAddManualReadingTime: (bookId: number, durationMinutes: number, dateKey: string) => void;
}) {
  const cardBorder = hig.cardBorder;
  const primaryText = hig.labelPrimary;
  const secondaryText = hig.labelSecondary;
  const ringTrackColor = isLight ? 'rgba(92, 76, 58, 0.15)' : 'rgba(255, 248, 240, 0.14)';

  const totalBookPages = Math.max(1, book.pageCount || 300);
  const clampedPage = Math.min(totalBookPages, Math.max(0, curBookPage));
  const pagePct = Math.min(100, Math.round((clampedPage / totalBookPages) * 100));
  const totalMinRead = stats.totalSeconds / 60;

  let paceEtaText = `~${formatDurationHuman(totalBookPages * 66)} est.`;
  let paceEtaColor = secondaryText;
  let paceRateText = '0 pages logged';
  if (clampedPage >= totalBookPages) {
    paceEtaText = 'Completed';
    paceEtaColor = hig.accentWarm;
    const rate = totalMinRead > 1 ? Math.round((totalBookPages / totalMinRead) * 60) : 0;
    paceRateText = rate > 0 ? `Pace: ~${rate} pg/hr` : 'Finished';
  } else if (clampedPage > 0 && totalMinRead >= 5) {
    const pagesPerMin = clampedPage / totalMinRead;
    const remPages = Math.max(0, totalBookPages - clampedPage);
    const remSeconds = (remPages / pagesPerMin) * 60;
    paceEtaText = `~${formatDurationHuman(remSeconds)} left`;
    paceEtaColor = hig.accentPrimaryText;
    paceRateText = `Pace: ~${Math.max(1, Math.round(pagesPerMin * 60))} pg/hr`;
  } else if (clampedPage > 0) {
    const remPages = Math.max(0, totalBookPages - clampedPage);
    paceEtaText = `~${formatDurationHuman(remPages * 66)} left`;
    paceEtaColor = hig.accentPrimaryText;
    paceRateText = `${remPages} pages remaining`;
  }

  const peakWindowLabel = computePeakReadingWindow(stats.sessions);
  const recentThreeSessions = stats.sessions.slice(0, 3);
  const subBoxBg = isLight ? 'rgba(60, 46, 32, 0.042)' : 'rgba(255, 248, 240, 0.042)';
  const { statusKey, statusLabel, isFavorite } = resolveBookDisplayStatus(book);
  const unratedStarColor = isLight ? 'rgba(60, 46, 32, 0.18)' : 'rgba(255, 248, 240, 0.18)';

  return (
    <>
      {/* 0. Integrated Card Header: Title -> Author (smaller) -> Status + Star Rating + Favourite Heart */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          paddingBottom: isMobile ? 5.5 : 8,
          borderBottom: cardBorder
        }}
      >
        <div
          style={{
            width: '100%',
            fontSize: isMobile ? 14.5 : 16.5,
            fontWeight: 700,
            letterSpacing: '-0.015em',
            color: primaryText,
            lineHeight: 1.22,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {book.title}
        </div>
        <div
          style={{
            width: '100%',
            fontSize: isMobile ? 11.5 : 12.5,
            fontWeight: 500,
            color: secondaryText,
            marginTop: 1.5,
            lineHeight: 1.22,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {book.author || 'Unknown Author'}
        </div>
        <div
          style={{
            marginTop: 4,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 7,
            fontSize: 11,
            lineHeight: 1
          }}
        >
          <span
            style={{
              fontWeight: 600,
              padding: '2.5px 8px',
              borderRadius: 999,
              background:
                statusKey === 'reading'
                  ? hig.accentPrimarySoft
                  : statusKey === 'finished'
                  ? isLight
                    ? 'rgba(184, 125, 42, 0.14)'
                    : 'rgba(224, 168, 88, 0.16)'
                  : hig.subtleFill,
              border: statusKey === 'reading' ? hig.accentPrimaryBorder : cardBorder,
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

          <HigStarRatingDisplay
            rating={book.rating || 0}
            size={12}
            gap={1.5}
            filledColor={hig.accentWarm}
            emptyColor={unratedStarColor}
          />

          {isFavorite && (
            <span
              title="Favorite"
              aria-label="Favorite"
              style={{
                color: '#e86f8c',
                fontSize: 12.5,
                lineHeight: 1,
                marginLeft: -1
              }}
            >
              ♥
            </span>
          )}
        </div>
      </div>

      {/* 1. Concise Single-Row 4-Stat Strip (Total · Days · Avg · Last Read) */}
      <div
        style={{
          borderRadius: 14,
          padding: isMobile ? `${(6 - 2 * compactT).toFixed(1)}px 4px` : '9px 8px',
          background: subBoxBg,
          border: cardBorder,
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          textAlign: 'center'
        }}
      >
        {[
          { val: formatDurationHuman(stats.totalSeconds), lbl: 'Total' },
          { val: String(stats.uniqueDaysCount), lbl: 'Days' },
          {
            val: stats.sessionCount > 0 ? formatDurationHuman(stats.avgSeconds) : '—',
            lbl: 'Avg'
          },
          {
            val: stats.lastPickedUpKey ? formatFriendlyDateKey(stats.lastPickedUpKey) : 'Not yet',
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

      {/* 2. Read-Only Page Completion Bar + Live Reading Pace & Est. Time Left (Editable via Edit Book or Timer/Stopwatch page prompt) */}
      <div
        style={{
          borderRadius: 14,
          padding: isMobile ? `${(7 - 2.5 * compactT).toFixed(1)}px 10px` : '10px 14px',
          background: subBoxBg,
          border: cardBorder,
          display: 'flex',
          flexDirection: 'column',
          gap: isMobile ? Number((4.5 - 1.5 * compactT).toFixed(2)) : 4.5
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
            <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{clampedPage}</strong>{' '}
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

        <div
          data-spectrum-page-progress="1"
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
              background: clampedPage >= totalBookPages ? hig.accentWarm : hig.accentPrimary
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
          borderRadius: 14,
          padding: isMobile ? `${(6 - 2 * compactT).toFixed(1)}px 4px` : '9px 8px',
          background: subBoxBg,
          border: cardBorder,
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          textAlign: 'center'
        }}
      >
        {[
          {
            val: stats.longestSeconds > 0 ? formatDurationHuman(stats.longestSeconds) : '—',
            lbl: 'Longest'
          },
          { val: String(stats.sessionCount), lbl: 'Sessions' },
          { val: peakWindowLabel, lbl: 'Peak Time' },
          { val: `${savedEntriesCount} pg`, lbl: 'Saved' }
        ].map((col, idx) => (
          <div
            key={col.lbl}
            onClick={
              col.lbl === 'Saved' && savedEntriesCount > 0 && book.id !== undefined
                ? () => onOpenBookReader(book.id!, 0)
                : undefined
            }
            style={{
              padding: '0 4px',
              minWidth: 0,
              borderLeft: idx > 0 ? cardBorder : 'none',
              cursor: col.lbl === 'Saved' && savedEntriesCount > 0 ? 'pointer' : 'default'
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

      {/* 4. Last 14 Days Circular Dots + Non-Overflowing Recent Sessions Grid */}
      <div
        style={{
          borderRadius: 14,
          padding: isMobile ? `${(7 - 2.5 * compactT).toFixed(1)}px 10px` : '10px 14px',
          background: subBoxBg,
          border: cardBorder,
          display: 'flex',
          flexDirection: 'column',
          gap: isMobile ? Number((5 - 1.6 * compactT).toFixed(2)) : 5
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

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          {last14Days.map((day) => {
            const sec = stats.daysMap.get(day.key) || 0;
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

      {/* 5. Compact Bottom Action Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 7
        }}
      >
        {isQuickAddOpen && book.id !== undefined ? (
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
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                flex: 1,
                justifyContent: 'flex-end'
              }}
            >
              {[15, 30, 45, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    onAddManualReadingTime(book.id!, mins, daysAgoDateKey(0));
                    onToggleQuickAdd(false);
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
                onClick={() => onToggleQuickAdd(false)}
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
              onClick={() => book.id !== undefined && onStartBookTimer(book.id)}
              className="hig-press"
              style={{
                flex: 1,
                height: isMobile ? Math.round(37 - 5 * compactT) : 42,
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
                    : 'rgba(38, 76, 48, 0.72)'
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
                onToggleQuickAdd(true);
              }}
              className="hig-press"
              style={{
                height: isMobile ? Math.round(37 - 5 * compactT) : 42,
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
                onClick={() => book.id !== undefined && onOpenBookReader(book.id, 0)}
                title="Open Saved Pages"
                aria-label="Open Saved Pages"
                className="hig-press"
                style={{
                  width: isMobile ? Math.round(37 - 5 * compactT) : 42,
                  height: isMobile ? Math.round(37 - 5 * compactT) : 42,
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
              onClick={() => book.id !== undefined && onInspectOnShelf(book.id)}
              title="Locate on 3D Shelf"
              aria-label="Locate on 3D Shelf"
              className="hig-press"
              style={{
                width: isMobile ? Math.round(37 - 5 * compactT) : 42,
                height: isMobile ? Math.round(37 - 5 * compactT) : 42,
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
              <IconShelf3D size={14} />
            </button>
          </>
        )}
      </div>
    </>
  );
}

function SpectrumInfiniteTab({
  books,
  entriesByBook,
  statsByBookId,
  readingSessions,
  initialBookId,
  isLight,
  isMobile,
  viewportWidth,
  viewportHeight,
  isFestive,
  isLowPowerUi = false,
  hig,
  bottomDockHost,
  segBarRef,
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
  onAddManualReadingTime
}: {
  books: SavedBook[];
  entriesByBook: Map<number, BookPageEntry[]>;
  statsByBookId: Map<number, BookReadingStatsSummary>;
  readingSessions: BookReadingSession[];
  initialBookId: number | null;
  isLight: boolean;
  isMobile: boolean;
  viewportWidth: number;
  viewportHeight: number;
  isFestive: boolean;
  isLowPowerUi?: boolean;
  hig: HigThemeTokens;
  bottomDockHost: HTMLDivElement | null;
  segBarRef: RefObject<HTMLDivElement | null>;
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

  const currentPosRef = useRef<number>(initialIndex);
  const targetPosRef = useRef<number>(initialIndex);
  const dragTargetPosRef = useRef<number>(initialIndex);
  const velocityRef = useRef<number>(0);
  const isCoastingRef = useRef<boolean>(false);
  const lastTickAudioMsRef = useRef<number>(0);
  const lastCardWheelMsRef = useRef<number>(0);
  const wheelSnapTimerRef = useRef<number | undefined>(undefined);
  const windowCenterRef = useRef<number>(initialIndex);
  const activeWorldRef = useRef<number>(initialIndex);
  const prevCardPosRef = useRef<number>(initialIndex);
  const shuffleIntervalFloorRef = useRef<number>(initialIndex);
  const shuffleDirRef = useRef<1 | -1>(1);
  const syncVisualsRef = useRef<(() => void) | null>(null);
  const wakeAnimRef = useRef<(() => void) | null>(null);
  const spectrumRootRef = useRef<HTMLDivElement | null>(null);
  const cardDeckRef = useRef<HTMLDivElement | null>(null);
  const scrollerDockRef = useRef<HTMLDivElement | null>(null);
  const [measuredBand, setMeasuredBand] = useState<{ availH: number; cardH: number } | null>(
    null
  );
  const dragRef = useRef<{
    active: boolean;
    captured: boolean;
    captureEl: HTMLDivElement | null;
    source: SpectrumScrubSource;
    anchorWorld: number;
    downBookWorld: number | null;
    pointerId: number;
    startX: number;
    startPos: number;
    lastX: number;
    lastTime: number;
    pxPerBook: number;
    movedPx: number;
    samples: Array<{ t: number; pos: number }>;
  }>({
    active: false,
    captured: false,
    captureEl: null,
    source: 'scroller',
    anchorWorld: initialIndex,
    downBookWorld: null,
    pointerId: -1,
    startX: 0,
    startPos: 0,
    lastX: 0,
    lastTime: 0,
    pxPerBook: 54,
    movedPx: 0,
    samples: []
  });

  const virtualBooksRef = useRef<Map<number, VirtualBookNode3D>>(new Map());
  const virtualCardsRef = useRef<Map<number, VirtualInfoCardNode3D>>(new Map());
  const radialTickLinesRef = useRef<Array<SVGLineElement | null>>([]);
  const isLightRef = useRef<boolean>(isLight);

  useEffect(() => {
    if (!isRhythmSheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsRhythmSheetOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isRhythmSheetOpen]);

  const virtualBookWorldIndices = useMemo(
    () =>
      books.length <= 1
        ? [0]
        : SPECTRUM_BOOK_OFFSETS.map((offset) => windowCenter + offset),
    [books.length, windowCenter]
  );

  const virtualCardWorldIndices = useMemo(
    () =>
      books.length <= 1
        ? [0]
        : SPECTRUM_CARD_OFFSETS.map((offset) => windowCenter + offset),
    [books.length, windowCenter]
  );

  // Measure the EXACT live vertical band between the segmented control and the bottom scroller/corner buttons
  // (automatically accounting for real iOS Dynamic Island safe-area-inset-top & Home Indicator safe-area-inset-bottom!)
  useLayoutEffect(() => {
    const measureBand = () => {
      const hostEl = bottomDockHost;
      const rootEl = spectrumRootRef.current;
      const deckEl = cardDeckRef.current;
      if (!hostEl || !rootEl || !deckEl) return;

      const hostRect = hostEl.getBoundingClientRect();
      if (hostRect.height < 100) return;

      // spectrumRootRef.top is invariant to stageTopPad (paddingTop is inside spectrumRootRef)
      // and automatically captures real iOS Dynamic Island safe-area-inset-top + header + segmented bar!
      const startY = rootEl.getBoundingClientRect().top - hostRect.top;

      const scrollerEl = scrollerDockRef.current;
      const endY = scrollerEl
        ? scrollerEl.getBoundingClientRect().top - hostRect.top
        : hostRect.height - (isMobile ? 88 : 96);

      const sizerBody = deckEl.querySelector<HTMLElement>('[data-card-body="1"]');
      const cardH = sizerBody && sizerBody.offsetHeight > 120 ? Math.round(sizerBody.offsetHeight) : 376;
      const availH = Math.max(240, Math.round(endY - startY));

      setMeasuredBand((prev) =>
        prev && Math.abs(prev.availH - availH) <= 1 && Math.abs(prev.cardH - cardH) <= 1
          ? prev
          : { availH, cardH }
      );
    };

    measureBand();
    const raf = window.requestAnimationFrame(measureBand);
    window.addEventListener('resize', measureBand);
    window.visualViewport?.addEventListener('resize', measureBand);
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        window.cancelAnimationFrame(raf);
        window.removeEventListener('resize', measureBand);
        window.visualViewport?.removeEventListener('resize', measureBand);
      };
    }
    const ro = new ResizeObserver(measureBand);
    if (bottomDockHost) ro.observe(bottomDockHost);
    if (segBarRef.current) ro.observe(segBarRef.current);
    if (cardDeckRef.current) ro.observe(cardDeckRef.current);
    if (scrollerDockRef.current) ro.observe(scrollerDockRef.current);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', measureBand);
      window.visualViewport?.removeEventListener('resize', measureBand);
      ro.disconnect();
    };
  }, [bottomDockHost, segBarRef, isMobile, books.length, isQuickAddOpen]);

  const aspectRatio = viewportHeight / Math.max(1, viewportWidth);
  const slotY = isMobile ? 4.8 : 6.2;
  const rimsExtraH = books.length > 1 ? 3 * slotY : 0;

  // Solve book dimensions & subtle vertical spacing directly from the real safe-area-aware band height
  // so neither the books nor the full-width card stack can EVER overstep the segmented bar, streak ring, or bottom controls!
  const layoutMetrics = useMemo(() => {
    const fallbackAvailH = Math.max(300, viewportHeight - (isMobile ? 236 : 250));
    const availH = measuredBand?.availH ?? fallbackAvailH;
    // cardCompactT depends ONLY on availH (never cardH), keeping the card 100% full width with zero oscillation!
    const cardCompactT = isMobile ? Math.max(0, Math.min(1, (518 - availH) / 86)) : 0;
    const rawCardH = measuredBand?.cardH ?? Math.round((isMobile ? 377 : 418) - 34 * cardCompactT);

    const minTopPad = isMobile ? 8 : 14;
    const minMidGap = isMobile ? 8 : 14;
    const minBottomClearance = isMobile ? 11 : 16; // scrollerTop is already 6px above Sun/Gear/Arch apex -> >=17px clear air!
    const minTotalGaps = minTopPad + minMidGap + minBottomClearance;
    const comfortTotalGaps = isMobile
      ? Math.round(31 + 16 * Math.max(0, Math.min(1, (availH - 440) / 116)))
      : 56;

    const baseCoverW = isMobile ? 80 : 96;
    const baseCoverH = isMobile ? 120 : 144;
    const baseStageH = isMobile ? 128 : 158;

    const effectiveCardStackH = rawCardH + rimsExtraH;
    const remainingForBooksAndGaps = Math.max(minTotalGaps + 62, availH - effectiveCardStackH);

    const maxStageForMinGaps = remainingForBooksAndGaps - minTotalGaps;
    const stageForComfortGaps = remainingForBooksAndGaps - comfortTotalGaps;
    const desiredStageH = Math.min(
      baseStageH,
      Math.max(
        Math.min(maxStageForMinGaps, Math.round(baseStageH * 0.67)),
        stageForComfortGaps
      )
    );

    const hScale = Math.max(0.54, Math.min(1.0, desiredStageH / baseStageH));
    const aScale = isMobile
      ? Math.max(0.58, Math.min(1.0, (aspectRatio - 1.42) / (2.02 - 1.42)))
      : 1;
    const wScale = isMobile ? Math.max(0.82, Math.min(1.0, viewportWidth / 390)) : 1;
    const bScale = Math.min(hScale, aScale, wScale);

    const stageH = Math.min(maxStageForMinGaps, Math.max(64, Math.round(baseStageH * bScale)));
    const finalBookScale = stageH / baseStageH;

    const leftoverAir = Math.max(minTotalGaps, remainingForBooksAndGaps - stageH);
    const extraAboveMin = Math.max(0, leftoverAir - minTotalGaps);

    // Subtle, moderate lowering above books (capped at 18px mobile / 24px desktop — never pushing the card onto bottom buttons!)
    const topPad = Math.min(
      isMobile ? 18 : 24,
      Math.round(minTopPad + extraAboveMin * 0.34)
    );
    const midGap = Math.min(
      isMobile ? 14 : 18,
      Math.round(minMidGap + extraAboveMin * 0.24)
    );

    return {
      bookScale: finalBookScale,
      coverW: Math.round(baseCoverW * finalBookScale),
      coverH: Math.round(baseCoverH * finalBookScale),
      bookStageH: stageH,
      stageTopPad: topPad,
      booksToCardGap: midGap,
      cardCompactT
    };
  }, [isMobile, viewportHeight, viewportWidth, aspectRatio, measuredBand, rimsExtraH]);

  const mobileBookScale = layoutMetrics.bookScale;
  const coverW = layoutMetrics.coverW;
  const coverH = layoutMetrics.coverH;
  const bookStageH = layoutMetrics.bookStageH;
  const stageTopPad = layoutMetrics.stageTopPad;
  const booksToCardGap = layoutMetrics.booksToCardGap;
  const isShortMobile = isMobile && mobileBookScale < 0.88;
  const mobileWidthFactor = isMobile
    ? Math.max(0.78, Math.min(1.02, (viewportWidth / 390) * 0.82 + mobileBookScale * 0.18))
    : 1;

  // Proportional 3D spine thickness (15..28px) scaled smoothly with book size
  const bookSpineThicknesses = useMemo(() => {
    const scale = isMobile ? 0.96 * mobileBookScale : 1.06;
    return books.map((b) => {
      const dim = getBookDimensions(b);
      return Math.max(
        isMobile ? Math.max(14, Math.round(20 * mobileBookScale)) : 20,
        Math.min(
          isMobile ? Math.max(19, Math.round(28 * mobileBookScale)) : 28,
          Math.round(dim.thickness * 68 * scale)
        )
      );
    });
  }, [books, isMobile, mobileBookScale]);

  useLayoutEffect(() => {
    isLightRef.current = isLight;
    syncVisualsRef.current?.();
    wakeAnimRef.current?.();
  }, [
    virtualBookWorldIndices,
    virtualCardWorldIndices,
    isLight,
    isMobile,
    mobileBookScale,
    mobileWidthFactor
  ]);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let lastPaintTs = 0;
    const singleBook = books.length <= 1;
    const minCoastingFrameMs = isLowPowerUi ? 21.5 : 0; // ~46 FPS smooth cadence on budget 120Hz GPUs in Fast mode!

    const applyVisualTransforms = () => {
      const pos = singleBook ? 0 : currentPosRef.current;
      const lightNow = isLightRef.current;

      // 1. Update Flat-Ended Concentric Radial Scrubber Ticks (cx=113, cy=242, R_out=236, R_in=204)
      const pivotX = 113;
      const pivotY = 242;
      const degPerTick = 3.6;
      const fracTick = pos * 3 - Math.floor(pos * 3);
      const baseTickFloor = Math.floor(pos * 3);
      const inkRgb = lightNow ? '48, 36, 24' : '255, 248, 240';

      for (let i = 0; i < RADIAL_TICK_SLOTS.length; i++) {
        const line = radialTickLinesRef.current[i];
        if (!line) continue;
        const slot = RADIAL_TICK_SLOTS[i];
        const relTick = slot - fracTick;
        const angleDeg = relTick * degPerTick;
        const absAngle = Math.abs(angleDeg);

        if (absAngle > 19.6) {
          line.setAttribute('opacity', '0');
          continue;
        }

        const isMajor = modIndex(baseTickFloor + slot, 3) === 0;
        const r1 = isMajor ? 227.5 : 224.2;
        const r2 = isMajor ? 212.5 : 215.8;
        const rad = (angleDeg * Math.PI) / 180;
        const sinA = Math.sin(rad);
        const cosA = Math.cos(rad);

        const x1 = pivotX + r1 * sinA;
        const y1 = pivotY - r1 * cosA;
        const x2 = pivotX + r2 * sinA;
        const y2 = pivotY - r2 * cosA;

        const proximity = Math.max(0, 1 - absAngle / 19.6);
        const alpha = isMajor ? 0.24 + 0.62 * proximity : 0.12 + 0.30 * proximity;

        line.setAttribute('x1', x1.toFixed(2));
        line.setAttribute('y1', y1.toFixed(2));
        line.setAttribute('x2', x2.toFixed(2));
        line.setAttribute('y2', y2.toFixed(2));
        line.setAttribute('stroke-width', isMajor ? '1.85' : '1.25');
        line.setAttribute('stroke', `rgba(${inkRgb}, ${alpha.toFixed(3)})`);
        line.setAttribute('opacity', '1');
      }

      // 2. Update 3D Rotating Radial Books (Smooth full-bleed side fade + dynamic book size scaled for smaller aspect-ratio phones!)
      for (const [worldIdx, node] of virtualBooksRef.current) {
        const d = singleBook ? 0 : worldIdx - pos;
        const absD = Math.abs(d);

        // Keep opacity=1 on .book-3d so W3C CSS Transforms never flattens preserve-3d!
        // Only cull at absD > 4.25 after the book has already faded smoothly to 0% off the screen edge!
        if (absD > 4.25) {
          node.root.style.visibility = 'hidden';
          node.root.style.pointerEvents = 'none';
          continue;
        }
        node.root.style.visibility = 'visible';
        node.root.style.pointerEvents = 'auto';

        const turnMorph = singleBook ? 0 : turnMorph01(absD);
        const theta = Math.max(-1.38, Math.min(1.38, d * 0.44));
        const sign = d < 0 ? -1 : d > 0 ? 1 : 0;

        // Progressive shrink away from center (1.00 -> 0.84 -> 0.71 -> 0.57) + gentle radial arch
        // so outer right books always clear the top-right streak ring AND never dip onto the card top corners!
        const bookScale =
          1 - 0.16 * turnMorph - Math.min(0.32, Math.max(0, absD - 1) * 0.135);
        const centerClearance =
          Math.sin(Math.min(1, absD) * (Math.PI / 2)) *
          (isMobile ? 26 * mobileWidthFactor : 32);
        const radialRadiusX = isMobile ? 146 * mobileWidthFactor : 188;
        const radialDipY = isMobile ? 35 * mobileBookScale : 48;

        const x =
          radialRadiusX * Math.sin(theta) +
          Math.max(0, absD - 2.3) * 23 * mobileWidthFactor * sign +
          sign * centerClearance * 0.55;
        const y = (isMobile ? -1.5 * mobileBookScale : -4) + (1 - Math.cos(theta)) * radialDipY;
        const z = -turnMorph * 22 - (1 - Math.cos(theta)) * 82;
        const rotY = 65 * turnMorph;
        const rotZ = Math.max(-17, Math.min(17, d * 5.8));
        const zOrder = Math.round(100 - absD * 22);

        if (zOrder !== node.lastZ) {
          node.root.style.zIndex = String(zOrder);
          node.lastZ = zOrder;
        }

        node.root.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(2)}px) rotateZ(${rotZ.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) scale3d(${bookScale.toFixed(3)}, ${bookScale.toFixed(3)}, ${bookScale.toFixed(3)})`;

        if (node.sheen) {
          const sheenAlpha = 0.12 + Math.min(0.32, Math.abs(rotY) / 170);
          node.sheen.style.opacity = sheenAlpha.toFixed(3);
        }
      }

      // 3. Update 3D Bidirectional "Shuffle to the Back" Stacked Info Cards
      // Pulls LEFT & tucks to back when scrolling forward (pos increasing), and pulls RIGHT & tucks to back when scrolling backward (pos decreasing)!
      const deckW = cardDeckRef.current?.clientWidth || (isMobile ? 358 : 496);
      const prevPos = prevCardPosRef.current;
      const distToNearestInt = Math.abs(pos - Math.round(pos));
      const prevDistToNearestInt = Math.abs(prevPos - Math.round(prevPos));

      if (!singleBook && distToNearestInt >= 0.002) {
        const curFloor = Math.floor(pos);
        if (curFloor !== shuffleIntervalFloorRef.current || prevDistToNearestInt < 0.002) {
          if (Math.abs(pos - prevPos) > 0.0001) {
            shuffleDirRef.current = pos >= prevPos ? 1 : -1;
          }
          shuffleIntervalFloorRef.current = curFloor;
        }
      } else if (!singleBook) {
        shuffleIntervalFloorRef.current = Math.round(pos);
      }
      prevCardPosRef.current = pos;

      const shuffleDir: 1 | -1 = singleBook ? 1 : shuffleDirRef.current;
      const nearestInt = Math.round(pos);
      const onIntegerRest = singleBook || distToNearestInt < 0.002;
      const frontIdx = onIntegerRest
        ? nearestInt
        : shuffleDir === 1
        ? Math.floor(pos)
        : Math.ceil(pos);
      const frac = onIntegerRest ? 0 : Math.max(0, Math.min(0.9999, Math.abs(pos - frontIdx)));

      // pullSide = -1 pulls LEFT (when pos increases / swiping left); pullSide = +1 pulls RIGHT (when pos decreases / swiping right)
      const pullSide = shuffleDir === 1 ? -1 : 1;
      const oppSide = -pullSide;
      const bell = Math.sin(frac * Math.PI);
      const tuckRamp = smoothStep01(frac);
      const backSlot = 3; // 4-card vertical stack (slots 0, 1, 2, 3)

      const slotScale = 0.032;
      const pullX = pullSide * deckW * 0.452;
      const pullY = -8;
      const pullRotY = -pullSide * 79;
      const pullRotZ = pullSide * 4.0;
      const pullScaleDip = 0.21;
      const deckShiftX = oppSide * deckW * 0.142;
      const deckRotY = pullSide * 22;
      const deckRotZ = oppSide * 1.4;
      const deckScaleDip = 0.075;

      for (const [worldIdx, node] of virtualCardsRef.current) {
        // relRank: 0 = front shuffling card; 1, 2, 3 = the 3 locked remaining stack cards stepping forward!
        const relRank = singleBook ? worldIdx : (worldIdx - frontIdx) * shuffleDir;

        if (relRank < 0 || relRank > backSlot) {
          node.slot.style.visibility = 'hidden';
          node.slot.style.pointerEvents = 'none';
          continue;
        }
        node.slot.style.visibility = 'visible';

        if (relRank === 0) {
          const tx = bell * pullX;
          const ty = tuckRamp * (backSlot * slotY) + bell * pullY;
          const rotY = bell * pullRotY;
          const rotZ = bell * pullRotZ;
          const cardScale = 1 - tuckRamp * (backSlot * slotScale) - bell * pullScaleDip;
          const zOrder = frac < 0.5 ? 96 : 50;

          if (zOrder !== node.lastZ) {
            node.slot.style.zIndex = String(zOrder);
            node.lastZ = zOrder;
          }

          if (node.content) {
            const contentAlpha = frac <= 0.52 ? 1 : Math.max(0, 1 - (frac - 0.52) / 0.36);
            node.content.style.opacity = contentAlpha.toFixed(3);
          }

          if (node.scrim) {
            const scrimAlpha =
              frac <= 0.5
                ? bell * 0.22
                : 0.22 + smoothStep01((frac - 0.5) / 0.5) * (0.62 - 0.22);
            node.scrim.style.opacity = scrimAlpha.toFixed(3);
          }

          node.slot.style.pointerEvents = frac < 0.45 ? 'auto' : 'none';
          if (node.body) {
            node.body.style.transform = `perspective(1160px) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0px) rotateZ(${rotZ.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) scale(${cardScale.toFixed(3)})`;
          }
        } else {
          // Locked 3-card stack (relRank = 1, 2, 3) moves together as one solid deck so deeper cards never peek through!
          const slotDepth = relRank - tuckRamp;
          const tx = bell * deckShiftX;
          const ty = slotDepth * slotY;
          const rotY = bell * deckRotY;
          const rotZ = bell * deckRotZ;
          const cardScale = 1 - slotDepth * slotScale - bell * deckScaleDip;
          const zOrder = Math.round(90 - relRank * 10);

          if (zOrder !== node.lastZ) {
            node.slot.style.zIndex = String(zOrder);
            node.lastZ = zOrder;
          }

          if (node.content) {
            const contentAlpha =
              relRank === 1
                ? frac < 0.015
                  ? 0
                  : Math.min(1, (frac - 0.015) / 0.08)
                : 0;
            node.content.style.opacity = contentAlpha.toFixed(3);
          }

          if (node.scrim) {
            const scrimAlpha = Math.min(
              0.64,
              slotDepth * 0.21 + (relRank === 1 ? bell * 0.08 : 0.18)
            );
            node.scrim.style.opacity = scrimAlpha.toFixed(3);
          }

          node.slot.style.pointerEvents = relRank === 1 && frac >= 0.45 ? 'auto' : 'none';
          if (node.body) {
            node.body.style.transform = `perspective(1160px) translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0px) rotateZ(${rotZ.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) scale(${cardScale.toFixed(3)})`;
          }
        }
      }
    };

    syncVisualsRef.current = applyVisualTransforms;

    const tick = (now: number) => {
      // In Fast mode while coasting/springing (finger off screen), pace DOM/3D writes to ~46 FPS so 120Hz budget GPUs stay cool & fluid
      if (minCoastingFrameMs > 0 && !dragRef.current.active && now - lastPaintTs < minCoastingFrameMs) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      lastPaintTs = now;

      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      let isCompletelySettled = false;

      if (singleBook) {
        currentPosRef.current = 0;
        targetPosRef.current = 0;
        dragTargetPosRef.current = 0;
        velocityRef.current = 0;
        isCoastingRef.current = false;
        isCompletelySettled = true;
      } else if (dragRef.current.active) {
        const alpha = 1 - Math.exp(-dtSec * 46);
        currentPosRef.current += (dragTargetPosRef.current - currentPosRef.current) * alpha;
      } else if (isCoastingRef.current) {
        // High-momentum roulette fly-by coasting: smooth exponential viscous deceleration (mu = 2.55 s^-1)
        const mu = 2.55;
        const rem = targetPosRef.current - currentPosRef.current;
        if (Math.abs(rem) <= 0.62) {
          // Hand off seamlessly to critically-damped dock spring with matched velocity for crisp final lock-in
          isCoastingRef.current = false;
          velocityRef.current = rem * mu;
        } else {
          const stepFactor = 1 - Math.exp(-mu * dtSec);
          currentPosRef.current += rem * stepFactor;
          velocityRef.current = rem * mu;
        }
      } else {
        const omega = 13.8;
        const xDiff = currentPosRef.current - targetPosRef.current;
        if (Math.abs(xDiff) < 0.0006 && Math.abs(velocityRef.current) < 0.004) {
          currentPosRef.current = targetPosRef.current;
          velocityRef.current = 0;
          isCompletelySettled = true;
        } else {
          const expTerm = Math.exp(-omega * dtSec);
          const temp = (velocityRef.current + omega * xDiff) * dtSec;
          currentPosRef.current = targetPosRef.current + (xDiff + temp) * expTerm;
          velocityRef.current = (velocityRef.current - temp * omega) * expTerm;
        }
      }

      if (!singleBook) {
        if (Math.abs(currentPosRef.current - windowCenterRef.current) >= 1.0) {
          const nextWin = Math.round(currentPosRef.current);
          windowCenterRef.current = nextWin;
          setWindowCenter(nextWin);
        }

        const distFromActive = Math.abs(currentPosRef.current - activeWorldRef.current);
        const settledAtTarget =
          !dragRef.current.active &&
          !isCoastingRef.current &&
          Math.abs(currentPosRef.current - targetPosRef.current) < 0.08;
        const nearestWorld = Math.round(currentPosRef.current);

        if (
          nearestWorld !== activeWorldRef.current &&
          (distFromActive > 0.57 || settledAtTarget)
        ) {
          activeWorldRef.current = nearestWorld;
          if (now - lastTickAudioMsRef.current >= 34) {
            lastTickAudioMsRef.current = now;
            audioManager.playSpineTick();
          }
          setActiveWorld(nearestWorld);
          setIsQuickAddOpen(false);
        }
      }

      applyVisualTransforms();

      // Sleep at 0 FPS once completely settled at target; wake instantly on any touch, click, or wheel event!
      if (isCompletelySettled) {
        rafId = 0;
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const wakeLoop = () => {
      if (rafId === 0) {
        lastTs = performance.now();
        lastPaintTs = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    };
    wakeAnimRef.current = wakeLoop;

    applyVisualTransforms();
    wakeLoop();
    return () => {
      syncVisualsRef.current = null;
      wakeAnimRef.current = null;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [books.length, isMobile, isLowPowerUi, slotY, mobileBookScale, mobileWidthFactor]);

  const resolveTappedBookWorld = (
    targetEl: HTMLElement | null,
    clientX: number,
    clientY: number
  ): number | null => {
    const direct = targetEl?.closest<HTMLElement>('[data-vbook-world]');
    if (direct && direct.dataset.vbookWorld !== undefined) {
      const parsed = Number(direct.dataset.vbookWorld);
      if (Number.isFinite(parsed)) return parsed;
    }
    // Fallback bounding-box hit test across visible 3D radial books (handles angled 3D spine/cover edges)
    let bestWorld: number | null = null;
    let bestZ = -9999;
    for (const [wIdx, node] of virtualBooksRef.current) {
      if (node.root.style.visibility === 'hidden') continue;
      const r = node.root.getBoundingClientRect();
      if (
        clientX >= r.left - 6 &&
        clientX <= r.right + 6 &&
        clientY >= r.top - 6 &&
        clientY <= r.bottom + 6
      ) {
        if (node.lastZ > bestZ) {
          bestZ = node.lastZ;
          bestWorld = wIdx;
        }
      }
    }
    return bestWorld;
  };

  const computeSlidingReleaseVelocity = (
    samples: Array<{ t: number; pos: number }>,
    nowMs: number
  ): number => {
    if (samples.length < 2) return 0;
    const latest = samples[samples.length - 1];
    if (nowMs - latest.t > 85) return 0;
    let anchor = samples[0];
    for (let i = samples.length - 2; i >= 0; i--) {
      anchor = samples[i];
      if (latest.t - anchor.t >= 28 && latest.t - anchor.t <= 95) {
        break;
      }
    }
    const dtSec = Math.max(0.008, (latest.t - anchor.t) / 1000);
    return Math.max(-45, Math.min(45, (latest.pos - anchor.pos) / dtSec));
  };

  const beginScrubPointer = (
    e: PointerEvent<HTMLDivElement>,
    pxPerBook: number,
    source: SpectrumScrubSource
  ) => {
    if (books.length <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button') || targetEl?.closest('input')) return;

    const now = e.timeStamp;
    const downBookWorld =
      source === 'books' ? resolveTappedBookWorld(targetEl, e.clientX, e.clientY) : null;
    const startAnchor =
      source === 'cards' ? Math.round(currentPosRef.current) : Math.round(targetPosRef.current);

    isCoastingRef.current = false;
    velocityRef.current = 0;
    dragTargetPosRef.current = currentPosRef.current;

    dragRef.current = {
      active: true,
      captured: false,
      captureEl: e.currentTarget,
      source,
      anchorWorld: startAnchor,
      downBookWorld,
      pointerId: e.pointerId,
      startX: e.clientX,
      startPos: currentPosRef.current,
      lastX: e.clientX,
      lastTime: now,
      pxPerBook,
      movedPx: 0,
      samples: [{ t: now, pos: currentPosRef.current }]
    };
    wakeAnimRef.current?.();
  };

  const moveScrubPointer = (e: PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    st.movedPx = Math.max(st.movedPx, Math.abs(dx));

    // Defer pointer capture until actual drag begins so quick taps on 3D books fire cleanly!
    if (!st.captured && st.movedPx > 6 && st.captureEl) {
      st.captured = true;
      try {
        st.captureEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    const now = e.timeStamp;
    const rawPos = st.startPos - dx / st.pxPerBook;

    if (st.source === 'cards') {
      // Info cards: soft rubber-band clamp around anchorWorld so dragging never skips multiple cards!
      const rel = rawPos - st.anchorWorld;
      dragTargetPosRef.current = st.anchorWorld + Math.tanh(rel * 1.15) * 0.88;
    } else {
      dragTargetPosRef.current = rawPos;
    }

    st.samples.push({ t: now, pos: rawPos });
    if (st.samples.length > 8) st.samples.shift();
    st.lastX = e.clientX;
    st.lastTime = now;
    wakeAnimRef.current?.();
  };

  const endScrubPointer = (e: PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    st.active = false;
    st.pointerId = -1;
    wakeAnimRef.current?.();

    const now = e.timeStamp;
    const totalDx = e.clientX - st.startX;

    // 1. Quick tap (without dragging) on 3D Book Roulette or Radial Scrubber Wings
    if (st.movedPx <= 7 && books.length > 1) {
      if (st.source === 'books') {
        const tappedWorld =
          st.downBookWorld ??
          resolveTappedBookWorld(e.target as HTMLElement | null, e.clientX, e.clientY);
        if (tappedWorld !== null) {
          isCoastingRef.current = false;
          velocityRef.current = 0;
          targetPosRef.current = tappedWorld;
          return;
        }
      } else if (st.source === 'scroller') {
        const rect = e.currentTarget.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
        if (relX < 0.34) {
          isCoastingRef.current = false;
          velocityRef.current = 0;
          targetPosRef.current = Math.round(targetPosRef.current) - 1;
          return;
        }
        if (relX > 0.66) {
          isCoastingRef.current = false;
          velocityRef.current = 0;
          targetPosRef.current = Math.round(targetPosRef.current) + 1;
          return;
        }
      }
    }

    const vBooksPerSec = computeSlidingReleaseVelocity(st.samples, now);

    // 2. Stacked Info Cards: strictly advance at most 1 card (-1, 0, or +1) per flip!
    if (st.source === 'cards') {
      isCoastingRef.current = false;
      velocityRef.current = 0;
      let step = 0;
      if (totalDx <= -26 || (totalDx < -8 && vBooksPerSec >= 0.85)) {
        step = 1;
      } else if (totalDx >= 26 || (totalDx > 8 && vBooksPerSec <= -0.85)) {
        step = -1;
      }
      targetPosRef.current = st.anchorWorld + step;
      return;
    }

    // 3. 3D Book Roulette & Radial Scrubber: fly past multiple books when flicked hard/fast!
    const pxVel = vBooksPerSec * st.pxPerBook; // signed physical thumb speed in px/sec
    const absPxVel = Math.abs(pxVel);

    if (absPxVel < 380) {
      isCoastingRef.current = false;
      velocityRef.current = vBooksPerSec * 0.45;
      targetPosRef.current = Math.round(dragTargetPosRef.current + (pxVel / 380) * 0.35);
      return;
    }

    const excessPx = absPxVel - 320;
    const flyBooks = Math.min(24, excessPx / 160 + Math.pow(excessPx / 920, 1.85));
    const travelSteps = Math.sign(pxVel) * Math.max(1, Math.round(flyBooks));
    targetPosRef.current = Math.round(dragTargetPosRef.current) + travelSteps;
    isCoastingRef.current = true;
    velocityRef.current = (targetPosRef.current - currentPosRef.current) * 2.55;
  };

  const handleHorizontalWheel = (
    e: WheelEvent<HTMLDivElement>,
    source: SpectrumScrubSource
  ) => {
    if (books.length <= 1) return;
    const raw = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(raw) < 1) return;

    if (source === 'cards') {
      // Info cards: strictly step 1 card at a time even on fast wheel/trackpad swipes
      const now = e.timeStamp;
      if (now - lastCardWheelMsRef.current < 260 || Math.abs(raw) < 12) return;
      lastCardWheelMsRef.current = now;
      isCoastingRef.current = false;
      velocityRef.current = 0;
      targetPosRef.current = Math.round(targetPosRef.current) + (raw > 0 ? 1 : -1);
      wakeAnimRef.current?.();
      return;
    }

    const deltaBooks = Math.max(-3.5, Math.min(3.5, raw / 75));
    targetPosRef.current = Math.round((targetPosRef.current + deltaBooks) * 4) / 4;
    wakeAnimRef.current?.();
    if (wheelSnapTimerRef.current !== undefined) {
      window.clearTimeout(wheelSnapTimerRef.current);
    }
    wheelSnapTimerRef.current = window.setTimeout(() => {
      targetPosRef.current = Math.round(targetPosRef.current);
      wakeAnimRef.current?.();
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

  const cardBg = hig.cardBg;
  const cardBorder = hig.cardBorder;
  const primaryText = hig.labelPrimary;
  const secondaryText = hig.labelSecondary;
  const ringTrackColor = isLight ? 'rgba(92, 76, 58, 0.15)' : 'rgba(255, 248, 240, 0.14)';
  const solidDeckCardBg = isLight ? '#fcfaf6' : '#181411';
  const depthScrimColor = isLight ? 'rgba(214, 205, 192, 0.72)' : 'rgba(8, 6, 5, 0.66)';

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

  const emptyStats: BookReadingStatsSummary = {
    totalSeconds: 0,
    sessionCount: 0,
    longestSeconds: 0,
    avgSeconds: 0,
    daysMap: new Map<string, number>(),
    uniqueDaysCount: 0,
    lastPickedUpKey: null,
    sessions: []
  };

  return (
    <div
      ref={spectrumRootRef}
      style={{
        display: 'flex',
        flexDirection: 'column',
        paddingTop: stageTopPad,
        gap: booksToCardGap
      }}
    >
      {/* UPPER 3D RADIAL ROTATING BOOKCARDS STAGE (Open-air cornerless full-bleed stage — zero visible box or corner clipping!) */}
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center'
        }}
      >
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
              top: isMobile ? -(stageTopPad - (mobileBookScale < 0.72 ? 2 : 4)) : -6,
              zIndex: 30,
              width: isMobile ? (mobileBookScale < 0.72 ? 32 : isShortMobile ? 35 : 37) : 38,
              height: isMobile ? (mobileBookScale < 0.72 ? 32 : isShortMobile ? 35 : 37) : 38,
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
              width="100%"
              height="100%"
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
                fontSize: isShortMobile ? 12.5 : 13,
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

        {/* Full-bleed open-air 3D book stage with oversized vertical buffer (-40px top / -50px bottom)
            so the horizontal edge-fade mask gently fades side books WITHOUT ever creating visible box corners! */}
        <div
          data-spectrum-books-outer="1"
          style={{
            position: 'relative',
            width: isMobile ? 'calc(100% + 32px)' : 'calc(100% + 80px)',
            marginLeft: isMobile ? -16 : -40,
            marginRight: isMobile ? -16 : -40,
            height: bookStageH,
            overflow: 'visible'
          }}
        >
          <div
            data-spectrum-books-fade="1"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: -40,
              bottom: -50,
              pointerEvents: 'none',
              WebkitMaskImage:
                'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.08) 3%, rgba(0,0,0,0.46) 10%, rgba(0,0,0,0.85) 17%, #000 23%, #000 77%, rgba(0,0,0,0.85) 83%, rgba(0,0,0,0.46) 90%, rgba(0,0,0,0.08) 97%, transparent 100%)',
              maskImage:
                'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.08) 3%, rgba(0,0,0,0.46) 10%, rgba(0,0,0,0.85) 17%, #000 23%, #000 77%, rgba(0,0,0,0.85) 83%, rgba(0,0,0,0.46) 90%, rgba(0,0,0,0.08) 97%, transparent 100%)'
            }}
          >
            <div
              data-spectrum-books-stage="1"
              onPointerDown={(e) => beginScrubPointer(e, isMobile ? 54 : 64, 'books')}
              onPointerMove={moveScrubPointer}
              onPointerUp={endScrubPointer}
              onPointerCancel={endScrubPointer}
              onWheel={(e) => handleHorizontalWheel(e, 'books')}
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: 40,
                bottom: 50,
                pointerEvents: 'auto',
                perspective: 960,
                perspectiveOrigin: '50% 48%',
                touchAction: 'none',
                cursor: books.length > 1 ? 'grab' : 'default',
                userSelect: 'none'
              }}
            >
            <div
              data-spectrum-gpu="1"
              style={{
                position: 'absolute',
                inset: 0,
                transformStyle: 'preserve-3d'
              }}
            >
              {virtualBookWorldIndices.map((worldIdx) => {
                const bIdx = modIndex(worldIdx, Math.max(1, books.length));
                const slotBook = books[bIdx];
                if (!slotBook) return null;
                const T = bookSpineThicknesses[bIdx] || 24;
                const pageBlockW = Math.max(12, T - 2);
                const bg = slotBook.extractedColor || slotBook.color || '#3d3028';
                const foil = getFoilColors(bg, slotBook.foilStyle || 'auto');

                return (
                  <div
                    key={`vbook-${worldIdx}`}
                    data-vbook-world={worldIdx}
                    ref={(el) => {
                      if (el) {
                        const prev = virtualBooksRef.current.get(worldIdx);
                        if (!prev || prev.root !== el) {
                          virtualBooksRef.current.set(worldIdx, {
                            root: el,
                            sheen: el.querySelector<HTMLDivElement>('[data-vbook-sheen="1"]'),
                            lastZ: -1
                          });
                        }
                      } else {
                        virtualBooksRef.current.delete(worldIdx);
                      }
                    }}
                    onClick={() => {
                      if (dragRef.current.movedPx > 7) return;
                      if (books.length <= 1) return;
                      isCoastingRef.current = false;
                      velocityRef.current = 0;
                      targetPosRef.current = worldIdx;
                      wakeAnimRef.current?.();
                    }}
                    style={{
                      position: 'absolute',
                      top: '50%',
                      left: '50%',
                      width: coverW,
                      height: coverH,
                      marginLeft: -coverW / 2,
                      marginTop: -coverH / 2,
                      transformStyle: 'preserve-3d',
                      cursor: books.length > 1 ? 'pointer' : 'default',
                      willChange: 'transform'
                    }}
                  >
                    {/* 1. Back Cover Face */}
                    <div
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: coverW,
                        height: coverH,
                        borderRadius: '7px 2.5px 2.5px 7px',
                        transform: `translateZ(${-T / 2}px) rotateY(180deg)`,
                        backfaceVisibility: 'hidden',
                        WebkitBackfaceVisibility: 'hidden',
                        background: bg
                      }}
                    />

                    {/* 2. Right Cream Paper Page-Block Face */}
                    <div
                      style={{
                        position: 'absolute',
                        top: 2,
                        left: coverW - pageBlockW / 2 - 1,
                        width: pageBlockW,
                        height: coverH - 4,
                        transform: 'rotateY(90deg)',
                        backfaceVisibility: 'hidden',
                        WebkitBackfaceVisibility: 'hidden',
                        background:
                          'repeating-linear-gradient(90deg, #efe7d6 0px, #efe7d6 1.5px, #dfd4be 1.5px, #dfd4be 2.6px)'
                      }}
                    />

                    {/* 3. Left 3D Spine Face (Visible on ALL non-center books!) */}
                    <div
                      data-vbook-spine="1"
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: -T / 2,
                        width: T,
                        height: coverH,
                        borderRadius: 2.5,
                        transform: 'rotateY(-90deg)',
                        backfaceVisibility: 'hidden',
                        WebkitBackfaceVisibility: 'hidden',
                        background: slotBook.spineUrl
                          ? `url(${slotBook.spineUrl}) center / 100% 100% no-repeat`
                          : `linear-gradient(90deg, rgba(0,0,0,0.34) 0%, rgba(255,255,255,0.18) 24%, rgba(255,255,255,0.04) 54%, rgba(0,0,0,0.38) 100%), ${bg}`,
                        border: `1px solid ${foil.border}`,
                        boxShadow: '0 8px 18px rgba(0, 0, 0, 0.28)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden'
                      }}
                    >
                      {!slotBook.spineUrl && (
                        <>
                          <span
                            aria-hidden="true"
                            style={{
                              position: 'absolute',
                              top: 6,
                              left: 3,
                              right: 3,
                              height: 1,
                              background: foil.text,
                              opacity: 0.34
                            }}
                          />
                          <span
                            style={{
                              writingMode: 'vertical-rl',
                              textOrientation: 'mixed',
                              color: foil.text,
                              fontWeight: 700,
                              fontSize: isMobile ? Math.max(7.5, Math.round(9 * mobileBookScale * 10) / 10) : 10,
                              letterSpacing: '0.05em',
                              maxHeight: Math.max(36, coverH - 18),
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              textShadow: '0 1px 2px rgba(0, 0, 0, 0.38)'
                            }}
                          >
                            {slotBook.title.split(':')[0].toUpperCase()}
                          </span>
                          <span
                            aria-hidden="true"
                            style={{
                              position: 'absolute',
                              bottom: 6,
                              left: 3,
                              right: 3,
                              height: 1,
                              background: foil.text,
                              opacity: 0.34
                            }}
                          />
                        </>
                      )}
                    </div>

                    {/* 4. Front Cover Face (W x H at +T/2) */}
                    <div
                      data-vbook-cover="1"
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: coverW,
                        height: coverH,
                        borderRadius: '2.5px 7px 7px 2.5px',
                        transform: `translateZ(${T / 2}px)`,
                        backfaceVisibility: 'hidden',
                        WebkitBackfaceVisibility: 'hidden',
                        overflow: 'hidden',
                        border: `1px solid ${foil.border}`,
                        boxShadow: '0 10px 22px rgba(0, 0, 0, 0.34)',
                        background: bg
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
                          width: 6,
                          background:
                            'linear-gradient(90deg, rgba(0,0,0,0.42) 0%, rgba(255,255,255,0.20) 55%, transparent 100%)'
                        }}
                      />
                      <div
                        data-vbook-sheen="1"
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          inset: 0,
                          background:
                            'linear-gradient(115deg, rgba(255,255,255,0.26) 0%, transparent 48%, rgba(0,0,0,0.24) 100%)',
                          opacity: 0.16,
                          pointerEvents: 'none'
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            </div>
          </div>
        </div>
      </div>

      {/* LOWER 3D BIDIRECTIONAL SHUFFLE-TO-BACK INFORMATION CARDS (Full previous-iteration card size while books adapt to aspect ratio!) */}
      <div
        ref={cardDeckRef}
        data-spectrum-card-deck="1"
        data-spectrum-gpu="1"
        onPointerDown={(e) => beginScrubPointer(e, isMobile ? 76 : 92, 'cards')}
        onPointerMove={moveScrubPointer}
        onPointerUp={endScrubPointer}
        onPointerCancel={endScrubPointer}
        onWheel={(e) => handleHorizontalWheel(e, 'cards')}
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: isMobile ? undefined : 516,
          margin: isMobile ? undefined : '0 auto',
          touchAction: 'none',
          paddingBottom: 4
        }}
      >
        {virtualCardWorldIndices.map((worldIdx) => {
          const bIdx = modIndex(worldIdx, Math.max(1, books.length));
          const cardBook = books[bIdx];
          if (!cardBook) return null;
          const cardStats =
            (cardBook.id !== undefined && statsByBookId.get(cardBook.id)) || emptyStats;
          const cardSavedCount =
            cardBook.id !== undefined ? entriesByBook.get(cardBook.id)?.length || 0 : 0;
          const cardTotalPages = Math.max(1, cardBook.pageCount || 300);
          const cardStatus = cardBook.readingStatus || 'unread';
          const cardCurPage =
            cardBook.currentPage ?? (cardStatus === 'finished' ? cardTotalPages : 0);
          const isSizerCard =
            books.length <= 1 ? worldIdx === 0 : worldIdx === windowCenter;
          const isActiveCard = worldIdx === activeWorld;

          return (
            <div
              key={`vcard-${worldIdx}`}
              data-vcard-world={worldIdx}
              ref={(el) => {
                if (el) {
                  const prev = virtualCardsRef.current.get(worldIdx);
                  if (!prev || prev.slot !== el) {
                    virtualCardsRef.current.set(worldIdx, {
                      slot: el,
                      body: el.querySelector<HTMLDivElement>('[data-card-body="1"]'),
                      content: el.querySelector<HTMLDivElement>('[data-card-content="1"]'),
                      scrim: el.querySelector<HTMLDivElement>('[data-card-scrim="1"]'),
                      lastZ: -1
                    });
                  }
                } else {
                  virtualCardsRef.current.delete(worldIdx);
                }
              }}
              style={{
                position: isSizerCard ? 'relative' : 'absolute',
                top: 0,
                left: 0,
                right: 0,
                isolation: 'isolate'
              }}
            >
              <div
                data-card-body="1"
                style={{
                  width: '100%',
                  background: solidDeckCardBg,
                  border: isLight
                    ? '1px solid rgba(60, 46, 32, 0.11)'
                    : '1px solid rgba(255, 248, 240, 0.11)',
                  borderRadius: 22,
                  padding: isMobile
                    ? `${(10 - 3 * layoutMetrics.cardCompactT).toFixed(1)}px 12px`
                    : '15px 20px',
                  boxShadow: isLight
                    ? '0 14px 32px rgba(44, 32, 20, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.92)'
                    : '0 16px 34px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 252, 246, 0.09)',
                  transformOrigin: '50% 52%',
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  willChange: 'transform',
                  overflow: 'hidden',
                  boxSizing: 'border-box',
                  position: 'relative'
                }}
              >
                <div
                  data-card-scrim="1"
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: 22,
                    background: depthScrimColor,
                    opacity: 0,
                    pointerEvents: 'none',
                    zIndex: 25
                  }}
                />
                <div
                  data-card-content="1"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: isMobile
                      ? Number((6.2 - 2.3 * layoutMetrics.cardCompactT).toFixed(2))
                      : 9.5,
                    position: 'relative',
                    zIndex: 10
                  }}
                >
                  <SpectrumBookInfoCardContent
                    book={cardBook}
                    stats={cardStats}
                    savedEntriesCount={cardSavedCount}
                    last14Days={last14Days}
                    curBookPage={cardCurPage}
                    isQuickAddOpen={isActiveCard && isQuickAddOpen}
                    onToggleQuickAdd={setIsQuickAddOpen}
                    isLight={isLight}
                    isMobile={isMobile}
                    compactT={layoutMetrics.cardCompactT}
                    isFestive={isFestive}
                    hig={hig}
                    onInspectOnShelf={onInspectOnShelf}
                    onOpenBookReader={onOpenBookReader}
                    onStartBookTimer={onStartBookTimer}
                    onAddManualReadingTime={onAddManualReadingTime}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* BOTTOM ROUNDED-CORNER CONCENTRIC RADIAL SCRUBBER */}
      {bottomDockHost &&
        createPortal(
          <div
            ref={scrollerDockRef}
            data-spectrum-scroller-dock="1"
            onPointerDown={(e) => beginScrubPointer(e, 30, 'scroller')}
            onPointerMove={moveScrubPointer}
            onPointerUp={endScrubPointer}
            onPointerCancel={endScrubPointer}
            onWheel={(e) => handleHorizontalWheel(e, 'scroller')}
            style={{
              position: 'absolute',
              left: '50%',
              bottom: bottomControlInset,
              transform: isMobile ? 'translateX(-50%)' : 'translateX(-50%) scale(1.16)',
              transformOrigin: '50% 100%',
              width: 226,
              maxWidth: isMobile ? 'calc(100% - 154px)' : undefined,
              height: 58,
              touchAction: 'none',
              cursor: books.length > 1 ? 'ew-resize' : 'default',
              userSelect: 'none',
              zIndex: 40,
              filter: isLowPowerUi
                ? undefined
                : isLight
                ? 'drop-shadow(0 8px 18px rgba(44, 32, 20, 0.12))'
                : 'drop-shadow(0 10px 22px rgba(0, 0, 0, 0.46))'
            }}
          >
            {/* True Optical Liquid Glass Backdrop Clipped to the Flat-Ended Radial Sector */}
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                background: 'var(--lg-gloss-pill)',
                backdropFilter: 'var(--lg-backdrop-strong)',
                WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                clipPath: `path('${RADIAL_SECTOR_PATH}')`,
                WebkitClipPath: `path('${RADIAL_SECTOR_PATH}')`,
                pointerEvents: 'none'
              }}
            />

            <svg
              data-spectrum-radial-svg="1"
              data-spectrum-gpu="1"
              width="100%"
              height="100%"
              viewBox="0 0 226 58"
              style={{ display: 'block', position: 'relative', zIndex: 2 }}
            >
              <defs>
                <clipPath id="spectrum-radial-ticks-clip">
                  <path d={RADIAL_INNER_CLIP_PATH} />
                </clipPath>
              </defs>

              {/* Flat-Ended Radial Sector Contour & Top Specular Fresnel Rim */}
              <path
                data-radial-sector-border="1"
                d={RADIAL_SECTOR_PATH}
                fill={isLight ? 'rgba(255, 252, 247, 0.22)' : 'rgba(28, 23, 19, 0.24)'}
                stroke={isLight ? 'rgba(38, 30, 22, 0.12)' : 'rgba(255, 250, 242, 0.18)'}
                strokeWidth="1"
                strokeLinejoin="round"
              />
              <path
                d={RADIAL_RIM_PATH}
                fill="none"
                stroke={isLight ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 252, 245, 0.25)'}
                strokeWidth="1"
                strokeLinecap="round"
              />

              {/* Strictly Contained Concentric Radial Ticks (Never touch or overlap any border!) */}
              <g data-radial-ticks-group="1" clipPath="url(#spectrum-radial-ticks-clip)">
                {RADIAL_TICK_SLOTS.map((slot, idx) => (
                  <line
                    key={slot}
                    ref={(el) => {
                      radialTickLinesRef.current[idx] = el;
                    }}
                    strokeLinecap="round"
                  />
                ))}
              </g>

              {/* Contained Center Apex Indicator Needle (5.5px clear margin inside top & bottom arcs!) */}
              <line
                data-radial-apex-needle="1"
                x1="113"
                y1="11.5"
                x2="113"
                y2="32.5"
                stroke={hig.accentPrimary}
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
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
  isLowPowerUi = false,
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
  isLowPowerUi?: boolean;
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
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 390,
    h: typeof window !== 'undefined' ? window.innerHeight : 844
  }));
  const lastScrollTopRef = useRef(0);
  const isCompactRef = useRef(false);

  useLayoutEffect(() => {
    if (!bottomDockHost) return;
    const syncSize = () => {
      const rect = bottomDockHost.getBoundingClientRect();
      if (rect.width > 50 && rect.height > 50) {
        const w = Math.round(rect.width);
        const h = Math.round(rect.height);
        setViewportSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(bottomDockHost);
    return () => ro.disconnect();
  }, [bottomDockHost]);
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
  const isSpectrumLocked = subView === 'spectrum';
  const isShortSpectrumViewport =
    isMobile && (viewportSize.h < 790 || viewportSize.h / Math.max(1, viewportSize.w) < 1.98);

  useLayoutEffect(() => {
    if (subView === 'spectrum') {
      if (scrollContainerRef.current && scrollContainerRef.current.scrollTop !== 0) {
        scrollContainerRef.current.scrollTop = 0;
      }
      if (isCompactRef.current) {
        isCompactRef.current = false;
        onScrollCompactChange?.(false);
      }
      lastScrollTopRef.current = 0;
    }
  }, [subView, onScrollCompactChange]);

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
        ref={scrollContainerRef}
        className="seamless-glass-scroll hig-tab-page"
        onScroll={isSpectrumLocked ? undefined : handleContentScroll}
        style={{
          position: 'absolute',
          inset: 0,
          backgroundColor: pageBaseColor,
          overflowY: isSpectrumLocked ? 'hidden' : 'auto',
          overflowX: 'hidden',
          overscrollBehaviorY: isSpectrumLocked ? 'none' : undefined,
          WebkitOverflowScrolling: isSpectrumLocked ? undefined : 'touch',
          paddingTop: isMobile
            ? isSpectrumLocked
              ? 'calc(env(safe-area-inset-top, 0px) + 64px)'
              : 'calc(env(safe-area-inset-top, 0px) + 65px)'
            : isSpectrumLocked
            ? 72
            : 80,
          paddingBottom: isSpectrumLocked
            ? 0
            : isMobile
            ? 'calc(env(safe-area-inset-bottom, 16px) + var(--kb-inset, 0px) + 92px)'
            : 64,
          paddingLeft: isMobile
            ? 'max(16px, calc(env(safe-area-inset-left, 0px) + 16px))'
            : 40,
          paddingRight: isMobile
            ? 'max(16px, calc(env(safe-area-inset-right, 0px) + 16px))'
            : 40,
          boxSizing: 'border-box',
          touchAction: isSpectrumLocked ? 'none' : 'pan-y'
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
            marginBottom: isSpectrumLocked
              ? isMobile
                ? isShortSpectrumViewport
                  ? 5
                  : 7
                : 10
              : isMobile
              ? 10
              : 14
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <h1
              style={{
                margin: 0,
                fontSize: isMobile ? (isSpectrumLocked && isShortSpectrumViewport ? 23 : 25) : 32,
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
            marginBottom: isSpectrumLocked ? (isMobile ? 3 : 8) : isMobile ? 15 : 20
          }}
        >
          {/* Apple iOS Segmented Control */}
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
              minHeight: isSpectrumLocked && isShortSpectrumViewport ? 38 : 41,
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
                    minHeight: isSpectrumLocked && isShortSpectrumViewport ? 33 : 35,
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
                  className="hig-card-press hig-cv-card"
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
                          boxShadow: isLowPowerUi
                            ? `0 6px 14px rgba(0,0,0,0.32), ${Math.min(8, pageEdgePx)}px 2px 0 #f2e9d8`
                            : `-5px 10px 20px rgba(0,0,0,0.38), ${pageEdgePx}px 3px 0 #f2e9d8, ${pageEdgePx + 1}px 4px 9px rgba(0,0,0,0.28)`,
                          transform: isLowPowerUi ? undefined : 'perspective(800px) rotateY(-13deg)',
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
                    {(() => {
                      const { statusKey, statusLabel, isFavorite } = resolveBookDisplayStatus(book);
                      const unratedColor = isLight
                        ? 'rgba(60, 46, 32, 0.18)'
                        : 'rgba(255, 248, 240, 0.18)';
                      return (
                        <div
                          style={{
                            minHeight: 20,
                            fontSize: 11,
                            display: 'flex',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 5,
                            marginBottom: 11
                          }}
                        >
                          <span
                            style={{
                              fontWeight: 600,
                              padding: '2px 7px',
                              borderRadius: 999,
                              background:
                                statusKey === 'reading'
                                  ? hig.accentPrimarySoft
                                  : statusKey === 'finished'
                                  ? isLight
                                    ? 'rgba(184, 125, 42, 0.14)'
                                    : 'rgba(224, 168, 88, 0.16)'
                                  : hig.subtleFill,
                              border:
                                statusKey === 'reading' ? hig.accentPrimaryBorder : cardBorder,
                              color:
                                statusKey === 'finished'
                                  ? hig.accentWarm
                                  : statusKey === 'reading'
                                  ? hig.accentPrimaryText
                                  : secondaryText,
                              lineHeight: 1.15,
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {statusLabel}
                          </span>
                          <HigStarRatingDisplay
                            rating={book.rating || 0}
                            size={11.5}
                            gap={1}
                            filledColor={hig.accentWarm}
                            emptyColor={unratedColor}
                          />
                          {isFavorite && (
                            <span
                              style={{ color: '#e86f8c', fontSize: 12.5, lineHeight: 1 }}
                              title="Favorite"
                            >
                              ♥
                            </span>
                          )}
                        </div>
                      );
                    })()}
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
            viewportWidth={viewportSize.w}
            viewportHeight={viewportSize.h}
            isFestive={isFestive}
            isLowPowerUi={isLowPowerUi}
            hig={hig}
            bottomDockHost={bottomDockHost}
            segBarRef={segBarRef}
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
                      className="hig-cv-saved-card"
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
