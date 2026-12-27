import { useState, useMemo, useRef, type UIEvent } from 'react';
import type { BookPageEntry, SavedBook, ShelfCollection } from '../db';
import { getBookDimensions } from '../books/bookUtils';
import { audioManager } from '../audio/SoundSystem';
import {
  FestiveTabBackdrop,
  MiniBronzeTreeBookend,
  MiniShelfGarlandTrim
} from '../components/FestiveTabBackdrop';
import { getHigThemeTokens } from '../styles/higTheme';
import {
  AppLogoBadge,
  HigCloseButton,
  IconPencil,
  IconPlus,
  IconTrash,
  KineticCounter
} from '../components/HigPrimitives';

const QUICK_SHELF_PRESETS = ['Favorites', 'To Read', 'Classics', 'Sci-Fi & Fantasy', 'Archive'];
const FESTIVE_SHELF_PRESETS = ['Holiday Reads', 'Favorites', 'To Read', 'Classics', 'Sci-Fi & Fantasy'];

export function ShelvesView({
  shelves,
  activeShelfId,
  allBooks,
  allEntries,
  isLight,
  isMobile,
  isFestive = false,
  onSelectShelf,
  onCreateShelf,
  onRenameShelf,
  onDeleteShelf,
  onScrollCompactChange
}: {
  shelves: ShelfCollection[];
  activeShelfId: number;
  allBooks: SavedBook[];
  allEntries: BookPageEntry[];
  isLight: boolean;
  isMobile: boolean;
  isFestive?: boolean;
  onSelectShelf: (shelfId: number) => void;
  onCreateShelf: (name: string) => Promise<void>;
  onRenameShelf: (shelfId: number, newName: string) => Promise<void>;
  onDeleteShelf: (shelfId: number) => Promise<void>;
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
  const [isCreating, setIsCreating] = useState(false);
  const [newShelfName, setNewShelfName] = useState('');
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const hig = useMemo(() => getHigThemeTokens(isLight, isFestive), [isLight, isFestive]);

  const entriesPerBook = useMemo(() => {
    const map = new Map<number, number>();
    for (const e of allEntries) {
      map.set(e.bookId, (map.get(e.bookId) || 0) + 1);
    }
    return map;
  }, [allEntries]);

  const booksByShelf = useMemo(() => {
    const map = new Map<number, SavedBook[]>();
    for (const s of shelves) {
      if (s.id !== undefined) map.set(s.id, []);
    }
    const fallbackId = shelves[0]?.id ?? 1;
    for (const b of allBooks) {
      const sid = b.shelfCollectionId ?? fallbackId;
      const list = map.get(sid) || [];
      list.push(b);
      map.set(sid, list);
    }
    return map;
  }, [shelves, allBooks]);

  const darkPageGradient = isFestive
    ? 'radial-gradient(circle at 50% 0%, #17221a 0%, #120f0d 58%, #0e0b09 100%)'
    : 'radial-gradient(circle at 50% 0%, #171311 0%, #110e0c 60%, #0e0b09 100%)';
  const lightPageGradient = isFestive
    ? 'radial-gradient(circle at 50% 0%, #ffffff 0%, #f7f9f6 55%, #f0f3ee 100%)'
    : 'radial-gradient(circle at 50% 0%, #ffffff 0%, #faf8f5 62%, #f4f0e9 100%)';
  const pageBaseColor = isLight ? (isFestive ? '#f2f5f0' : '#f5f1ea') : '#0e0b09';

  const handleSubmitCreate = async () => {
    const trimmed = newShelfName.trim();
    if (!trimmed) return;
    audioManager.playButtonHum();
    await onCreateShelf(trimmed);
    setNewShelfName('');
    setIsCreating(false);
  };

  return (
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
          height: isMobile ? 'calc(env(safe-area-inset-top, 0px) + 68px)' : 80,
          backgroundColor: isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(14, 11, 9, 0.72)',
          pointerEvents: 'none',
          zIndex: 35
        }}
      />

      <div style={{ maxWidth: 1080, margin: '0 auto', position: 'relative', zIndex: 2 }}>
        {/* Apple HIG Large Title Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 16,
            marginBottom: 22
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
            <AppLogoBadge size={isMobile ? 34 : 38} isLight={isLight} />
            <div style={{ minWidth: 0 }}>
              <h1
                style={{
                  margin: 0,
                  fontSize: isMobile ? 26 : 32,
                  lineHeight: 1.15,
                  color: hig.labelPrimary,
                  fontWeight: 700,
                  letterSpacing: '-0.022em',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8
                }}
              >
                <span>Shelves</span>
              </h1>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: hig.labelSecondary,
                  marginTop: 2,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                <KineticCounter value={shelves.length} />{' '}
                {shelves.length === 1 ? 'collection' : 'collections'} ·{' '}
                <KineticCounter value={allBooks.length} />{' '}
                {allBooks.length === 1 ? 'book' : 'books'}
                {isMobile ? '' : ' total'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              audioManager.playButtonHum();
              setIsCreating((v) => !v);
            }}
            className="hig-press lg-fresnel"
            style={{
              minHeight: 44,
              flexShrink: 0,
              padding: isMobile ? '0 15px' : '0 18px',
              borderRadius: 999,
              border: isFestive
                ? '0.5px solid rgba(223, 180, 106, 0.3)'
                : isLight
                ? '0.5px solid rgba(28, 24, 21, 0.1)'
                : hig.accentPrimaryBorder,
              background: isFestive
                ? isLight
                  ? '#1f3f2a'
                  : 'rgba(42, 84, 54, 0.68)'
                : isLight
                ? '#1c1815'
                : hig.accentPrimarySoft,
              color: isLight ? '#faf6ef' : hig.accentPrimaryText,
              fontWeight: 600,
              fontSize: 14,
              letterSpacing: '-0.01em',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              boxShadow: isLight
                ? '0 4px 14px rgba(28, 24, 21, 0.16)'
                : '0 6px 18px rgba(0, 0, 0, 0.34)'
            }}
          >
            <IconPlus size={16} />
            <span>New Shelf</span>
          </button>
        </div>

        {/* Inline New Shelf Creator Card */}
        {isCreating && (
          <div
            className="hig-popover-enter"
            style={{
              background: hig.cardBg,
              border: hig.cardBorder,
              borderRadius: 20,
              padding: isMobile ? 16 : 20,
              marginBottom: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              boxShadow: hig.sheetShadow
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="text"
                autoFocus
                placeholder="Collection name (e.g. Favorites, Sci-Fi)…"
                value={newShelfName}
                onChange={(e) => setNewShelfName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newShelfName.trim()) {
                    void handleSubmitCreate();
                  } else if (e.key === 'Escape') {
                    setIsCreating(false);
                    setNewShelfName('');
                  }
                }}
                style={{
                  flex: 1,
                  height: 44,
                  padding: '0 14px',
                  borderRadius: 12,
                  border: hig.inputBorder,
                  background: isLight ? '#ffffff' : hig.inputBg,
                  color: hig.labelPrimary,
                  fontSize: 15,
                  outline: 'none'
                }}
              />
              <button
                type="button"
                disabled={!newShelfName.trim()}
                onClick={() => void handleSubmitCreate()}
                className="hig-press"
                style={{
                  height: 44,
                  padding: '0 18px',
                  borderRadius: 12,
                  border: newShelfName.trim() ? hig.accentPrimaryBorder : hig.cardBorder,
                  background: newShelfName.trim()
                    ? isLight
                      ? '#1c1815'
                      : hig.accentPrimarySoft
                    : hig.subtleFill,
                  color: newShelfName.trim()
                    ? isLight
                      ? '#faf6ef'
                      : hig.accentPrimaryText
                    : hig.labelTertiary,
                  fontWeight: 600,
                  fontSize: 14,
                  cursor: newShelfName.trim() ? 'pointer' : 'not-allowed'
                }}
              >
                Create
              </button>
              <HigCloseButton
                isLight={isLight}
                title="Cancel"
                onClick={() => {
                  setIsCreating(false);
                  setNewShelfName('');
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(isFestive ? FESTIVE_SHELF_PRESETS : QUICK_SHELF_PRESETS).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNewShelfName(preset)}
                  className="hig-press"
                  style={{
                    minHeight: 36,
                    padding: '6px 13px',
                    borderRadius: 999,
                    border: hig.cardBorder,
                    background: hig.subtleFill,
                    color: hig.labelSecondary,
                    fontSize: 12.5,
                    fontWeight: 500,
                    cursor: 'pointer'
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Shelves Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: isMobile ? 16 : 20
          }}
        >
          {shelves.map((shelf) => {
            const sid = shelf.id!;
            const isCurrent = sid === activeShelfId;
            const shelfBooks = booksByShelf.get(sid) || [];
            const savedCount = shelfBooks.reduce(
              (acc, b) => acc + ((b.id !== undefined && entriesPerBook.get(b.id)) || 0),
              0
            );
            const isRenaming = renamingId === sid;
            const isConfirmingDelete = confirmDeleteId === sid;

            return (
              <div
                key={sid}
                className={isRenaming ? undefined : 'hig-card-press'}
                onClick={() => {
                  if (isRenaming || isConfirmingDelete) return;
                  audioManager.playDeepSoftWhoosh();
                  onSelectShelf(sid);
                }}
                style={{
                  background: hig.cardBg,
                  border: isCurrent
                    ? isFestive
                      ? '1.5px solid rgba(223, 180, 106, 0.65)'
                      : isLight
                      ? '1.5px solid rgba(53, 122, 75, 0.55)'
                      : '1.5px solid rgba(132, 186, 145, 0.58)'
                    : hig.cardBorder,
                  borderRadius: 20,
                  padding: isMobile ? 16 : 20,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14,
                  cursor: isRenaming ? 'default' : 'pointer',
                  boxShadow: isCurrent
                    ? isLight
                      ? '0 14px 32px rgba(48, 86, 60, 0.12)'
                      : '0 16px 36px rgba(0, 0, 0, 0.56)'
                    : hig.cardShadow
                }}
              >
                {/* Top Row: Name + Active Pill + 44x44pt Edit/Delete Actions */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    minHeight: 40
                  }}
                >
                  {isRenaming ? (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      style={{ display: 'flex', gap: 8, flex: 1, alignItems: 'center' }}
                    >
                      <input
                        type="text"
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={async (e) => {
                          if (e.key === 'Enter' && renameDraft.trim()) {
                            await onRenameShelf(sid, renameDraft.trim());
                            setRenamingId(null);
                          } else if (e.key === 'Escape') {
                            setRenamingId(null);
                          }
                        }}
                        style={{
                          flex: 1,
                          height: 40,
                          padding: '0 12px',
                          borderRadius: 10,
                          border: hig.inputBorder,
                          background: isLight ? '#ffffff' : hig.inputBg,
                          color: hig.labelPrimary,
                          fontSize: 15,
                          outline: 'none'
                        }}
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (renameDraft.trim()) {
                            await onRenameShelf(sid, renameDraft.trim());
                          }
                          setRenamingId(null);
                        }}
                        className="hig-press"
                        aria-label="Save shelf name"
                        style={{
                          minWidth: 44,
                          height: 40,
                          padding: '0 12px',
                          borderRadius: 10,
                          border: hig.accentPrimaryBorder,
                          background: hig.accentPrimarySoft,
                          color: hig.accentPrimaryText,
                          fontWeight: 600,
                          fontSize: 13,
                          cursor: 'pointer'
                        }}
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        overflow: 'hidden',
                        minWidth: 0
                      }}
                    >
                      <span
                        style={{
                          fontSize: 17,
                          fontWeight: 600,
                          letterSpacing: '-0.015em',
                          color: hig.labelPrimary,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        {shelf.name}
                      </span>
                      {isCurrent && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            padding: '3px 9px',
                            borderRadius: 999,
                            background: hig.accentPrimarySoft,
                            border: isFestive
                              ? '1px solid rgba(223, 180, 106, 0.38)'
                              : hig.accentPrimaryBorder,
                            color: hig.accentPrimaryText,
                            flexShrink: 0
                          }}
                        >
                          Active
                        </span>
                      )}
                    </div>
                  )}

                  {!isRenaming && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          audioManager.playButtonHum();
                          setConfirmDeleteId(null);
                          setRenamingId(sid);
                          setRenameDraft(shelf.name);
                        }}
                        title="Rename Shelf"
                        aria-label={`Rename ${shelf.name}`}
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
                            width: 34,
                            height: 34,
                            borderRadius: 10,
                            border: hig.cardBorder,
                            background: hig.subtleFill,
                            color: hig.labelSecondary,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <IconPencil size={15} />
                        </span>
                      </button>

                      {shelves.length > 1 && (
                        <button
                          type="button"
                          onClick={async () => {
                            audioManager.playButtonHum();
                            if (isConfirmingDelete) {
                              await onDeleteShelf(sid);
                              setConfirmDeleteId(null);
                            } else {
                              setConfirmDeleteId(sid);
                            }
                          }}
                          title={isConfirmingDelete ? 'Tap again to confirm delete' : 'Delete Shelf'}
                          aria-label={
                            isConfirmingDelete
                              ? `Confirm delete ${shelf.name}`
                              : `Delete ${shelf.name}`
                          }
                          className="hig-press"
                          style={{
                            minWidth: 44,
                            height: 44,
                            padding: isConfirmingDelete ? '0 4px' : 0,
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
                              height: 34,
                              width: isConfirmingDelete ? 'auto' : 34,
                              padding: isConfirmingDelete ? '0 11px' : 0,
                              borderRadius: 10,
                              border: isConfirmingDelete ? hig.destructiveBorder : hig.cardBorder,
                              background: isConfirmingDelete ? hig.destructiveSoft : hig.subtleFill,
                              color: isConfirmingDelete ? hig.destructive : hig.labelSecondary,
                              fontSize: 12.5,
                              fontWeight: 600,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 5
                            }}
                          >
                            {isConfirmingDelete ? 'Delete' : <IconTrash size={15} />}
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Mini Wooden Bookcase Spine Strip Preview */}
                <div
                  style={{
                    position: 'relative',
                    backgroundColor: isLight
                      ? 'rgba(162, 130, 96, 0.24)'
                      : 'rgba(54, 38, 26, 0.62)',
                    backgroundImage:
                      'linear-gradient(180deg, rgba(255, 248, 238, 0.06) 0%, rgba(0, 0, 0, 0.14) 100%)',
                    borderRadius: 14,
                    padding: '14px 12px 0',
                    border: isLight
                      ? '1px solid rgba(140, 108, 74, 0.22)'
                      : '1px solid rgba(140, 105, 75, 0.22)'
                  }}
                >
                  {isFestive && <MiniShelfGarlandTrim isLight={isLight} />}
                  <div
                    style={{
                      height: 76,
                      display: 'flex',
                      alignItems: 'flex-end',
                      justifyContent: 'center',
                      gap: 2.5,
                      overflow: 'hidden'
                    }}
                  >
                    {shelfBooks.length === 0 ? (
                      <span
                        style={{
                          alignSelf: 'center',
                          fontSize: 13,
                          color: hig.labelSecondary
                        }}
                      >
                        Empty shelf — tap to open &amp; add books
                      </span>
                    ) : (
                      <>
                        {shelfBooks.slice(0, 16).map((b) => {
                          const dim = getBookDimensions(b);
                          const w = Math.max(10, Math.min(22, Math.round(dim.thickness * 34)));
                          const h = Math.max(48, Math.min(72, Math.round(dim.height * 30)));
                          const c = b.extractedColor || b.color || '#5c4332';
                          return (
                            <div
                              key={b.id}
                              style={{
                                width: w,
                                height: h,
                                borderRadius: '2px 2px 1px 1px',
                                background: b.spineUrl
                                  ? `url(${b.spineUrl}) center / 100% 100% no-repeat`
                                  : `linear-gradient(90deg, rgba(0,0,0,0.28) 0%, rgba(255,255,255,0.12) 25%, transparent 60%, rgba(0,0,0,0.32) 100%), ${c}`,
                                boxShadow: '0 2px 4px rgba(0,0,0,0.35)',
                                flexShrink: 0
                              }}
                            />
                          );
                        })}
                        {isFestive && <MiniBronzeTreeBookend height={46} />}
                      </>
                    )}
                  </div>
                  {/* Wooden Plank Ledge */}
                  <div
                    style={{
                      position: 'relative',
                      height: 9,
                      margin: '0 -12px',
                      borderRadius: '0 0 13px 13px',
                      background: isLight
                        ? 'linear-gradient(180deg, #bfa07c 0%, #a2825e 100%)'
                        : 'linear-gradient(180deg, #6e5039 0%, #513927 100%)'
                    }}
                  >
                    {isFestive && (
                      <>
                        <span
                          aria-hidden="true"
                          style={{
                            position: 'absolute',
                            left: 8,
                            top: -2.5,
                            width: 38,
                            height: 4,
                            borderRadius: '6px 6px 2px 2px',
                            background: isLight ? '#ffffff' : 'rgba(238, 234, 226, 0.88)'
                          }}
                        />
                        <span
                          aria-hidden="true"
                          style={{
                            position: 'absolute',
                            right: 10,
                            top: -2.5,
                            width: 32,
                            height: 4,
                            borderRadius: '6px 6px 2px 2px',
                            background: isLight ? '#ffffff' : 'rgba(238, 234, 226, 0.88)'
                          }}
                        />
                      </>
                    )}
                  </div>
                </div>

                {/* Footer Meta */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 13,
                    color: hig.labelSecondary
                  }}
                >
                  <span>
                    {shelfBooks.length} {shelfBooks.length === 1 ? 'book' : 'books'}
                    {savedCount > 0 ? ` · ${savedCount} saved` : ''}
                  </span>
                  <span
                    style={{
                      fontWeight: 600,
                      color: isCurrent ? hig.accentPrimaryText : hig.labelPrimary,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3
                    }}
                  >
                    <span>{isCurrent ? 'Open 3D Shelf' : 'Switch Shelf'}</span>
                    <span aria-hidden="true" style={{ fontSize: 15, lineHeight: 1 }}>
                      ›
                    </span>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
