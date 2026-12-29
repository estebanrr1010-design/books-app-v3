import { useMemo, useState } from 'react';
import type { SavedBook, ShelfCollection } from '../db';
import { getInstantCoverSrc } from '../books/bookUtils';
import { audioManager } from '../audio/SoundSystem';
import {
  HigCloseButton,
  HigSwipeSheet,
  IconBookClosed,
  IconMovePosition,
  IconPlus,
  IconShelvesStack
} from './HigPrimitives';

export type ShelfTransferMode = 'move' | 'duplicate';

function formatLoggedDurationBrief(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  if (sec <= 0) return '0m';
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

export interface RepositionBookModalProps {
  isOpen: boolean;
  book: SavedBook | null;
  shelves: ShelfCollection[];
  currentShelfId: number;
  bookCountByShelf: Map<number, number>;
  sessionCount: number;
  totalSessionSeconds: number;
  isLight: boolean;
  isMobile: boolean;
  uiPillBorder: string;
  onClose: () => void;
  onRepositionOnCurrentShelf: (book: SavedBook) => void;
  onCreateNewShelfInline: (name: string) => Promise<number>;
  onTransferBookToShelf: (params: {
    book: SavedBook;
    mode: ShelfTransferMode;
    targetShelfId: number;
    includeTimestamps: boolean;
  }) => Promise<void>;
}

export function RepositionBookModal(props: RepositionBookModalProps) {
  if (!props.isOpen || !props.book) return null;
  return (
    <RepositionBookModalInner
      key={`${props.book.id ?? 'draft'}:${props.book.shelfCollectionId ?? props.currentShelfId}`}
      {...props}
      book={props.book}
    />
  );
}

function RepositionBookModalInner({
  book,
  shelves,
  currentShelfId,
  bookCountByShelf,
  sessionCount,
  totalSessionSeconds,
  isLight,
  isMobile,
  uiPillBorder,
  onClose,
  onRepositionOnCurrentShelf,
  onCreateNewShelfInline,
  onTransferBookToShelf
}: Omit<RepositionBookModalProps, 'book'> & { book: SavedBook }) {
  const bookShelfId = book.shelfCollectionId ?? currentShelfId;
  const currentShelfName = useMemo(
    () => shelves.find((s) => s.id === bookShelfId)?.name || 'Main Shelf',
    [shelves, bookShelfId]
  );

  const otherShelves = useMemo(
    () => shelves.filter((s) => s.id !== undefined && s.id !== bookShelfId),
    [shelves, bookShelfId]
  );

  const [mode, setMode] = useState<ShelfTransferMode>('move');
  const [targetShelfId, setTargetShelfId] = useState<number>(
    () => otherShelves[0]?.id ?? bookShelfId
  );
  const [includeTimestamps, setIncludeTimestamps] = useState<boolean>(true);
  const [isCreatingShelf, setIsCreatingShelf] = useState<boolean>(
    () => otherShelves.length === 0
  );
  const [newShelfName, setNewShelfName] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const eligibleShelves = mode === 'move' ? otherShelves : shelves.filter((s) => s.id !== undefined);
  const resolvedTargetShelfId = eligibleShelves.some((s) => s.id === targetShelfId)
    ? targetShelfId
    : (eligibleShelves[0]?.id ?? -1);
  const resolvedTargetShelf = eligibleShelves.find((s) => s.id === resolvedTargetShelfId) ?? null;

  const coverSrc = getInstantCoverSrc(book) || book.coverUrl;

  const handleQuickCreateShelf = async (customName?: string) => {
    const clean = (customName ?? newShelfName).trim();
    if (!clean || isSubmitting) return;
    audioManager.playButtonHum();
    setIsSubmitting(true);
    try {
      const createdId = await onCreateNewShelfInline(clean);
      setNewShelfName('');
      setIsCreatingShelf(false);
      setTargetShelfId(createdId);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExecuteTransfer = async () => {
    if (!resolvedTargetShelf || resolvedTargetShelf.id === undefined || isSubmitting) return;
    audioManager.playButtonHum();
    setIsSubmitting(true);
    try {
      await onTransferBookToShelf({
        book,
        mode,
        targetShelfId: resolvedTargetShelf.id,
        includeTimestamps
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const durationLabel = formatLoggedDurationBrief(totalSessionSeconds);
  const timestampsSummaryText =
    sessionCount === 0
      ? mode === 'duplicate'
        ? 'No reading timestamps logged on this book yet.'
        : 'No reading timestamps logged on this book.'
      : includeTimestamps
      ? mode === 'duplicate'
        ? `Copies ${sessionCount} timestamp${sessionCount === 1 ? '' : 's'} (${durationLabel}) to the duplicated book.`
        : `Keeps ${sessionCount} timestamp${sessionCount === 1 ? '' : 's'} (${durationLabel}) with the moved book.`
      : mode === 'duplicate'
      ? `Duplicates book with 0 timestamps (original keeps ${durationLabel}).`
      : `Moves book and clears its ${sessionCount} timestamp${sessionCount === 1 ? '' : 's'} (${durationLabel}).`;

  const segBg = isLight ? 'rgba(38, 30, 22, 0.065)' : 'rgba(255, 248, 240, 0.075)';
  const segActiveBg = isLight ? '#ffffff' : 'rgba(255, 249, 240, 0.19)';
  const segActiveShadow = isLight
    ? '0 2px 6px rgba(38, 30, 22, 0.10), 0 0.5px 0 rgba(255,255,255,0.9) inset'
    : '0 2px 8px rgba(0, 0, 0, 0.34), 0 0.5px 0 rgba(255,252,244,0.28) inset';

  return (
    <HigSwipeSheet
      isMobile={isMobile}
      zIndex={230}
      maxWidth={384}
      uiPillBorder={uiPillBorder}
      ariaLabel="Reposition Book"
      onClose={onClose}
    >
      {/* Compact Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 14px 8px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: '50%',
              background: 'rgba(var(--lg-ink), 0.08)',
              border: '0.5px solid rgba(var(--lg-ink), 0.16)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--lg-label)'
            }}
          >
            <IconMovePosition size={13} />
          </span>
          <span
            style={{
              fontSize: 15.5,
              fontWeight: 700,
              color: 'var(--lg-label)',
              letterSpacing: '-0.015em'
            }}
          >
            Reposition Book
          </span>
        </div>
        <HigCloseButton onClick={onClose} />
      </div>

      <div
        style={{
          padding: '0 14px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10
        }}
      >
        {/* 1. Book Identity + 1-Tap Current Shelf Reposition */}
        <div
          className="hig-grouped-section"
          style={{
            padding: '9px 11px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 30,
                height: 43,
                borderRadius: 5,
                overflow: 'hidden',
                flexShrink: 0,
                background: book.extractedColor || book.color || '#5e4632',
                border: '0.5px solid rgba(var(--lg-ink), 0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              {coverSrc ? (
                <img
                  src={coverSrc}
                  alt=""
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : (
                <IconBookClosed size={14} />
              )}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: 'var(--lg-label)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {book.title}
              </div>
              <div
                style={{
                  fontSize: 11.5,
                  color: 'var(--lg-label-2)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  marginTop: 1
                }}
              >
                {book.author || 'Unknown Author'} · {currentShelfName}
              </div>
            </div>
          </div>

          <button
            type="button"
            className="hig-press"
            onClick={() => {
              audioManager.playButtonHum();
              onRepositionOnCurrentShelf(book);
            }}
            style={{
              width: '100%',
              height: 36,
              borderRadius: 11,
              border: '0.5px solid rgba(var(--lg-ink), 0.16)',
              background: isLight ? 'rgba(38, 30, 22, 0.06)' : 'rgba(255, 248, 240, 0.09)',
              color: 'var(--lg-label)',
              fontSize: 12.5,
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
              cursor: 'pointer'
            }}
          >
            <IconMovePosition size={13} />
            <span>Change Spot on &ldquo;{currentShelfName}&rdquo;</span>
          </button>
        </div>

        {/* 2. Move or Duplicate to Another Shelf (With or Without Timestamps) */}
        <div
          className="hig-grouped-section"
          style={{
            padding: '10px 11px',
            display: 'flex',
            flexDirection: 'column',
            gap: 9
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
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.03em',
                textTransform: 'uppercase',
                color: 'var(--lg-label-2)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5
              }}
            >
              <IconShelvesStack size={12} />
              <span>Move or Duplicate</span>
            </span>
          </div>

          {/* Action Segmented Control: Move vs Duplicate */}
          <div
            role="tablist"
            aria-label="Transfer Action"
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 3,
              padding: 3,
              borderRadius: 11,
              background: segBg
            }}
          >
            {(['move', 'duplicate'] as const).map((tabMode) => {
              const active = mode === tabMode;
              return (
                <button
                  key={tabMode}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    audioManager.playButtonHum();
                    setMode(tabMode);
                    if (tabMode === 'move') {
                      const firstOther = otherShelves[0];
                      if (firstOther?.id !== undefined) {
                        setTargetShelfId(firstOther.id);
                      } else {
                        setIsCreatingShelf(true);
                      }
                    } else if (otherShelves[0]?.id !== undefined && targetShelfId === bookShelfId) {
                      setTargetShelfId(otherShelves[0].id);
                    }
                  }}
                  style={{
                    height: 31,
                    borderRadius: 8.5,
                    border: 'none',
                    background: active ? segActiveBg : 'transparent',
                    boxShadow: active ? segActiveShadow : 'none',
                    color: active ? 'var(--lg-label)' : 'var(--lg-label-2)',
                    fontSize: 12,
                    fontWeight: active ? 700 : 600,
                    cursor: 'pointer'
                  }}
                >
                  {tabMode === 'move' ? 'Move to Shelf' : 'Duplicate Book'}
                </button>
              );
            })}
          </div>

          {/* Destination Shelf Pills + Inline "+ New Shelf" */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--lg-label-2)' }}>
                Destination Shelf
              </span>
              {!isCreatingShelf && (
                <button
                  type="button"
                  onClick={() => {
                    audioManager.playButtonHum();
                    setIsCreatingShelf(true);
                  }}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--lg-accent-label)',
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                    padding: '1px 3px'
                  }}
                >
                  <IconPlus size={11} />
                  <span>New Shelf</span>
                </button>
              )}
            </div>

            {eligibleShelves.length > 0 && (
              <div
                className="seamless-glass-scroll"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 5,
                  maxHeight: 68,
                  overflowY: 'auto'
                }}
              >
                {eligibleShelves.map((s) => {
                  if (s.id === undefined) return null;
                  const isChosen = s.id === resolvedTargetShelfId;
                  const count = bookCountByShelf.get(s.id) ?? 0;
                  const isSameShelf = s.id === bookShelfId;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      data-shelf-dest={s.name}
                      onClick={() => {
                        audioManager.playButtonHum();
                        setTargetShelfId(s.id!);
                      }}
                      style={{
                        height: 29,
                        padding: '0 10px',
                        borderRadius: 999,
                        border: isChosen
                          ? '1px solid rgba(132, 169, 140, 0.72)'
                          : '0.5px solid rgba(var(--lg-ink), 0.16)',
                        background: isChosen
                          ? 'rgba(132, 169, 140, 0.24)'
                          : 'rgba(var(--lg-ink), 0.05)',
                        color: isChosen ? 'var(--lg-accent-label)' : 'var(--lg-label)',
                        fontSize: 11.5,
                        fontWeight: isChosen ? 700 : 500,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        cursor: 'pointer'
                      }}
                    >
                      <span>{s.name}</span>
                      <span style={{ fontSize: 10, opacity: 0.68 }}>
                        {isSameShelf ? '(Current)' : count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {isCreatingShelf && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="text"
                    placeholder="New shelf name (e.g. Favorites)"
                    value={newShelfName}
                    onChange={(e) => setNewShelfName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        void handleQuickCreateShelf();
                      }
                    }}
                    style={{
                      flex: 1,
                      height: 31,
                      padding: '0 10px',
                      borderRadius: 9,
                      border: '0.5px solid rgba(var(--lg-ink), 0.2)',
                      background: 'rgba(var(--lg-ink), 0.06)',
                      color: 'var(--lg-label)',
                      fontSize: 12,
                      outline: 'none'
                    }}
                  />
                  <button
                    type="button"
                    disabled={!newShelfName.trim() || isSubmitting}
                    onClick={() => void handleQuickCreateShelf()}
                    style={{
                      height: 31,
                      padding: '0 11px',
                      borderRadius: 9,
                      border: 'none',
                      background: newShelfName.trim()
                        ? 'rgba(132, 169, 140, 0.32)'
                        : 'rgba(var(--lg-ink), 0.08)',
                      color: newShelfName.trim()
                        ? 'var(--lg-accent-label)'
                        : 'var(--lg-label-3)',
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: newShelfName.trim() ? 'pointer' : 'default'
                    }}
                  >
                    Create
                  </button>
                  {eligibleShelves.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setIsCreatingShelf(false)}
                      style={{
                        height: 31,
                        padding: '0 7px',
                        borderRadius: 9,
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--lg-label-2)',
                        fontSize: 11.5,
                        cursor: 'pointer'
                      }}
                    >
                      Cancel
                    </button>
                  )}
                </div>
                {eligibleShelves.length === 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {['Favorites', 'To Read', 'Finished'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => void handleQuickCreateShelf(preset)}
                        style={{
                          height: 24,
                          padding: '0 8px',
                          borderRadius: 999,
                          border: '0.5px solid rgba(var(--lg-ink), 0.16)',
                          background: 'rgba(var(--lg-ink), 0.05)',
                          color: 'var(--lg-label-2)',
                          fontSize: 10.5,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Reading Timestamps Segmented Toggle: With Timestamps vs Without Timestamps */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--lg-label-2)' }}>
              Reading Timestamps
            </span>
            <div
              role="tablist"
              aria-label="Reading Timestamps Option"
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 3,
                padding: 3,
                borderRadius: 11,
                background: segBg
              }}
            >
              {[
                { key: true, label: 'With Timestamps' },
                { key: false, label: 'Without Timestamps' }
              ].map((opt) => {
                const active = includeTimestamps === opt.key;
                return (
                  <button
                    key={String(opt.key)}
                    type="button"
                    role="tab"
                    data-timestamps-opt={opt.key ? 'with' : 'without'}
                    aria-selected={active}
                    onClick={() => {
                      audioManager.playButtonHum();
                      setIncludeTimestamps(opt.key);
                    }}
                    style={{
                      height: 30,
                      borderRadius: 8.5,
                      border: 'none',
                      background: active ? segActiveBg : 'transparent',
                      boxShadow: active ? segActiveShadow : 'none',
                      color: active ? 'var(--lg-label)' : 'var(--lg-label-2)',
                      fontSize: 11.5,
                      fontWeight: active ? 700 : 600,
                      cursor: 'pointer'
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <div
              style={{
                fontSize: 10.5,
                color: 'var(--lg-label-3)',
                lineHeight: 1.25,
                padding: '0 2px'
              }}
            >
              {timestampsSummaryText}
            </div>
          </div>

          {/* Primary Transfer & Position CTA */}
          <button
            type="button"
            className="hig-press"
            data-transfer-submit="1"
            disabled={!resolvedTargetShelf || isSubmitting}
            onClick={() => void handleExecuteTransfer()}
            style={{
              width: '100%',
              height: 38,
              borderRadius: 12,
              border: resolvedTargetShelf
                ? '1px solid rgba(158, 199, 167, 0.55)'
                : '0.5px solid rgba(var(--lg-ink), 0.12)',
              background: resolvedTargetShelf
                ? isLight
                  ? 'linear-gradient(180deg, rgba(102, 148, 112, 0.24) 0%, rgba(84, 130, 94, 0.30) 100%)'
                  : 'linear-gradient(180deg, rgba(132, 169, 140, 0.32) 0%, rgba(104, 142, 112, 0.38) 100%)'
                : 'rgba(var(--lg-ink), 0.06)',
              color: resolvedTargetShelf ? 'var(--lg-accent-label)' : 'var(--lg-label-3)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: resolvedTargetShelf ? 'pointer' : 'default',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              marginTop: 1
            }}
          >
            <span>
              {!resolvedTargetShelf
                ? 'Create or Select a Destination Shelf'
                : mode === 'move'
                ? `Move & Place on “${resolvedTargetShelf.name}”`
                : `Duplicate & Place on “${resolvedTargetShelf.name}”`}
            </span>
          </button>
        </div>
      </div>
    </HigSwipeSheet>
  );
}
