import React, { useState, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { db, type BookPageEntry, type FormattedBlock, type SavedBook } from '../db';
import { audioManager } from '../audio/SoundSystem';
import {
  detectAutoPageQuarterTurns,
  detectBookPageInteriorBox,
  extractFormattedPageFromCroppedCanvas,
  parseEditableTextToBlocks,
  blocksToEditableText,
  type PageCropBox,
  type OcrProgressUpdate
} from '../ocr/pageOcrFormatter';
import { getHigThemeTokens } from '../styles/higTheme';
import {
  HigCloseButton,
  IconCamera,
  IconPencil,
  IconQuoteCompose,
  IconSyncUpdate,
  IconTrash
} from './HigPrimitives';

export function TypesetBookPageView({
  bookTitle,
  bookAuthor,
  entry,
  compact = false,
  previewCollapsed = false
}: {
  bookTitle: string;
  bookAuthor: string;
  entry: Pick<BookPageEntry, 'pageNumber' | 'chapterTitle' | 'blocks' | 'rawText' | 'dropCap'>;
  compact?: boolean;
  previewCollapsed?: boolean;
}) {
  const blocks: FormattedBlock[] =
    entry.blocks && entry.blocks.length > 0
      ? entry.blocks
      : parseEditableTextToBlocks(entry.rawText || '');

  return (
    <div
      style={{
        background: 'linear-gradient(135deg, #fbf7ec 0%, #f5eedc 60%, #efe6d0 100%)',
        color: '#1e1813',
        borderRadius: 16,
        padding: compact ? '16px 18px 15px' : '22px 26px 20px',
        boxShadow:
          'inset 10px 0 20px rgba(82, 60, 32, 0.06), 0 10px 26px rgba(0, 0, 0, 0.18)',
        border: '1px solid rgba(168, 145, 110, 0.32)',
        position: 'relative',
        maxHeight: previewCollapsed ? 160 : 'none',
        overflow: previewCollapsed ? 'hidden' : 'visible',
        userSelect: previewCollapsed ? 'none' : 'text',
        WebkitUserSelect: previewCollapsed ? 'none' : 'text'
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.10em',
          textTransform: 'uppercase',
          color: '#756754',
          borderBottom: '1px solid rgba(130, 112, 84, 0.18)',
          paddingBottom: 8,
          marginBottom: 13
        }}
      >
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            maxWidth: '46%'
          }}
        >
          {bookAuthor}
        </span>
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            maxWidth: '48%'
          }}
        >
          {bookTitle.split(':')[0]}
        </span>
      </div>

      {entry.chapterTitle && (
        <div
          style={{
            textAlign: 'center',
            fontSize: 13.5,
            fontWeight: 700,
            letterSpacing: '0.07em',
            textTransform: 'uppercase',
            color: '#1e1813',
            marginBottom: 11
          }}
        >
          {entry.chapterTitle}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {blocks.map((blk) => {
          if (blk.type === 'divider') {
            return (
              <div
                key={blk.id}
                style={{
                  textAlign: 'center',
                  color: '#756754',
                  letterSpacing: '0.35em',
                  fontSize: 12,
                  margin: '6px 0'
                }}
              >
                • • •
              </div>
            );
          }

          if (blk.type === 'chapter') {
            return (
              <div
                key={blk.id}
                style={{
                  textAlign: 'center',
                  fontWeight: 700,
                  fontSize: 14.5,
                  margin: '6px 0 4px'
                }}
              >
                {blk.text}
              </div>
            );
          }

          const isVerse = blk.type === 'verse';
          const isQuote = blk.type === 'blockquote';

          return (
            <div
              key={blk.id}
              style={{
                fontFamily: 'var(--font-serif)',
                fontSize: compact ? 14.5 : 15.5,
                lineHeight: 1.66,
                fontStyle: isQuote || isVerse ? 'italic' : 'normal',
                textAlign: isVerse ? 'left' : blk.align === 'center' ? 'center' : 'justify',
                textIndent: blk.indent && !isQuote && !isVerse ? '1.5em' : '0',
                paddingLeft: isQuote || isVerse ? 14 : 0,
                borderLeft: isQuote ? '2px solid rgba(130, 112, 84, 0.38)' : 'none',
                whiteSpace: isVerse ? 'pre-wrap' : 'normal'
              }}
            >
              {blk.text}
            </div>
          );
        })}
      </div>

      {!previewCollapsed && entry.pageNumber && (
        <div
          style={{
            marginTop: 14,
            paddingTop: 7,
            borderTop: '1px solid rgba(130, 112, 84, 0.14)',
            textAlign: 'center',
            fontSize: 11.5,
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
            color: '#756754'
          }}
        >
          p. {entry.pageNumber}
        </div>
      )}

      {previewCollapsed && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 64,
            background:
              'linear-gradient(180deg, rgba(245, 238, 220, 0) 0%, rgba(242, 233, 212, 0.92) 72%, #efe6d0 100%)',
            pointerEvents: 'none'
          }}
        />
      )}
    </div>
  );
}

