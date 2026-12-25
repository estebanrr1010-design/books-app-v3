import React, { useMemo, useState } from 'react';
import type { SavedBook } from '../db';
import { getInstantCoverSrc } from '../books/bookUtils';
import {
  formatLocalDateKey,
  shiftLocalDateKey,
  type BookReminderRule,
  type BookReminderScheduleType
} from '../notifications/notificationManager';
import {
  HigCloseButton,
  HigSwitch,
  IconBell,
  IconTrash
} from './HigPrimitives';

export interface BookReminderDraft {
  id?: string;
  bookId: number;
  enabled: boolean;
  scheduleType: BookReminderScheduleType;
  time: string;
  daysOfWeek: number[];
  onceDateKey?: string;
  note?: string;
  skipIfReadToday: boolean;
}

interface BookReminderModalProps {
  isOpen: boolean;
  isLight: boolean;
  isMobile: boolean;
  uiPillBorder: string;
  books: SavedBook[];
  initialBook: SavedBook | null;
  existingRule: BookReminderRule | null;
  isBusy: boolean;
  statusMessage?: string;
  onClose: () => void;
  onSave: (draft: BookReminderDraft) => void | Promise<void>;
  onDelete?: (ruleId: string) => void;
  onTestPush?: (target: { bookId: number; bookTitle: string; note?: string }) => void | Promise<void>;
}

const WEEKDAY_PILLS: Array<{ day: number; short: string; label: string }> = [
  { day: 1, short: 'M', label: 'Monday' },
  { day: 2, short: 'T', label: 'Tuesday' },
  { day: 3, short: 'W', label: 'Wednesday' },
  { day: 4, short: 'T', label: 'Thursday' },
  { day: 5, short: 'F', label: 'Friday' },
  { day: 6, short: 'S', label: 'Saturday' },
  { day: 0, short: 'S', label: 'Sunday' }
];

function getNextWeekendSaturdayKey(todayKey: string): string {
  const [y, m, d] = todayKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
  const dow = dt.getDay(); // 0=Sun..6=Sat
  const delta = dow === 6 ? 0 : (6 - dow + 7) % 7;
  return shiftLocalDateKey(todayKey, delta);
}

function getSuggestedTimeForToday(): string {
  const now = new Date();
  const nextHour = now.getHours() + 1;
  if (nextHour >= 8 && nextHour <= 22) {
    return `${String(nextHour).padStart(2, '0')}:00`;
  }
  return '20:30';
}

export function BookReminderModal({
  isOpen,
  isLight,
  isMobile,
  uiPillBorder,
  books,
  initialBook,
  existingRule,
  isBusy,
  statusMessage,
  onClose,
  onSave,
  onDelete,
  onTestPush
}: BookReminderModalProps) {
  if (!isOpen) return null;

  return (
    <BookReminderModalInner
      key={`${existingRule?.id || 'new'}-${initialBook?.id || 'pick'}`}
      isLight={isLight}
      isMobile={isMobile}
      uiPillBorder={uiPillBorder}
      books={books}
      initialBook={initialBook}
      existingRule={existingRule}
      isBusy={isBusy}
      statusMessage={statusMessage}
      onClose={onClose}
      onSave={onSave}
      onDelete={onDelete}
      onTestPush={onTestPush}
    />
  );
}