export function OpenBookStudio({
  book,
  entries,
  currentPageIndex,
  onChangePageIndex,
  isLight,
  isMobile,
  uiPillBorder,
  onCloseBook
}: {
  book: SavedBook;
  entries: BookPageEntry[];
  currentPageIndex: number;
  onChangePageIndex: (idx: number) => void;
  isLight: boolean;
  isMobile: boolean;
  uiPillBorder: string;
  onCloseBook: () => void;
}) {
  const [viewState, setViewState] = useState<'read' | 'frame' | 'compose'>('read');
  const [editingEntryId, setEditingEntryId] = useState<number | null>(null);
  const [draftPageNumber, setDraftPageNumber] = useState('');
  const [draftChapter, setDraftChapter] = useState('');
  const [draftText, setDraftText] = useState('');

  const [rawPhotoUrl, setRawPhotoUrl] = useState<string | null>(null);
  const [orientedPreviewUrl, setOrientedPreviewUrl] = useState<string | null>(null);
  const [quarterTurns, setQuarterTurns] = useState(0);
  const [cropBox, setCropBox] = useState<PageCropBox>({ x: 0.08, y: 0.07, w: 0.84, h: 0.86 });

  const [ocrProgress, setOcrProgress] = useState<OcrProgressUpdate | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);

  const hig = useMemo(() => getHigThemeTokens(isLight), [isLight]);

  const fileInputRef = useRef<HTMLInputElement>(null!);
  const orientedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cropContainerRef = useRef<HTMLDivElement>(null!);
  const dragCornerRef = useRef<'tl' | 'tr' | 'bl' | 'br' | 'move' | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; box: PageCropBox }>({
    x: 0,
    y: 0,
    box: { x: 0.08, y: 0.07, w: 0.84, h: 0.86 }
  });

  const safeIdx = entries.length > 0 ? Math.min(currentPageIndex, entries.length - 1) : 0;
  const activeEntry = entries[safeIdx] ?? null;

  const buildOrientedPageCanvas = useCallback((dataUrl: string, turns: number | 'auto') => {
    const img = new Image();
    img.onload = () => {
      const resolvedTurns = turns === 'auto' ? detectAutoPageQuarterTurns(img) : turns;
      setQuarterTurns(resolvedTurns);

      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;
      const maxDim = 2300;
      const scale = Math.min(1, maxDim / Math.max(natW, natH));
      const dw = Math.max(64, Math.round(natW * scale));
      const dh = Math.max(64, Math.round(natH * scale));

      const cv = document.createElement('canvas');
      const odd = resolvedTurns % 2 !== 0;
      cv.width = odd ? dh : dw;
      cv.height = odd ? dw : dh;

      const ctx = cv.getContext('2d', { willReadFrequently: true })!;
      if (resolvedTurns % 4 === 0) {
        ctx.drawImage(img, 0, 0, dw, dh);
      } else {
        ctx.save();
        ctx.translate(cv.width / 2, cv.height / 2);
        ctx.rotate(((resolvedTurns % 4) * Math.PI) / 2);
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
      }

      orientedCanvasRef.current = cv;
      const prevCv = document.createElement('canvas');
      const pScale = Math.min(1, 900 / Math.max(cv.width, cv.height));
      prevCv.width = Math.round(cv.width * pScale);
      prevCv.height = Math.round(cv.height * pScale);
      prevCv.getContext('2d')!.drawImage(cv, 0, 0, prevCv.width, prevCv.height);

      setOrientedPreviewUrl(prevCv.toDataURL('image/jpeg', 0.86));
      setCropBox(detectBookPageInteriorBox(prevCv));
      setViewState('frame');
    };
    img.src = dataUrl;
  }, []);

  const handlePagePhotoSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setOcrError(null);
    const fr = new FileReader();
    fr.onload = () => {
      const url = String(fr.result);
      setRawPhotoUrl(url);
      buildOrientedPageCanvas(url, 'auto');
    };
    fr.readAsDataURL(file);
  };

  const handleRotatePagePhoto = () => {
    if (!rawPhotoUrl) return;
    audioManager.playButtonHum();
    const next = (quarterTurns + 1) % 4;
    setQuarterTurns(next);
    buildOrientedPageCanvas(rawPhotoUrl, next);
  };

  const handleCropPointerMove = (e: React.PointerEvent) => {
    if (!dragCornerRef.current || !cropContainerRef.current) return;
    const rect = cropContainerRef.current.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const dx = (e.clientX - dragStartRef.current.x) / rect.width;
    const dy = (e.clientY - dragStartRef.current.y) / rect.height;
    const b0 = dragStartRef.current.box;

    if (dragCornerRef.current === 'move') {
      setCropBox({
        ...b0,
        x: Math.max(0, Math.min(1 - b0.w, b0.x + dx)),
        y: Math.max(0, Math.min(1 - b0.h, b0.y + dy))
      });
    } else if (dragCornerRef.current === 'tl') {
      const nx = Math.max(0, Math.min(b0.x + b0.w - 0.14, b0.x + dx));
      const ny = Math.max(0, Math.min(b0.y + b0.h - 0.1, b0.y + dy));
      setCropBox({
        x: nx,
        y: ny,
        w: b0.x + b0.w - nx,
        h: b0.y + b0.h - ny
      });
    } else if (dragCornerRef.current === 'tr') {
      const nw = Math.max(0.14, Math.min(1 - b0.x, b0.w + dx));
      const ny = Math.max(0, Math.min(b0.y + b0.h - 0.1, b0.y + dy));
      setCropBox({
        x: b0.x,
        y: ny,
        w: nw,
        h: b0.y + b0.h - ny
      });
    } else if (dragCornerRef.current === 'bl') {
      const nx = Math.max(0, Math.min(b0.x + b0.w - 0.14, b0.x + dx));
      const nh = Math.max(0.1, Math.min(1 - b0.y, b0.h + dy));
      setCropBox({
        x: nx,
        y: b0.y,
        w: b0.x + b0.w - nx,
        h: nh
      });
    } else if (dragCornerRef.current === 'br') {
      setCropBox({
        ...b0,
        w: Math.max(0.14, Math.min(1 - b0.x, b0.w + dx)),
        h: Math.max(0.1, Math.min(1 - b0.y, b0.h + dy))
      });
    }
  };

  const handleRunFramedOcr = async () => {
    const srcCv = orientedCanvasRef.current;
    if (!srcCv) return;

    audioManager.playButtonHum();
    setOcrError(null);
    setOcrProgress({ stage: 'Reading page…', progress: 0.08 });

    try {
      const res = await extractFormattedPageFromCroppedCanvas(srcCv, cropBox, (u) => {
        setOcrProgress(u);
      });

      if (!res.rawText.trim()) {
        setOcrError('No clear print found inside frame — adjust box or rotate photo.');
        return;
      }

      audioManager.playScanSuccess();
      setEditingEntryId(null);
      setDraftPageNumber(res.pageNumber || '');
      setDraftChapter(res.chapterTitle || '');
      setDraftText(res.rawText);
      setViewState('compose');
    } catch (err) {
      console.error('Page OCR error:', err);
      setOcrError('Could not read photo — try adjusting frame or type a quote.');
    } finally {
      setOcrProgress(null);
    }
  };

  const openBlankQuoteComposer = () => {
    audioManager.playButtonHum();
    setOcrError(null);
    setEditingEntryId(null);
    setDraftPageNumber('');
    setDraftChapter('');
    setDraftText('');
    setViewState('compose');
  };

  const openEditComposer = (entry: BookPageEntry) => {
    audioManager.playButtonHum();
    setOcrError(null);
    setEditingEntryId(entry.id ?? null);
    setDraftPageNumber(entry.pageNumber || '');
    setDraftChapter(entry.chapterTitle || '');
    setDraftText(entry.rawText || blocksToEditableText(entry.blocks || []));
    setViewState('compose');
  };

  const handleSave = async () => {
    if (!book.id || !draftText.trim()) return;
    const blocks = parseEditableTextToBlocks(draftText);
    const cleanRaw = blocksToEditableText(blocks);

    audioManager.playPageTurn();

    if (editingEntryId !== null) {
      await db.entries.update(editingEntryId, {
        pageNumber: draftPageNumber.trim() || undefined,
        chapterTitle: draftChapter.trim() || undefined,
        rawText: cleanRaw,
        blocks
      });
    } else {
      await db.entries.add({
        bookId: book.id,
        pageNumber: draftPageNumber.trim() || undefined,
        chapterTitle: draftChapter.trim() || undefined,
        rawText: cleanRaw,
        blocks,
        isFavorite: true,
        createdAt: Date.now()
      });
      onChangePageIndex(entries.length);
    }

    setViewState('read');
  };

  const handleDeleteCurrent = async () => {
    if (!activeEntry?.id) return;
    audioManager.playButtonHum();
    await db.entries.delete(activeEntry.id);
    if (safeIdx > 0) onChangePageIndex(safeIdx - 1);
  };

  // Guaranteed 44x44pt hit box with crisp 34x34 circular surface inside
  const toolbarHitBtnStyle: React.CSSProperties = {
    width: 44,
    height: 44,
    margin: -3,
    padding: 0,
    border: 'none',
    background: 'transparent',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0
  };

  const toolbarInnerPillStyle: React.CSSProperties = {
    width: 34,
    height: 34,
    borderRadius: '50%',
    border: hig.cardBorder,
    background: hig.subtleFill,
    color: hig.labelPrimary,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center'
  };

  return (
    <div
      className="hig-popover-enter"
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        left: isMobile ? 12 : 'auto',
        right: isMobile ? 12 : 28,
        top:
          isMobile && viewState === 'compose'
            ? 'calc(var(--vv-top, 0px) + max(12px, env(safe-area-inset-top, 0px) + 10px))'
            : isMobile
            ? 'auto'
            : '50%',
        bottom:
          isMobile && viewState === 'compose'
            ? 'auto'
            : isMobile
            ? 'calc(env(safe-area-inset-bottom, 12px) + var(--vv-bottom-offset, 0px) + var(--kb-inset, 0px) + 12px)'
            : 'auto',
        transform: isMobile ? 'none' : 'translateY(-50%)',
        width: isMobile ? 'calc(100vw - 24px)' : 386,
        maxHeight:
          isMobile && viewState === 'compose'
            ? 'calc(var(--vv-height, 100dvh) - env(safe-area-inset-top, 0px) - 24px)'
            : isMobile
            ? '46vh'
            : '78vh',
        display: 'flex',
        flexDirection: 'column',
        background: hig.sheetGlassBg,
        backdropFilter: 'var(--lg-backdrop-strong)',
        WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
        border: isLight ? hig.glassBorder : uiPillBorder,
        borderRadius: 24,
        padding: isMobile ? '14px 16px' : '18px 20px',
        color: hig.labelPrimary,
        boxShadow: hig.sheetShadow,
        zIndex: 82,
        boxSizing: 'border-box'
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePagePhotoSelected}
        style={{ display: 'none' }}
      />

      {/* Header with 44x44pt SF-Symbols Controls */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 12,
          flexShrink: 0
        }}
      >
        <span
          style={{
            fontSize: 15,
            fontWeight: 600,
            letterSpacing: '-0.012em',
            color: hig.labelPrimary
          }}
        >
          {viewState === 'frame'
            ? 'Frame Text to Scan'
            : viewState === 'compose'
            ? editingEntryId !== null
              ? 'Edit Page'
              : 'Save Page or Quote'
            : entries.length > 0
            ? `Page ${safeIdx + 1} of ${entries.length}`
            : 'Saved Pages'}
        </span>

        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          {viewState === 'read' && (
            <>
              <button
                type="button"
                onClick={() => {
                  audioManager.playButtonHum();
                  fileInputRef.current?.click();
                }}
                title="Scan Page Photo"
                aria-label="Scan Page Photo"
                className="hig-press"
                style={toolbarHitBtnStyle}
              >
                <span
                  style={{
                    ...toolbarInnerPillStyle,
                    background: hig.accentPrimarySoft,
                    border: hig.accentPrimaryBorder,
                    color: hig.accentPrimaryText
                  }}
                >
                  <IconCamera size={16} />
                </span>
              </button>

              <button
                type="button"
                onClick={openBlankQuoteComposer}
                title="Type Quote"
                aria-label="Type Quote"
                className="hig-press"
                style={toolbarHitBtnStyle}
              >
                <span style={toolbarInnerPillStyle}>
                  <IconQuoteCompose size={15} />
                </span>
              </button>

              {activeEntry && (
                <>
                  <button
                    type="button"
                    onClick={() => openEditComposer(activeEntry)}
                    title="Edit Text"
                    aria-label="Edit Text"
                    className="hig-press"
                    style={toolbarHitBtnStyle}
                  >
                    <span style={toolbarInnerPillStyle}>
                      <IconPencil size={15} />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDeleteCurrent()}
                    title="Delete Page"
                    aria-label="Delete Page"
                    className="hig-press"
                    style={toolbarHitBtnStyle}
                  >
                    <span
                      style={{
                        ...toolbarInnerPillStyle,
                        color: hig.destructive,
                        background: hig.destructiveSoft,
                        border: hig.destructiveBorder
                      }}
                    >
                      <IconTrash size={15} />
                    </span>
                  </button>
                </>
              )}
            </>
          )}
          <HigCloseButton
            isLight={isLight}
            title="Close Book"
            onClick={() => {
              audioManager.playPageTurn();
              onCloseBook();
            }}
          />
        </div>
      </div>

      {ocrError && (
        <div
          style={{
            fontSize: 12.5,
            color: hig.destructive,
            background: hig.destructiveSoft,
            border: hig.destructiveBorder,
            borderRadius: 12,
            padding: '9px 12px',
            marginBottom: 10
          }}
        >
          {ocrError}
        </div>
      )}

      {/* Full-Screen Page Framing Portal */}
      {viewState === 'frame' &&
        orientedPreviewUrl &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="hig-backdrop-enter"
            onPointerDown={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Frame Text to Scan"
            style={{
              position: 'fixed',
              inset: 0,
              background: hig.scrimBg,
              backdropFilter: 'blur(18px)',
              WebkitBackdropFilter: 'blur(18px)',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              zIndex: 2250,
              padding: isMobile ? 16 : 24,
              boxSizing: 'border-box'
            }}
          >
            <div
              className="hig-popover-enter"
              style={{
                width: '100%',
                maxWidth: 468,
                background: hig.sheetGlassBg,
                backdropFilter: 'var(--lg-backdrop-strong)',
                WebkitBackdropFilter: 'var(--lg-backdrop-strong)',
                border: hig.glassBorder,
                borderRadius: 24,
                padding: isMobile ? '18px 16px' : '22px 24px',
                color: hig.labelPrimary,
                boxShadow: hig.sheetShadow,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                boxSizing: 'border-box'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.015em', color: hig.labelPrimary }}>
                    Frame Text to Scan
                  </div>
                  <div style={{ fontSize: 12.5, color: hig.labelSecondary, marginTop: 2 }}>
                    Keep words upright &amp; crop out margins or opposite page
                  </div>
                </div>
                <HigCloseButton isLight={isLight} onClick={() => setViewState('read')} />
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={handleRotatePagePhoto}
                  className="hig-press"
                  style={{
                    minHeight: 40,
                    padding: '0 13px',
                    borderRadius: 10,
                    background: hig.subtleFill,
                    border: hig.cardBorder,
                    color: hig.labelPrimary,
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6
                  }}
                >
                  <IconSyncUpdate size={14} />
                  <span>Rotate 90°</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    audioManager.playButtonHum();
                    setCropBox({ x: 0.02, y: 0.02, w: 0.96, h: 0.96 });
                  }}
                  className="hig-press"
                  style={{
                    minHeight: 40,
                    padding: '0 13px',
                    borderRadius: 10,
                    background: hig.subtleFill,
                    border: hig.cardBorder,
                    color: hig.labelSecondary,
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: 'pointer'
                  }}
                >
                  Full Frame
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="hig-press"
                  style={{
                    minHeight: 40,
                    padding: '0 13px',
                    borderRadius: 10,
                    background: hig.subtleFill,
                    border: hig.cardBorder,
                    color: hig.labelSecondary,
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: 'pointer'
                  }}
                >
                  Retake
                </button>
              </div>

              {ocrError && (
                <div
                  style={{
                    fontSize: 12.5,
                    color: hig.destructive,
                    background: hig.destructiveSoft,
                    border: hig.destructiveBorder,
                    borderRadius: 11,
                    padding: '8px 12px'
                  }}
                >
                  {ocrError}
                </div>
              )}

              <div
                style={{
                  background: '#0e0b09',
                  borderRadius: 16,
                  padding: 22,
                  display: 'flex',
                  justifyContent: 'center',
                  alignItems: 'center'
                }}
              >
                <div
                  ref={cropContainerRef}
                  onPointerMove={handleCropPointerMove}
                  onPointerUp={() => {
                    dragCornerRef.current = null;
                  }}
                  onPointerLeave={() => {
                    dragCornerRef.current = null;
                  }}
                  style={{
                    position: 'relative',
                    display: 'inline-block',
                    maxHeight: isMobile ? '48vh' : '52vh',
                    borderRadius: 10,
                    touchAction: 'none',
                    userSelect: 'none'
                  }}
                >
                  <img
                    src={orientedPreviewUrl}
                    alt="Page to scan"
                    style={{
                      display: 'block',
                      maxWidth: '100%',
                      maxHeight: isMobile ? '44vh' : '50vh',
                      borderRadius: 10,
                      pointerEvents: 'none'
                    }}
                  />

                  {/* Dim layer clipped to the photo, so handles can extend past the edges unclipped */}
                  <div
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      inset: 0,
                      overflow: 'hidden',
                      borderRadius: 10,
                      pointerEvents: 'none'
                    }}
                  >
                    <div
                      style={{
                        position: 'absolute',
                        left: `${cropBox.x * 100}%`,
                        top: `${cropBox.y * 100}%`,
                        width: `${cropBox.w * 100}%`,
                        height: `${cropBox.h * 100}%`,
                        borderRadius: 4,
                        boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.62)'
                      }}
                    />
                  </div>

                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      dragCornerRef.current = 'move';
                      dragStartRef.current = { x: e.clientX, y: e.clientY, box: { ...cropBox } };
                    }}
                    style={{
                      position: 'absolute',
                      left: `${cropBox.x * 100}%`,
                      top: `${cropBox.y * 100}%`,
                      width: `${cropBox.w * 100}%`,
                      height: `${cropBox.h * 100}%`,
                      border: '2px solid #9ec7a7',
                      borderRadius: 4,
                      cursor: 'move',
                      boxSizing: 'border-box'
                    }}
                  >
                    {(
                      [
                        { id: 'tl', style: { left: -22, top: -22, cursor: 'nwse-resize' } },
                        { id: 'tr', style: { right: -22, top: -22, cursor: 'nesw-resize' } },
                        { id: 'bl', style: { left: -22, bottom: -22, cursor: 'nesw-resize' } },
                        { id: 'br', style: { right: -22, bottom: -22, cursor: 'nwse-resize' } }
                      ] as const
                    ).map((h) => (
                      <div
                        key={h.id}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          dragCornerRef.current = h.id;
                          dragStartRef.current = { x: e.clientX, y: e.clientY, box: { ...cropBox } };
                        }}
                        style={{
                          position: 'absolute',
                          width: 44,
                          height: 44,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          ...h.style
                        }}
                      >
                        <span
                          style={{
                            width: 20,
                            height: 20,
                            borderRadius: '50%',
                            background: '#9ec7a7',
                            border: '2px solid #161311',
                            boxShadow: '0 2px 6px rgba(0,0,0,0.45)'
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {ocrProgress && (
                <div
                  style={{
                    background: hig.accentPrimarySoft,
                    border: hig.accentPrimaryBorder,
                    borderRadius: 12,
                    padding: '9px 12px'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      fontWeight: 600,
                      color: hig.accentPrimaryText,
                      marginBottom: 6
                    }}
                  >
                    <span>{ocrProgress.stage}</span>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {Math.round(ocrProgress.progress * 100)}%
                    </span>
                  </div>
                  <div
                    style={{
                      width: '100%',
                      height: 5,
                      background: isLight ? 'rgba(53,122,75,0.16)' : 'rgba(255,255,255,0.12)',
                      borderRadius: 99
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.round(ocrProgress.progress * 100)}%`,
                        height: '100%',
                        background: hig.accentPrimary,
                        borderRadius: 99,
                        transition: 'width 0.2s ease'
                      }}
                    />
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  disabled={Boolean(ocrProgress)}
                  onClick={() => void handleRunFramedOcr()}
                  className="hig-press"
                  style={{
                    flex: 1,
                    minHeight: 46,
                    padding: '0 18px',
                    borderRadius: 13,
                    background: isLight ? '#1c1815' : hig.accentPrimarySoft,
                    border: isLight ? '1px solid #1c1815' : hig.accentPrimaryBorder,
                    color: isLight ? '#faf6ef' : hig.accentPrimaryText,
                    fontWeight: 600,
                    fontSize: 15,
                    cursor: ocrProgress ? 'wait' : 'pointer'
                  }}
                >
                  {ocrProgress ? 'Reading Page…' : 'Read Words'}
                </button>
                <button
                  type="button"
                  onClick={() => setViewState('read')}
                  className="hig-press"
                  style={{
                    minHeight: 46,
                    padding: '0 18px',
                    borderRadius: 13,
                    background: hig.subtleFill,
                    border: hig.cardBorder,
                    color: hig.labelSecondary,
                    fontWeight: 600,
                    fontSize: 15,
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Body */}
      <div className="seamless-glass-scroll" style={{ overflowY: 'auto', flex: 1, paddingRight: 2 }}>
        {viewState === 'compose' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                placeholder="Page #"
                value={draftPageNumber}
                onChange={(e) => setDraftPageNumber(e.target.value)}
                style={{
                  width: 96,
                  height: 44,
                  padding: '0 12px',
                  background: isLight ? '#ffffff' : hig.inputBg,
                  border: hig.inputBorder,
                  borderRadius: 11,
                  color: hig.labelPrimary,
                  fontSize: 14,
                  outline: 'none'
                }}
              />
              <input
                type="text"
                placeholder="Chapter or Heading (optional)"
                value={draftChapter}
                onChange={(e) => setDraftChapter(e.target.value)}
                style={{
                  flex: 1,
                  height: 44,
                  padding: '0 12px',
                  background: isLight ? '#ffffff' : hig.inputBg,
                  border: hig.inputBorder,
                  borderRadius: 11,
                  color: hig.labelPrimary,
                  fontSize: 14,
                  outline: 'none'
                }}
              />
            </div>

            <textarea
              rows={isMobile ? 4 : 8}
              placeholder="Favorite quote or page text…"
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '12px 14px',
                background: '#f8f2e4',
                color: '#1e1813',
                fontFamily: 'var(--font-serif)',
                border: '1px solid rgba(168, 145, 110, 0.42)',
                borderRadius: 13,
                fontSize: 15,
                lineHeight: 1.58,
                resize: 'vertical',
                outline: 'none'
              }}
            />

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                disabled={!draftText.trim()}
                onClick={() => void handleSave()}
                className="hig-press"
                style={{
                  flex: 1,
                  minHeight: 44,
                  padding: '0 16px',
                  borderRadius: 12,
                  border: draftText.trim() ? hig.accentPrimaryBorder : hig.cardBorder,
                  background: draftText.trim()
                    ? isLight
                      ? '#1c1815'
                      : hig.accentPrimarySoft
                    : hig.subtleFill,
                  color: draftText.trim()
                    ? isLight
                      ? '#faf6ef'
                      : hig.accentPrimaryText
                    : hig.labelTertiary,
                  fontWeight: 600,
                  fontSize: 14.5,
                  cursor: draftText.trim() ? 'pointer' : 'not-allowed'
                }}
              >
                Save Page
              </button>
              <button
                type="button"
                onClick={() => setViewState('read')}
                className="hig-press"
                style={{
                  minHeight: 44,
                  padding: '0 16px',
                  borderRadius: 12,
                  border: hig.cardBorder,
                  background: hig.subtleFill,
                  color: hig.labelSecondary,
                  fontWeight: 600,
                  fontSize: 14.5,
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : entries.length === 0 ? (
          <div
            style={{
              padding: '24px 16px',
              textAlign: 'center',
              background: hig.groupedSectionBg,
              border: `1px dashed ${hig.separator}`,
              borderRadius: 18,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 14
            }}
          >
            <div style={{ fontSize: 13.5, color: hig.labelSecondary }}>
              Capture a favorite page or type a quote
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                onClick={() => {
                  audioManager.playButtonHum();
                  fileInputRef.current?.click();
                }}
                className="hig-press"
                style={{
                  minHeight: 44,
                  padding: '0 16px',
                  borderRadius: 12,
                  background: hig.accentPrimarySoft,
                  border: hig.accentPrimaryBorder,
                  color: hig.accentPrimaryText,
                  fontWeight: 600,
                  fontSize: 13.5,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7
                }}
              >
                <IconCamera size={16} />
                <span>Scan Page</span>
              </button>
              <button
                type="button"
                onClick={openBlankQuoteComposer}
                className="hig-press"
                style={{
                  minHeight: 44,
                  padding: '0 16px',
                  borderRadius: 12,
                  background: hig.subtleFill,
                  border: hig.cardBorder,
                  color: hig.labelPrimary,
                  fontWeight: 600,
                  fontSize: 13.5,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7
                }}
              >
                <IconQuoteCompose size={15} />
                <span>Quote</span>
              </button>
            </div>
          </div>
        ) : (
          activeEntry && (
            <TypesetBookPageView
              bookTitle={book.title}
              bookAuthor={book.author}
              entry={activeEntry}
              compact={isMobile}
            />
          )
        )}
      </div>

      {/* Pagination Footer with 44x44pt Controls */}
      {viewState === 'read' && entries.length > 1 && (
        <div
          style={{
            marginTop: 10,
            paddingTop: 8,
            borderTop: `1px solid ${hig.separator}`,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexShrink: 0
          }}
        >
          <button
            type="button"
            disabled={safeIdx <= 0}
            aria-label="Previous page"
            onClick={() => {
              if (safeIdx > 0) {
                audioManager.playPageTurn();
                onChangePageIndex(safeIdx - 1);
              }
            }}
            className="hig-press"
            style={{
              ...toolbarHitBtnStyle,
              opacity: safeIdx > 0 ? 1 : 0.32,
              cursor: safeIdx > 0 ? 'pointer' : 'not-allowed'
            }}
          >
            <span style={{ ...toolbarInnerPillStyle, fontSize: 18, lineHeight: 1 }}>‹</span>
          </button>

          <span
            style={{
              fontSize: 12.5,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              color: hig.labelSecondary
            }}
          >
            {safeIdx + 1} / {entries.length}
          </span>

          <button
            type="button"
            disabled={safeIdx >= entries.length - 1}
            aria-label="Next page"
            onClick={() => {
              if (safeIdx < entries.length - 1) {
                audioManager.playPageTurn();
                onChangePageIndex(safeIdx + 1);
              }
            }}
            className="hig-press"
            style={{
              ...toolbarHitBtnStyle,
              opacity: safeIdx < entries.length - 1 ? 1 : 0.32,
              cursor: safeIdx < entries.length - 1 ? 'pointer' : 'not-allowed'
            }}
          >
            <span style={{ ...toolbarInnerPillStyle, fontSize: 18, lineHeight: 1 }}>›</span>
          </button>
        </div>
      )}
    </div>
  );
}