function BookReminderModalInner({
  isLight,
  isMobile,
  uiPillBorder,
  books,
  initialBook,
  existingRule,
  isBusy,
  statusMessage,
  onClose,
  onSave,
  onDelete,
  onTestPush
}: Omit<BookReminderModalProps, 'isOpen'>) {
  const [todayKey] = useState(() => formatLocalDateKey(Date.now()));
  const tomorrowKey = useMemo(() => shiftLocalDateKey(todayKey, 1), [todayKey]);
  const weekendKey = useMemo(() => getNextWeekendSaturdayKey(todayKey), [todayKey]);

  const sortedBooks = useMemo(() => {
    const valid = books.filter((b): b is SavedBook & { id: number } => typeof b.id === 'number');
    return [...valid].sort((a, b) => {
      const rank = (st?: string) => (st === 'reading' ? 0 : st === 'unread' ? 1 : st === 'finished' ? 3 : 2);
      const rDiff = rank(a.readingStatus) - rank(b.readingStatus);
      if (rDiff !== 0) return rDiff;
      return (a.title || '').localeCompare(b.title || '');
    });
  }, [books]);

  const defaultBookId =
    existingRule?.bookId ?? initialBook?.id ?? sortedBooks[0]?.id ?? 0;

  const [selectedBookId, setSelectedBookId] = useState<number>(defaultBookId);
  const [scheduleType, setScheduleType] = useState<BookReminderScheduleType>(
    existingRule?.scheduleType ?? 'recurring'
  );
  const [time, setTime] = useState<string>(existingRule?.time ?? getSuggestedTimeForToday());
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>(
    existingRule?.daysOfWeek && existingRule.daysOfWeek.length > 0
      ? existingRule.daysOfWeek
      : [0, 1, 2, 3, 4, 5, 6]
  );
  const [onceDateKey, setOnceDateKey] = useState<string>(
    existingRule?.onceDateKey && existingRule.onceDateKey >= todayKey
      ? existingRule.onceDateKey
      : todayKey
  );
  const [note, setNote] = useState<string>(existingRule?.note ?? '');
  const [skipIfReadToday, setSkipIfReadToday] = useState<boolean>(
    existingRule ? existingRule.skipIfReadToday !== false : true
  );

  const selectedBook = useMemo(
    () => sortedBooks.find((b) => b.id === selectedBookId) ?? initialBook ?? null,
    [sortedBooks, selectedBookId, initialBook]
  );

  const isLockedSingleBook = Boolean(initialBook?.id || existingRule?.id);
  const isSelectedBookFinished = selectedBook?.readingStatus === 'finished';

  const handleToggleDay = (day: number) => {
    setDaysOfWeek((prev) => {
      if (prev.includes(day)) {
        if (prev.length <= 1) return prev; // Always keep at least 1 day selected
        return prev.filter((d) => d !== day);
      }
      return [...prev, day].sort();
    });
  };

  const isEveryDay = daysOfWeek.length === 7;
  const isWeekdays =
    daysOfWeek.length === 5 && [1, 2, 3, 4, 5].every((d) => daysOfWeek.includes(d));
  const isWeekends =
    daysOfWeek.length === 2 && daysOfWeek.includes(0) && daysOfWeek.includes(6);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBookId) return;
    void onSave({
      ...(existingRule?.id ? { id: existingRule.id } : {}),
      bookId: selectedBookId,
      enabled: true,
      scheduleType,
      time: time || '20:30',
      daysOfWeek: daysOfWeek.length > 0 ? daysOfWeek : [0, 1, 2, 3, 4, 5, 6],
      ...(scheduleType === 'once' ? { onceDateKey: onceDateKey || todayKey } : {}),
      note: note.trim(),
      skipIfReadToday
    });
  };

  const previewTitle = selectedBook?.title || 'Book Title';
  const previewBody = note.trim() || 'Time for your reading session.';

  return (
    <div
      className="hig-backdrop-enter"
      onClick={onClose}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 250,
        background: 'var(--lg-scrim)',
        backdropFilter: 'var(--lg-backdrop)',
        WebkitBackdropFilter: 'var(--lg-backdrop)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(env(safe-area-inset-top, 0px) + 14px) 14px calc(env(safe-area-inset-bottom, 0px) + 14px)'
      }}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="lg-materialize"
        style={{
          width: '100%',
          maxWidth: 362,
          maxHeight:
            'calc(var(--app-height, 100dvh) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 28px)',
          overflow: 'hidden',
          background: 'var(--lg-sheet-surface)',
          border: uiPillBorder,
          borderRadius: 24,
          boxShadow: 'var(--lg-shadow-float)',
          color: 'var(--lg-label)',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Pinned Non-Scrolling Modal Header (never clips or scrolls under top border!) */}
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: isMobile ? '15px 16px 11px' : '17px 20px 12px',
            borderBottom: '1px solid rgba(var(--lg-ink), 0.07)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <span
              style={{
                width: 28,
                height: 28,
                borderRadius: '50%',
                background: 'rgba(132, 169, 140, 0.22)',
                border: '1px solid rgba(164, 206, 173, 0.44)',
                color: 'var(--lg-accent-label)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <IconBell size={14} />
            </span>
            <span
              style={{
                fontSize: 17,
                fontWeight: 600,
                letterSpacing: '-0.015em',
                color: 'var(--lg-label)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              {existingRule ? 'Edit Book Reminder' : 'Remind to Read'}
            </span>
          </div>
          <HigCloseButton onClick={onClose} isLight={isLight} />
        </div>

        {/* Scrollable Inner Sheet Body (every card has flexShrink: 0 so Flexbox never crushes rows) */}
        <div
          className="seamless-glass-scroll"
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            WebkitOverflowScrolling: 'touch',
            padding: isMobile ? '12px 16px 16px' : '14px 20px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10
          }}
        >
          {/* Book Preview or Picker */}
          {isLockedSingleBook && selectedBook ? (
            <div
              style={{
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                gap: 11,
                padding: '9px 11px',
                borderRadius: 14,
                background: 'rgba(var(--lg-ink), 0.05)',
                border: '1px solid rgba(var(--lg-ink), 0.10)'
              }}
            >
              <div
                style={{
                  width: 26,
                  height: 38,
                  borderRadius: 5,
                  overflow: 'hidden',
                  flexShrink: 0,
                  background: selectedBook.extractedColor || selectedBook.color || '#6e4f35',
                  border: '1px solid rgba(var(--lg-ink), 0.18)'
                }}
              >
                {(getInstantCoverSrc(selectedBook) || selectedBook.coverUrl) && (
                  <img
                    src={getInstantCoverSrc(selectedBook) || selectedBook.coverUrl}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 14,
                    fontWeight: 600,
                    color: 'var(--lg-label)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}
                >
                  {selectedBook.title}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--lg-label-2)',
                    marginTop: 1,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}
                >
                  {selectedBook.author}
                </div>
              </div>
              {isSelectedBookFinished && (
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 600,
                    padding: '2px 7px',
                    borderRadius: 999,
                    background: 'rgba(227, 168, 97, 0.18)',
                    color: 'var(--lg-warm-label)',
                    flexShrink: 0
                  }}
                >
                  Finished
                </span>
              )}
            </div>
          ) : (
            <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
              <label
                htmlFor="book-reminder-select"
                style={{ fontSize: 12, fontWeight: 600, color: 'var(--lg-label-2)' }}
              >
                Book
              </label>
              <select
                id="book-reminder-select"
                value={selectedBookId}
                onChange={(e) => setSelectedBookId(Number(e.target.value))}
                style={{
                  width: '100%',
                  maxWidth: '100%',
                  boxSizing: 'border-box',
                  minHeight: 42,
                  padding: '0 11px',
                  borderRadius: 12,
                  border: '1px solid rgba(var(--lg-ink), 0.16)',
                  background: 'rgba(var(--lg-ink), 0.06)',
                  color: 'var(--lg-label)',
                  fontSize: 14,
                  fontWeight: 500,
                  fontFamily: 'inherit',
                  colorScheme: isLight ? 'light' : 'dark'
                }}
              >
                {sortedBooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                    {b.author ? ` — ${b.author}` : ''}
                    {b.readingStatus === 'finished' ? ' (Finished)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isSelectedBookFinished && (
            <div
              style={{
                flexShrink: 0,
                fontSize: 11.5,
                lineHeight: 1.35,
                padding: '8px 11px',
                borderRadius: 11,
                background: 'rgba(227, 168, 97, 0.12)',
                border: '1px solid rgba(227, 168, 97, 0.28)',
                color: 'var(--lg-warm-label)'
              }}
            >
              This book is marked Finished. Reminders stay paused unless its status changes back to Reading or To Read.
            </div>
          )}

          {/* Segmented Control: Repeat vs One-Time (120fps GPU sliding thumb) */}
          <div
            role="tablist"
            aria-label="Reminder schedule type"
            style={{
              position: 'relative',
              flexShrink: 0,
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              padding: 4,
              borderRadius: 13,
              background: 'rgba(var(--lg-ink), 0.06)',
              border: '1px solid rgba(var(--lg-ink), 0.10)'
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
                borderRadius: 9,
                background: 'var(--lg-selected-solid)',
                border: '1px solid rgba(var(--lg-ink), 0.16)',
                boxShadow: '0 1px 4px rgba(0, 0, 0, 0.12)',
                transform:
                  scheduleType === 'once'
                    ? 'translate3d(100%, 0, 0)'
                    : 'translate3d(0%, 0, 0)',
                transition: 'transform 0.25s var(--lg-spring)',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                pointerEvents: 'none'
              }}
            />
            {(
              [
                { id: 'recurring', label: 'Repeat' },
                { id: 'once', label: 'One-Time' }
              ] as Array<{ id: BookReminderScheduleType; label: string }>
            ).map((tab) => {
              const active = scheduleType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setScheduleType(tab.id)}
                  style={{
                    position: 'relative',
                    zIndex: 1,
                    minHeight: 35,
                    borderRadius: 9,
                    border: 'none',
                    background: 'transparent',
                    color: active ? 'var(--lg-label)' : 'var(--lg-label-2)',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    transition: 'color 0.18s ease'
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Schedule Configuration Card */}
          <div
            style={{
              flexShrink: 0,
              background: 'rgba(var(--lg-ink), 0.045)',
              border: '1px solid rgba(var(--lg-ink), 0.10)',
              borderRadius: 14,
              padding: '10px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 9
            }}
          >
            {scheduleType === 'recurring' ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--lg-label-2)' }}>
                    Days
                  </span>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {[
                      { label: 'Daily', active: isEveryDay, days: [0, 1, 2, 3, 4, 5, 6] },
                      { label: 'Weekdays', active: isWeekdays, days: [1, 2, 3, 4, 5] },
                      { label: 'Weekend', active: isWeekends, days: [0, 6] }
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setDaysOfWeek(preset.days)}
                        className="hig-press"
                        style={{
                          minHeight: 28,
                          padding: '0 8px',
                          borderRadius: 999,
                          border: preset.active
                            ? '1px solid rgba(132, 169, 140, 0.48)'
                            : '1px solid rgba(var(--lg-ink), 0.14)',
                          background: preset.active
                            ? 'rgba(132, 169, 140, 0.22)'
                            : 'rgba(var(--lg-ink), 0.05)',
                          color: preset.active ? 'var(--lg-accent-label)' : 'var(--lg-label-2)',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                    gap: 5
                  }}
                >
                  {WEEKDAY_PILLS.map((d) => {
                    const selected = daysOfWeek.includes(d.day);
                    return (
                      <button
                        key={d.day}
                        type="button"
                        aria-label={d.label}
                        aria-pressed={selected}
                        onClick={() => handleToggleDay(d.day)}
                        className="hig-press"
                        style={{
                          height: 38,
                          minWidth: 0,
                          borderRadius: 10,
                          border: selected
                            ? '1px solid rgba(132, 169, 140, 0.54)'
                            : '1px solid rgba(var(--lg-ink), 0.14)',
                          background: selected
                            ? 'rgba(132, 169, 140, 0.26)'
                            : 'rgba(var(--lg-ink), 0.04)',
                          color: selected ? 'var(--lg-accent-label)' : 'var(--lg-label-2)',
                          fontSize: 13,
                          fontWeight: 700,
                          cursor: 'pointer',
                          padding: 0
                        }}
                      >
                        {d.short}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                {/* 3 Equal Quick-Preset Date Pills */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                    gap: 6
                  }}
                >
                  {[
                    { label: 'Today', dateKey: todayKey },
                    { label: 'Tomorrow', dateKey: tomorrowKey },
                    { label: 'Weekend', dateKey: weekendKey }
                  ].map((preset) => {
                    const active = onceDateKey === preset.dateKey;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setOnceDateKey(preset.dateKey)}
                        className="hig-press"
                        style={{
                          minHeight: 31,
                          minWidth: 0,
                          padding: '0 8px',
                          borderRadius: 999,
                          border: active
                            ? '1px solid rgba(132, 169, 140, 0.48)'
                            : '1px solid rgba(var(--lg-ink), 0.14)',
                          background: active
                            ? 'rgba(132, 169, 140, 0.22)'
                            : 'rgba(var(--lg-ink), 0.05)',
                          color: active ? 'var(--lg-accent-label)' : 'var(--lg-label-2)',
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {/* Right-Aligned Native Date Pill Matching Reminder Time (zero iOS WebKit width:100% overflow!) */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10
                  }}
                >
                  <span style={{ fontSize: 13, color: 'var(--lg-label-2)', flexShrink: 0 }}>
                    Date
                  </span>
                  <input
                    type="date"
                    min={todayKey}
                    value={onceDateKey}
                    onChange={(e) => {
                      if (e.target.value) setOnceDateKey(e.target.value);
                    }}
                    style={{
                      width: 'auto',
                      maxWidth: '66%',
                      minWidth: 0,
                      boxSizing: 'border-box',
                      height: 38,
                      padding: '0 10px',
                      borderRadius: 10,
                      border: '1px solid rgba(var(--lg-ink), 0.16)',
                      background: 'rgba(var(--lg-ink), 0.07)',
                      color: 'var(--lg-label)',
                      fontSize: 13,
                      fontVariantNumeric: 'tabular-nums',
                      fontFamily: 'inherit',
                      colorScheme: isLight ? 'light' : 'dark'
                    }}
                  />
                </div>
              </>
            )}

            {/* Time Picker Row */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10
              }}
            >
              <span style={{ fontSize: 13, color: 'var(--lg-label-2)', flexShrink: 0 }}>
                Reminder time
              </span>
              <input
                type="time"
                value={time}
                onChange={(e) => {
                  if (e.target.value) setTime(e.target.value);
                }}
                style={{
                  width: 'auto',
                  maxWidth: '58%',
                  minWidth: 0,
                  boxSizing: 'border-box',
                  height: 38,
                  padding: '0 10px',
                  borderRadius: 10,
                  border: '1px solid rgba(var(--lg-ink), 0.16)',
                  background: 'rgba(var(--lg-ink), 0.07)',
                  color: 'var(--lg-label)',
                  fontSize: 13,
                  fontVariantNumeric: 'tabular-nums',
                  fontFamily: 'inherit',
                  colorScheme: isLight ? 'light' : 'dark'
                }}
              />
            </div>

            {/* Per-Book Skip If Read Today */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8
              }}
            >
              <span style={{ fontSize: 13, color: 'var(--lg-label-2)' }}>
                Skip if already read today
              </span>
              <HigSwitch
                checked={skipIfReadToday}
                isLight={isLight}
                ariaLabel="Skip if already read this book today"
                onChange={() => setSkipIfReadToday((v) => !v)}
              />
            </div>
          </div>

          {/* Optional Custom Note & Live Concise Notification Preview */}
          <div
            style={{
              flexShrink: 0,
              background: 'rgba(var(--lg-ink), 0.045)',
              border: '1px solid rgba(var(--lg-ink), 0.10)',
              borderRadius: 14,
              padding: '10px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6
            }}
          >
            <label
              htmlFor="book-reminder-note"
              style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--lg-label-2)' }}
            >
              Custom note (optional)
            </label>
            <input
              id="book-reminder-note"
              type="text"
              maxLength={90}
              placeholder="Time for your reading session."
              value={note}
              onChange={(e) => setNote(e.target.value)}
              style={{
                width: '100%',
                maxWidth: '100%',
                boxSizing: 'border-box',
                minHeight: 38,
                padding: '0 11px',
                borderRadius: 10,
                border: '1px solid rgba(var(--lg-ink), 0.16)',
                background: 'rgba(var(--lg-ink), 0.07)',
                color: 'var(--lg-label)',
                fontSize: 13.5,
                fontFamily: 'inherit'
              }}
            />
            <div
              style={{
                marginTop: 1,
                padding: '6px 10px',
                borderRadius: 10,
                background: 'rgba(var(--lg-ink), 0.045)',
                border: '1px solid rgba(var(--lg-ink), 0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 1
              }}
            >
              <span
                style={{
                  fontSize: 9.5,
                  fontWeight: 600,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                  color: 'var(--lg-label-2)'
                }}
              >
                Banner Preview
              </span>
              <span
                style={{
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: 'var(--lg-label)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {previewTitle}
              </span>
              <span
                style={{
                  fontSize: 11.5,
                  color: 'var(--lg-label-2)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {previewBody}
              </span>
            </div>
          </div>

          {statusMessage && (
            <div
              style={{
                flexShrink: 0,
                fontSize: 11,
                color: statusMessage.startsWith('✓') ? 'var(--lg-accent-label)' : 'var(--lg-label-2)',
                lineHeight: 1.35
              }}
            >
              {statusMessage}
            </div>
          )}

          {/* Action Buttons */}
          <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 7, marginTop: 1 }}>
            <button
              type="submit"
              disabled={isBusy || !selectedBookId}
              className="hig-press"
              style={{
                width: '100%',
                minHeight: 44,
                borderRadius: 13,
                border: '1px solid rgba(132, 169, 140, 0.5)',
                background: 'rgba(132, 169, 140, 0.24)',
                color: 'var(--lg-accent-label)',
                fontSize: 14,
                fontWeight: 600,
                cursor: isBusy || !selectedBookId ? 'default' : 'pointer',
                opacity: isBusy || !selectedBookId ? 0.65 : 1
              }}
            >
              {isBusy ? 'Saving…' : existingRule ? 'Save Changes' : 'Save Reminder'}
            </button>

            {(existingRule || onTestPush) && (
              <div style={{ display: 'flex', gap: 8 }}>
                {onTestPush && selectedBook && selectedBook.id !== undefined && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void onTestPush({
                        bookId: selectedBook.id!,
                        bookTitle: selectedBook.title,
                        note
                      })
                    }
                    className="hig-press"
                    style={{
                      flex: 1,
                      minHeight: 41,
                      borderRadius: 12,
                      border: '1px solid rgba(var(--lg-ink), 0.16)',
                      background: 'rgba(var(--lg-ink), 0.07)',
                      color: 'var(--lg-label)',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: isBusy ? 'wait' : 'pointer'
                    }}
                  >
                    Test Push (6s)
                  </button>
                )}

                {existingRule && onDelete && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onDelete(existingRule.id)}
                    className="hig-press"
                    style={{
                      flex: 1,
                      minHeight: 41,
                      borderRadius: 12,
                      border: '1px solid rgba(248, 113, 113, 0.36)',
                      background: 'rgba(220, 60, 55, 0.14)',
                      color: 'var(--lg-destructive)',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: isBusy ? 'default' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6
                    }}
                  >
                    <IconTrash size={14} />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
