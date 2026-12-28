import React, { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  MultiFormatReader
} from '@zxing/library';
import { HTMLCanvasElementLuminanceSource } from '@zxing/browser';
import { audioManager } from '../audio/SoundSystem';
import {
  buildIsbnCoverCandidates,
  formatStarRatingValue,
  isValidBookBarcode,
  lookupBookByIsbn,
  searchBooksByQuery,
  type ResolvedBookData
} from '../books/bookUtils';
import type { BindingFinish, ReadingStatus, SavedBook } from '../db';
import { SpineScannerModal } from './SpineScannerModal';
import { getHigThemeTokens } from '../styles/higTheme';
import {
  BookCoverImg,
  HigCloseButton,
  HigStarRatingInput,
  HigSwipeSheet,
  IconBarcode,
  IconCamera,
  IconSearch
} from '../components/HigPrimitives';

function hasValidBarcodeChecksum(code: string): boolean {
  if (code.length === 13 && /^\d{13}$/.test(code)) {
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      sum += parseInt(code[i], 10) * (i % 2 === 0 ? 1 : 3);
    }
    const check = (10 - (sum % 10)) % 10;
    return check === parseInt(code[12], 10);
  }
  if (code.length === 12 && /^\d{12}$/.test(code)) {
    let sum = 0;
    for (let i = 0; i < 11; i++) {
      sum += parseInt(code[i], 10) * (i % 2 === 0 ? 3 : 1);
    }
    const check = (10 - (sum % 10)) % 10;
    return check === parseInt(code[11], 10);
  }
  if (code.length === 10 && /^\d{9}[\dX]$/.test(code)) {
    let sum = 0;
    for (let i = 0; i < 9; i++) {
      sum += (10 - i) * parseInt(code[i], 10);
    }
    const last = code[9] === 'X' ? 10 : parseInt(code[9], 10);
    return (sum + last) % 11 === 0;
  }
  return false;
}

function extractValidIsbnFromFreeText(text: string): string | null {
  if (!text) return null;
  const normalized = text
    .replace(/[–—−]/g, '-')
    .replace(/ISBN[-:\s]*/gi, ' ISBN ');

  const eanMatches = normalized.match(/9\s*7\s*[89](?:[-\s]*\d){10}/g) || [];
  for (const m of eanMatches) {
    const digits = m.replace(/\D/g, '');
    if (digits.length === 13 && hasValidBarcodeChecksum(digits)) {
      return digits;
    }
  }

  const isbn10Matches = normalized.match(/ISBN\s*([0-9][-\s0-9]{8,13}[0-9Xx])/gi) || [];
  for (const m of isbn10Matches) {
    const clean = m.replace(/^ISBN\s*/i, '').replace(/[^0-9X]/gi, '').toUpperCase();
    if ((clean.length === 10 || clean.length === 13) && hasValidBarcodeChecksum(clean)) {
      return clean;
    }
  }
  return null;
}

function createConfiguredZxingReader(): MultiFormatReader {
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    BarcodeFormat.CODE_128
  ]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  return reader;
}

function enhanceBarcodeCanvas(srcCanvas: HTMLCanvasElement, dstCanvas: HTMLCanvasElement) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  dstCanvas.width = w;
  dstCanvas.height = h;
  const ctx = dstCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || w < 16 || h < 16) return;
  ctx.drawImage(srcCanvas, 0, 0);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  const lum = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    lum[p] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  }

  const radiusY = Math.max(4, Math.min(14, Math.round(h * 0.01)));
  const colSums = new Int32Array(w);
  const vAvg = new Float32Array(w * h);

  const initMaxY = Math.min(h - 1, radiusY);
  for (let yy = 0; yy <= initMaxY; yy++) {
    const rowOff = yy * w;
    for (let x = 0; x < w; x++) {
      colSums[x] += lum[rowOff + x];
    }
  }

  for (let y = 0; y < h; y++) {
    const yTop = Math.max(0, y - radiusY);
    const yBot = Math.min(h - 1, y + radiusY);
    const count = yBot - yTop + 1;
    const invCount = 1 / count;
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      vAvg[rowOff + x] = colSums[x] * invCount;
    }
    const nextAddY = y + 1 + radiusY;
    const prevRemY = y - radiusY;
    if (nextAddY < h) {
      const addOff = nextAddY * w;
      for (let x = 0; x < w; x++) colSums[x] += lum[addOff + x];
    }
    if (prevRemY >= 0) {
      const remOff = prevRemY * w;
      for (let x = 0; x < w; x++) colSums[x] -= lum[remOff + x];
    }
  }

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const c = vAvg[rowOff + x];
      const xm3 = vAvg[rowOff + Math.max(0, x - 3)];
      const xm2 = vAvg[rowOff + Math.max(0, x - 2)];
      const xp2 = vAvg[rowOff + Math.min(w - 1, x + 2)];
      const xp3 = vAvg[rowOff + Math.min(w - 1, x + 3)];
      const blurH = (xm3 + xm2 + c + xp2 + xp3) * 0.2;
      const sharp = Math.max(0, Math.min(255, Math.round(c + (c - blurH) * 2.25)));
      const di = (rowOff + x) * 4;
      d[di] = sharp;
      d[di + 1] = sharp;
      d[di + 2] = sharp;
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

function tryZxingDecodeCanvas(reader: MultiFormatReader, canvas: HTMLCanvasElement): string | null {
  if (canvas.width < 20 || canvas.height < 12) return null;
  const lumSource = new HTMLCanvasElementLuminanceSource(canvas);

  try {
    const res = reader.decodeWithState(new BinaryBitmap(new GlobalHistogramBinarizer(lumSource)));
    const valid = isValidBookBarcode(res.getText());
    if (valid && hasValidBarcodeChecksum(valid)) return valid;
  } catch {
    // continue
  }

  try {
    const res = reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(lumSource)));
    const valid = isValidBookBarcode(res.getText());
    if (valid && hasValidBarcodeChecksum(valid)) return valid;
  } catch {
    // continue
  }

  return null;
}

interface NativeBarcodeDetector {
  detect(image: ImageBitmapSource): Promise<Array<{ rawValue: string }>>;
}

function createNativeBarcodeDetector(): NativeBarcodeDetector | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const DetectorCtor = (window as any).BarcodeDetector;
  if (!DetectorCtor) return null;
  try {
    return new DetectorCtor({
      formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128']
    });
  } catch {
    try {
      return new DetectorCtor();
    } catch {
      return null;
    }
  }
}

export interface AddBookSavePayload {
  resolvedBook: ResolvedBookData;
  pageCount: number;
  format: string;
  bindingFinish: BindingFinish;
  readingStatus: ReadingStatus;
  rating: number;
  personalNotes: string;
  spineUrl?: string;
  spineDominantColor?: string;
}

export interface EditBookSavePayload {
  bookId: number;
  title: string;
  author: string;
  isbn: string;
  pageCount: number;
  currentPage?: number;
  format: string;
  readingStatus: ReadingStatus;
  rating: number;
  personalNotes: string;
  review: string;
  spineUrl?: string;
  spineDominantColor?: string;
}

interface AddBookModalProps {
  isOpen: boolean;
  isLight: boolean;
  isMobile: boolean;
  uiPillBorder: string;
  bookToEdit?: SavedBook | null;
  onClose: () => void;
  onSaveBook: (payload: AddBookSavePayload) => Promise<void>;
  onUpdateBook?: (payload: EditBookSavePayload) => Promise<void>;
}

export function AddBookModal(props: AddBookModalProps) {
  if (!props.isOpen) return null;
  const modalKey =
    props.bookToEdit?.id !== undefined ? `edit-book-${props.bookToEdit.id}` : 'add-new-book';
  return <AddBookModalInner key={modalKey} {...props} />;
}

function AddBookModalInner({
  isLight,
  isMobile,
  uiPillBorder,
  bookToEdit = null,
  onClose,
  onSaveBook,
  onUpdateBook
}: AddBookModalProps) {
  const isEditMode = Boolean(bookToEdit && bookToEdit.id !== undefined);
  const hig = useMemo(() => getHigThemeTokens(isLight), [isLight]);

  const [isDecodingPhoto, setIsDecodingPhoto] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [queryInput, setQueryInput] = useState(() => bookToEdit?.isbn || '');
  const [searchResults, setSearchResults] = useState<ResolvedBookData[]>([]);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [resolvedBook, setResolvedBook] = useState<ResolvedBookData | null>(null);

  const [fallbackPages, setFallbackPages] = useState<string>(() =>
    bookToEdit?.pageCount ? String(bookToEdit.pageCount) : ''
  );
  const [editCurrentPage, setEditCurrentPage] = useState<string>(() =>
    bookToEdit?.currentPage !== undefined && bookToEdit.currentPage > 0
      ? String(bookToEdit.currentPage)
      : bookToEdit?.readingStatus === 'finished' && bookToEdit?.pageCount
      ? String(bookToEdit.pageCount)
      : ''
  );
  const [fallbackFormat, setFallbackFormat] = useState<string>(
    () => bookToEdit?.format || 'Paperback'
  );
  const [readingStatus, setReadingStatus] = useState<'reading' | 'finished' | 'unread'>(() => {
    const raw = bookToEdit?.readingStatus;
    if (raw === 'finished' || raw === 'unread' || raw === 'reading') return raw;
    return 'reading';
  });
  const [rating, setRating] = useState<number>(() =>
    isEditMode ? (bookToEdit?.rating ?? 0) : 0
  );
  const [userReview, setUserReview] = useState<string>(() => bookToEdit?.personalNotes || '');
  const [bookDescription, setBookDescription] = useState<string>(() => {
    const raw = bookToEdit?.review || '';
    return raw === 'No publisher synopsis recorded.' ? '' : raw;
  });
  const [scannedSpineUrl, setScannedSpineUrl] = useState<string | undefined>(
    () => bookToEdit?.spineUrl
  );
  const [scannedSpineColor, setScannedSpineColor] = useState<string | undefined>(undefined);
  const [isSpineModalOpen, setIsSpineModalOpen] = useState(false);

  const [showManualCreate, setShowManualCreate] = useState(false);
  const [customTitle, setCustomTitle] = useState<string>(() => bookToEdit?.title || '');
  const [customAuthor, setCustomAuthor] = useState<string>(() => bookToEdit?.author || '');
  const [customIsbn, setCustomIsbn] = useState<string>(() => bookToEdit?.isbn || '');

  const photoInputRef = useRef<HTMLInputElement>(null!);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSpineModalOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSpineModalOpen, onClose]);

  const performIsbnLookup = useCallback(async (isbnToLookup: string) => {
    const clean = isbnToLookup.replace(/[^0-9X]/gi, '').trim();
    if (!clean) return;

    setIsLookingUp(true);
    setStatusMsg(null);
    setResolvedBook(null);
    setSearchResults([]);
    setShowManualCreate(false);

    try {
      const found = await lookupBookByIsbn(clean);
      if (found) {
        setResolvedBook(found);
        setCustomTitle(found.title);
        setCustomAuthor(found.author);
        setCustomIsbn(found.isbn);
        setFallbackPages(found.pageCount ? String(found.pageCount) : '320');
        setFallbackFormat(found.format || 'Paperback');
      } else {
        setStatusMsg('Edition not found — enter title below.');
        setShowManualCreate(true);
      }
    } catch {
      setStatusMsg('Lookup unavailable — enter title below.');
      setShowManualCreate(true);
    } finally {
      setIsLookingUp(false);
    }
  }, []);

  const handleSmartLookup = async () => {
    const trimmed = queryInput.trim();
    if (!trimmed) return;
    audioManager.playButtonHum();

    const digitsOnly = trimmed.replace(/^isbn[:\s-]*/i, '').replace(/[-\s]/g, '');
    if (/^\d{9}[\dXx]?$|^\d{12,13}$/.test(digitsOnly)) {
      await performIsbnLookup(digitsOnly);
      return;
    }

    setIsLookingUp(true);
    setStatusMsg(null);
    setResolvedBook(null);
    setShowManualCreate(false);
    try {
      const results = await searchBooksByQuery(trimmed);
      setSearchResults(results);
      if (results.length === 0) {
        setStatusMsg('No matches — enter details manually below.');
        setShowManualCreate(true);
      }
    } catch {
      setStatusMsg('Search unavailable — enter details manually.');
      setShowManualCreate(true);
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleBarcodePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsDecodingPhoto(true);
    setStatusMsg(null);

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = reject;
        fr.readAsDataURL(file);
      });

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = dataUrl;
      });

      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;

      const nativeDetector = createNativeBarcodeDetector();
      if (nativeDetector) {
        try {
          const hits = await nativeDetector.detect(img);
          for (const h of hits) {
            const valid = isValidBookBarcode(h.rawValue || '');
            if (valid && hasValidBarcodeChecksum(valid)) {
              audioManager.playScanSuccess();
              setQueryInput(valid);
              await performIsbnLookup(valid);
              setIsDecodingPhoto(false);
              return;
            }
          }
        } catch {
          // continue
        }
      }

      const zxingReader = createConfiguredZxingReader();
      const cropCv = document.createElement('canvas');
      const workCv = document.createElement('canvas');
      const enhCv = document.createElement('canvas');

      const regions: Array<{ x: number; y: number; w: number; h: number; scales: number[] }> = [
        { x: 0, y: 0, w: 1, h: 1, scales: [1500, 1000, 2100] },
        { x: 0, y: 0.42, w: 1, h: 0.58, scales: [1300, 900] },
        { x: 0.16, y: 0.45, w: 0.84, h: 0.53, scales: [1200, 820] },
        { x: 0, y: 0.45, w: 0.84, h: 0.53, scales: [1200, 820] },
        { x: 0.1, y: 0.18, w: 0.8, h: 0.64, scales: [1200] },
        { x: 0, y: 0, w: 1, h: 0.56, scales: [1200] }
      ];
      const rotations = [0, 90, 270, 180];

      for (const reg of regions) {
        const sx = Math.floor(reg.x * natW);
        const sy = Math.floor(reg.y * natH);
        const sWidth = Math.max(40, Math.floor(reg.w * natW));
        const sHeight = Math.max(40, Math.floor(reg.h * natH));

        if (nativeDetector && (reg.x > 0 || reg.y > 0 || reg.w < 1 || reg.h < 1)) {
          cropCv.width = Math.min(1400, sWidth);
          cropCv.height = Math.max(40, Math.round((sHeight / sWidth) * cropCv.width));
          const cCtx = cropCv.getContext('2d');
          if (cCtx) {
            cCtx.drawImage(img, sx, sy, sWidth, sHeight, 0, 0, cropCv.width, cropCv.height);
            try {
              const hits = await nativeDetector.detect(cropCv);
              for (const h of hits) {
                const valid = isValidBookBarcode(h.rawValue || '');
                if (valid && hasValidBarcodeChecksum(valid)) {
                  audioManager.playScanSuccess();
                  setQueryInput(valid);
                  await performIsbnLookup(valid);
                  setIsDecodingPhoto(false);
                  return;
                }
              }
            } catch {
              // continue
            }
          }
        }

        for (const rot of rotations) {
          if ((rot === 180 || rot === 270) && reg.scales.length === 1) continue;

          for (const maxDim of reg.scales) {
            const ratio = Math.min(1.6, maxDim / Math.max(sWidth, sHeight));
            const sw = Math.max(60, Math.round(sWidth * ratio));
            const sh = Math.max(60, Math.round(sHeight * ratio));

            const odd = rot === 90 || rot === 270;
            workCv.width = odd ? sh : sw;
            workCv.height = odd ? sw : sh;
            const ctx = workCv.getContext('2d', { willReadFrequently: true })!;
            if (rot === 0) {
              ctx.drawImage(img, sx, sy, sWidth, sHeight, 0, 0, sw, sh);
            } else {
              ctx.save();
              ctx.translate(workCv.width / 2, workCv.height / 2);
              ctx.rotate((rot * Math.PI) / 180);
              ctx.drawImage(img, sx, sy, sWidth, sHeight, -sw / 2, -sh / 2, sw, sh);
              ctx.restore();
            }

            const hit = tryZxingDecodeCanvas(zxingReader, workCv);
            if (hit) {
              audioManager.playScanSuccess();
              setQueryInput(hit);
              await performIsbnLookup(hit);
              setIsDecodingPhoto(false);
              return;
            }

            enhanceBarcodeCanvas(workCv, enhCv);
            const enhHit = tryZxingDecodeCanvas(zxingReader, enhCv);
            if (enhHit) {
              audioManager.playScanSuccess();
              setQueryInput(enhHit);
              await performIsbnLookup(enhHit);
              setIsDecodingPhoto(false);
              return;
            }
          }
        }
      }

      try {
        const Tesseract = await import('tesseract.js');
        const ocrScale = Math.min(1, 1500 / Math.max(natW, natH));
        workCv.width = Math.max(120, Math.round(natW * ocrScale));
        workCv.height = Math.max(120, Math.round(natH * ocrScale));
        const oCtx = workCv.getContext('2d', { willReadFrequently: true })!;
        oCtx.drawImage(img, 0, 0, workCv.width, workCv.height);
        enhanceBarcodeCanvas(workCv, enhCv);

        const ocrRes = await Tesseract.recognize(enhCv, 'eng');
        const ocrIsbn = extractValidIsbnFromFreeText(ocrRes?.data?.text || '');
        if (ocrIsbn) {
          audioManager.playScanSuccess();
          setQueryInput(ocrIsbn);
          await performIsbnLookup(ocrIsbn);
          setIsDecodingPhoto(false);
          return;
        }
      } catch {
        // ignore OCR fallback error
      }

      setStatusMsg('No barcode detected in photo — try closer or type ISBN below.');
    } catch {
      setStatusMsg('Could not read photo — type ISBN or title below.');
    } finally {
      setIsDecodingPhoto(false);
    }
  };

  const handleConfirm = async () => {
    if (isEditMode && bookToEdit?.id !== undefined && onUpdateBook) {
      const cleanTitle = customTitle.trim();
      if (!cleanTitle) return;
      const totalPages = Math.max(1, parseInt(fallbackPages, 10) || bookToEdit.pageCount || 300);
      const trimmedCurPage = editCurrentPage.trim();
      const resolvedCurrentPage =
        trimmedCurPage !== ''
          ? Math.max(0, Math.min(totalPages, parseInt(trimmedCurPage, 10) || 0))
          : readingStatus === 'finished'
          ? totalPages
          : readingStatus === 'unread'
          ? 0
          : Math.min(totalPages, bookToEdit.currentPage ?? 0);
      const resolvedStatus: ReadingStatus =
        trimmedCurPage !== '' && resolvedCurrentPage >= totalPages
          ? 'finished'
          : readingStatus;

      await onUpdateBook({
        bookId: bookToEdit.id,
        title: cleanTitle,
        author: customAuthor.trim() || 'Unknown Author',
        isbn: customIsbn.trim(),
        pageCount: totalPages,
        currentPage: resolvedCurrentPage,
        format: fallbackFormat || bookToEdit.format || 'Paperback',
        readingStatus: resolvedStatus,
        rating,
        personalNotes: userReview.trim(),
        review: bookDescription.trim(),
        spineUrl: scannedSpineUrl,
        spineDominantColor: scannedSpineColor
      });
      return;
    }

    const cleanDigits = (customIsbn || queryInput).replace(/[^0-9X]/gi, '').trim();
    let targetBook = resolvedBook;
    if (targetBook) {
      targetBook = {
        ...targetBook,
        title: customTitle.trim() || targetBook.title,
        author: customAuthor.trim() || targetBook.author,
        isbn: cleanDigits || targetBook.isbn
      };
    } else if (showManualCreate && customTitle.trim()) {
      const manualCandidates = cleanDigits ? buildIsbnCoverCandidates(cleanDigits) : [];
      targetBook = {
        title: customTitle.trim(),
        author: customAuthor.trim() || 'Unknown Author',
        isbn: cleanDigits,
        coverUrl: manualCandidates[0] || '',
        coverCandidates: manualCandidates,
        blurb: '',
        pageCount: parseInt(fallbackPages, 10) || 300,
        format: fallbackFormat
      };
    }
    if (!targetBook) return;

    const finalPageCount =
      parseInt(fallbackPages, 10) > 0
        ? parseInt(fallbackPages, 10)
        : targetBook.pageCount || 300;

    await onSaveBook({
      resolvedBook: targetBook,
      pageCount: finalPageCount,
      format: fallbackFormat || targetBook.format || 'Paperback',
      bindingFinish: 'auto',
      readingStatus,
      rating,
      personalNotes: userReview.trim(),
      spineUrl: scannedSpineUrl,
      spineDominantColor: scannedSpineColor
    });
  };

  const canSave = isEditMode
    ? customTitle.trim().length > 0
    : (resolvedBook !== null && (Boolean(resolvedBook.pageCount) || Boolean(fallbackPages))) ||
      (showManualCreate && customTitle.trim().length > 0);

  const hasFormVisible = Boolean(isEditMode || resolvedBook || showManualCreate);

  const inputStyle: React.CSSProperties = {
    width: '100%',
    height: 31,
    boxSizing: 'border-box',
    padding: '0 9px',
    backgroundColor: isLight ? '#ffffff' : hig.inputBg,
    border: hig.inputBorder,
    borderRadius: 8.5,
    color: hig.labelPrimary,
    fontSize: 12.5,
    outline: 'none'
  };

  const renderCompactSpineControl = (compactLabel: string) =>
    scannedSpineUrl ? (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 5,
          height: 31,
          padding: '0 6px',
          borderRadius: 8.5,
          background: hig.subtleFill,
          border: hig.cardBorder,
          boxSizing: 'border-box',
          minWidth: 0
        }}
      >
        <img
          src={scannedSpineUrl}
          alt="Scanned spine"
          style={{
            width: 11,
            height: 23,
            objectFit: 'cover',
            borderRadius: 2,
            border: hig.cardBorder,
            flexShrink: 0
          }}
        />
        <button
          type="button"
          onClick={() => setIsSpineModalOpen(true)}
          className="hig-press"
          style={{
            height: 23,
            padding: '0 6px',
            borderRadius: 6,
            background: 'transparent',
            border: 'none',
            color: hig.accentPrimaryText,
            fontSize: 11,
            fontWeight: 600,
            cursor: 'pointer',
            whiteSpace: 'nowrap'
          }}
        >
          Rescan
        </button>
        <button
          type="button"
          title="Reset to Default Spine"
          aria-label="Reset to Default Spine"
          onClick={() => {
            setScannedSpineUrl(undefined);
            setScannedSpineColor(undefined);
          }}
          className="hig-press"
          style={{
            height: 23,
            padding: '0 5px',
            borderRadius: 6,
            background: 'transparent',
            border: 'none',
            color: hig.labelSecondary,
            fontSize: 11,
            fontWeight: 600,
            cursor: 'pointer'
          }}
        >
          ✕
        </button>
      </div>
    ) : (
      <button
        type="button"
        onClick={() => {
          audioManager.playButtonHum();
          setIsSpineModalOpen(true);
        }}
        className="hig-press"
        style={{
          height: 31,
          padding: '0 9px',
          borderRadius: 8.5,
          background: hig.subtleFill,
          border: `1px dashed ${hig.separator}`,
          color: hig.labelPrimary,
          fontSize: 11.5,
          fontWeight: 600,
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 5,
          whiteSpace: 'nowrap',
          boxSizing: 'border-box'
        }}
      >
        <IconCamera size={13} />
        <span>{compactLabel}</span>
      </button>
    );

  return (
    <>
      <HigSwipeSheet
        isMobile={isMobile}
        zIndex={1000}
        maxWidth={420}
        maxHeightDesktop="92vh"
        uiPillBorder={isLight ? hig.glassBorder : uiPillBorder}
        scrimBg={hig.scrimBg}
        ariaLabel={isEditMode ? 'Edit Book' : 'Add Book'}
        onClose={onClose}
      >
        {/* Pinned Compact Header */}
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: isMobile ? '4px 15px 6px' : '12px 18px 9px',
            borderBottom: '1px solid rgba(var(--lg-ink), 0.07)'
          }}
        >
          <span
            style={{
              fontSize: 15.5,
              fontWeight: 600,
              letterSpacing: '-0.016em',
              color: hig.labelPrimary
            }}
          >
            {isEditMode ? 'Edit Book' : 'Add Book'}
          </span>
          <HigCloseButton
            isLight={isLight}
            onClick={() => {
              audioManager.playButtonHum();
              onClose();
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
            padding: isMobile ? '8px 14px 11px' : '12px 18px 14px',
            color: hig.labelPrimary,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            boxSizing: 'border-box'
          }}
        >

        {!isEditMode && (
          <>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleBarcodePhotoUpload}
              style={{ display: 'none' }}
            />

            {hasFormVisible ? (
              /* Compact Single-Row Scan + Search Bar once a book is loaded so the entire page fits without scrolling! */
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button
                  type="button"
                  disabled={isDecodingPhoto}
                  onClick={() => {
                    audioManager.playButtonHum();
                    photoInputRef.current?.click();
                  }}
                  title="Scan ISBN Barcode Photo"
                  aria-label="Scan ISBN Barcode Photo"
                  className="hig-press"
                  style={{
                    height: 33,
                    padding: '0 10px',
                    flexShrink: 0,
                    background: hig.accentPrimarySoft,
                    color: hig.accentPrimaryText,
                    border: hig.accentPrimaryBorder,
                    borderRadius: 9.5,
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: 12,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5
                  }}
                >
                  <IconBarcode size={15} />
                  <span>{isDecodingPhoto ? '…' : 'Scan'}</span>
                </button>

                <input
                  type="text"
                  placeholder="ISBN or Book Title…"
                  value={queryInput}
                  onChange={(e) => {
                    setQueryInput(e.target.value);
                    setResolvedBook(null);
                    setStatusMsg(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && queryInput.trim()) {
                      void handleSmartLookup();
                    }
                  }}
                  style={{
                    ...inputStyle,
                    height: 33,
                    flex: 1,
                    borderRadius: 9.5
                  }}
                />

                <button
                  type="button"
                  disabled={isLookingUp || !queryInput.trim()}
                  onClick={() => void handleSmartLookup()}
                  title="Search"
                  aria-label="Search ISBN or Book Title"
                  className="hig-press"
                  style={{
                    width: 33,
                    height: 33,
                    flexShrink: 0,
                    background: queryInput.trim()
                      ? isLight
                        ? '#1c1815'
                        : 'rgba(255, 248, 240, 0.16)'
                      : hig.subtleFill,
                    color: queryInput.trim() ? '#faf6ef' : hig.labelTertiary,
                    border: hig.cardBorder,
                    borderRadius: 9.5,
                    cursor: isLookingUp || !queryInput.trim() ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  {isLookingUp ? '…' : <IconSearch size={14} />}
                </button>
              </div>
            ) : (
              <>
                {/* Tactile Barcode Scan Button */}
                <button
                  type="button"
                  disabled={isDecodingPhoto}
                  onClick={() => {
                    audioManager.playButtonHum();
                    photoInputRef.current?.click();
                  }}
                  className="hig-press"
                  style={{
                    width: '100%',
                    minHeight: 38,
                    padding: '0 14px',
                    background: hig.accentPrimarySoft,
                    color: hig.accentPrimaryText,
                    border: hig.accentPrimaryBorder,
                    borderRadius: 11,
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: 13,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 7
                  }}
                >
                  <IconBarcode size={16} />
                  <span>{isDecodingPhoto ? 'Reading Barcode…' : 'Scan ISBN Barcode Photo'}</span>
                </button>

                {/* Unified ISBN / Title Search Input */}
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    placeholder="ISBN or Book Title…"
                    value={queryInput}
                    onChange={(e) => {
                      setQueryInput(e.target.value);
                      setResolvedBook(null);
                      setStatusMsg(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && queryInput.trim()) {
                        void handleSmartLookup();
                      }
                    }}
                    style={{
                      ...inputStyle,
                      height: 36,
                      fontSize: 13,
                      flex: 1,
                      borderRadius: 10
                    }}
                  />
                  <button
                    type="button"
                    disabled={isLookingUp || !queryInput.trim()}
                    onClick={() => void handleSmartLookup()}
                    title="Search"
                    aria-label="Search ISBN or Book Title"
                    className="hig-press"
                    style={{
                      width: 36,
                      height: 36,
                      flexShrink: 0,
                      background: queryInput.trim()
                        ? isLight
                          ? '#1c1815'
                          : 'rgba(255, 248, 240, 0.16)'
                        : hig.subtleFill,
                      color: queryInput.trim() ? '#faf6ef' : hig.labelTertiary,
                      border: hig.cardBorder,
                      borderRadius: 10,
                      cursor: isLookingUp || !queryInput.trim() ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    {isLookingUp ? '…' : <IconSearch size={15} />}
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {statusMsg && (
          <div
            style={{
              fontSize: 11.5,
              color: hig.destructive,
              background: hig.destructiveSoft,
              border: hig.destructiveBorder,
              borderRadius: 10,
              padding: '6px 10px'
            }}
          >
            {statusMsg}
          </div>
        )}

        {/* Title Search Matches */}
        {searchResults.length > 0 && !resolvedBook && (
          <div
            className="seamless-glass-scroll"
            style={{
              maxHeight: 196,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 5
            }}
          >
            {searchResults.map((item, idx) => (
              <button
                type="button"
                key={`${item.isbn}-${idx}`}
                className="hig-press"
                onClick={() => {
                  audioManager.playButtonHum();
                  if (item.isbn && (!item.pageCount || !item.customHeight || !item.blurb)) {
                    setQueryInput(item.isbn);
                    void performIsbnLookup(item.isbn);
                    return;
                  }
                  setResolvedBook(item);
                  setCustomTitle(item.title);
                  setCustomAuthor(item.author);
                  setCustomIsbn(item.isbn);
                  setFallbackPages(item.pageCount ? String(item.pageCount) : '320');
                  setFallbackFormat(item.format || 'Paperback');
                }}
                style={{
                  display: 'flex',
                  gap: 9,
                  alignItems: 'center',
                  minHeight: 46,
                  padding: '6px 9px',
                  borderRadius: 10,
                  cursor: 'pointer',
                  background: hig.groupedRowBg,
                  border: hig.cardBorder,
                  textAlign: 'left',
                  width: '100%'
                }}
              >
                <BookCoverImg
                  coverUrl={item.coverUrl}
                  coverCandidates={item.coverCandidates}
                  isbn={item.isbn}
                  title={item.title}
                  author={item.author}
                  isLight={isLight}
                  width={26}
                  height={38}
                  borderRadius={4}
                  onResolvedUrl={(workingUrl) => {
                    if (workingUrl && item.coverUrl !== workingUrl) {
                      item.coverUrl = workingUrl;
                    }
                  }}
                />
                <div style={{ flex: 1, overflow: 'hidden' }}>
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: hig.labelPrimary,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}
                  >
                    {item.title}
                  </div>
                  <div style={{ fontSize: 11, color: hig.labelSecondary, marginTop: 1 }}>
                    {item.author}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Inset Grouped Book Details Form (Fits 100% on screen without scrolling!) */}
        {hasFormVisible && (
          <div
            style={{
              background: hig.groupedSectionBg,
              border: hig.cardBorder,
              borderRadius: 14,
              padding: '9px 10px',
              display: 'flex',
              flexDirection: 'column',
              gap: 7
            }}
          >
            {/* Cover Preview + Editable Title & Author */}
            <div style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
              <BookCoverImg
                coverDataUrl={isEditMode ? bookToEdit?.coverDataUrl : resolvedBook?.coverDataUrl}
                coverUrl={isEditMode ? bookToEdit?.coverUrl : resolvedBook?.coverUrl}
                coverCandidates={isEditMode ? undefined : resolvedBook?.coverCandidates}
                isbn={
                  isEditMode
                    ? customIsbn || bookToEdit?.isbn
                    : customIsbn || resolvedBook?.isbn || queryInput
                }
                title={customTitle || (isEditMode ? bookToEdit?.title : resolvedBook?.title)}
                author={customAuthor || (isEditMode ? bookToEdit?.author : resolvedBook?.author)}
                accentColor={
                  isEditMode
                    ? bookToEdit?.extractedColor || bookToEdit?.color
                    : undefined
                }
                isLight={isLight}
                width={43}
                height={66}
                borderRadius={6}
                showTitleFallback
                style={{
                  boxShadow: '0 3px 9px rgba(0,0,0,0.20)',
                  flexShrink: 0
                }}
                onResolvedUrl={(workingUrl) => {
                  if (!isEditMode && resolvedBook && workingUrl && resolvedBook.coverUrl !== workingUrl) {
                    setResolvedBook((prev) => (prev ? { ...prev, coverUrl: workingUrl } : prev));
                  }
                }}
              />

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 0 }}>
                <input
                  type="text"
                  placeholder="Book Title *"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  style={{
                    ...inputStyle,
                    fontWeight: 600
                  }}
                />
                <input
                  type="text"
                  placeholder="Author"
                  value={customAuthor}
                  onChange={(e) => setCustomAuthor(e.target.value)}
                  style={inputStyle}
                />
              </div>
            </div>

            {/* Pages, Current Page (in Edit Mode), Format, ISBN & Spine */}
            {isEditMode ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '0.80fr 0.80fr 1.30fr',
                    gap: 6
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2.5, minWidth: 0 }}>
                    <span style={{ fontSize: 10, color: hig.labelSecondary, fontWeight: 600 }}>
                      Current Page
                    </span>
                    <input
                      className="hig-page-dash-input"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      placeholder="-"
                      aria-label="Current Page"
                      value={editCurrentPage}
                      onChange={(e) => setEditCurrentPage(e.target.value)}
                      style={inputStyle}
                    />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2.5, minWidth: 0 }}>
                    <span style={{ fontSize: 10, color: hig.labelSecondary, fontWeight: 600 }}>
                      Total Pages
                    </span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      placeholder="Pages"
                      aria-label="Total Pages"
                      value={fallbackPages}
                      onChange={(e) => setFallbackPages(e.target.value)}
                      style={inputStyle}
                    />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2.5, minWidth: 0 }}>
                    <span style={{ fontSize: 10, color: hig.labelSecondary, fontWeight: 600 }}>
                      Format
                    </span>
                    <select
                      value={fallbackFormat}
                      onChange={(e) => setFallbackFormat(e.target.value)}
                      className={`hig-select ${isLight ? 'hig-select-light' : 'hig-select-dark'}`}
                      style={{
                        ...inputStyle,
                        fontWeight: 500,
                        cursor: 'pointer'
                      }}
                    >
                      <option value="Paperback">Paperback</option>
                      <option value="Hardcover">Hardcover</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    type="text"
                    placeholder="ISBN"
                    aria-label="ISBN"
                    value={customIsbn}
                    onChange={(e) => setCustomIsbn(e.target.value)}
                    style={{
                      ...inputStyle,
                      flex: 1,
                      fontSize: 12
                    }}
                  />
                  {renderCompactSpineControl('Scan Spine')}
                </div>
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '0.68fr 1.06fr auto',
                  gap: 6,
                  alignItems: 'center'
                }}
              >
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="Pages"
                  aria-label="Pages"
                  value={fallbackPages}
                  onChange={(e) => setFallbackPages(e.target.value)}
                  style={inputStyle}
                />
                <select
                  value={fallbackFormat}
                  onChange={(e) => setFallbackFormat(e.target.value)}
                  className={`hig-select ${isLight ? 'hig-select-light' : 'hig-select-dark'}`}
                  style={{
                    ...inputStyle,
                    fontWeight: 500,
                    cursor: 'pointer'
                  }}
                >
                  <option value="Paperback">Paperback</option>
                  <option value="Hardcover">Hardcover</option>
                </select>
                {renderCompactSpineControl('Spine')}
              </div>
            )}

            {/* Inline Apple Segmented Control: Reading Status */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  fontSize: 11,
                  color: hig.labelSecondary,
                  fontWeight: 600,
                  flexShrink: 0
                }}
              >
                Status
              </span>
              <div
                role="radiogroup"
                aria-label="Reading Status"
                style={{
                  flex: 1,
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 3,
                  padding: 2,
                  borderRadius: 9,
                  background: isLight ? 'rgba(96, 80, 62, 0.09)' : 'rgba(255, 248, 240, 0.06)',
                  border: hig.cardBorder
                }}
              >
                {(
                  [
                    { id: 'reading', label: 'Reading' },
                    { id: 'finished', label: 'Finished' },
                    { id: 'unread', label: 'To Read' }
                  ] as const
                ).map((opt) => {
                  const active = readingStatus === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        audioManager.playButtonHum();
                        setReadingStatus(opt.id);
                      }}
                      className="hig-press"
                      style={{
                        minHeight: 27,
                        padding: '0 6px',
                        borderRadius: 7,
                        border: active
                          ? isLight
                            ? '1px solid rgba(96, 80, 62, 0.14)'
                            : '1px solid rgba(255, 248, 240, 0.34)'
                          : '1px solid transparent',
                        background: active
                          ? isLight
                            ? '#ffffff'
                            : 'rgba(245, 240, 232, 0.20)'
                          : 'transparent',
                        boxShadow:
                          active && isLight ? '0 1.5px 5px rgba(42, 31, 20, 0.09)' : 'none',
                        color: active ? hig.labelPrimary : hig.labelSecondary,
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Interactive Half-Star Rating Row (Unfilled by default on new books; click twice for half star!) */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                minHeight: 31
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 11, color: hig.labelSecondary, fontWeight: 600 }}>
                  Rating
                </span>
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    fontVariantNumeric: 'tabular-nums',
                    color: rating > 0 ? hig.accentWarm : hig.labelTertiary
                  }}
                >
                  {rating > 0 ? `${formatStarRatingValue(rating)} ★` : 'Unrated'}
                </span>
              </div>
              <HigStarRatingInput
                value={rating}
                size={18}
                buttonWidth={30}
                buttonHeight={31}
                filledColor={hig.accentWarm}
                emptyColor={isLight ? 'rgba(96, 80, 62, 0.20)' : 'rgba(255, 248, 240, 0.20)'}
                onChange={(next) => {
                  audioManager.playButtonHum();
                  setRating(next);
                }}
              />
            </div>

            {/* Personal Review */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
              <span style={{ fontSize: 10.5, color: hig.labelSecondary, fontWeight: 600 }}>
                Notes &amp; Review
              </span>
              <textarea
                rows={2}
                placeholder="Write your thoughts or review…"
                value={userReview}
                onChange={(e) => setUserReview(e.target.value)}
                style={{
                  width: '100%',
                  height: isEditMode ? 45 : 48,
                  boxSizing: 'border-box',
                  padding: '5px 9px',
                  backgroundColor: isLight ? '#ffffff' : hig.inputBg,
                  border: hig.inputBorder,
                  borderRadius: 8.5,
                  color: hig.labelPrimary,
                  fontSize: 12,
                  lineHeight: 1.35,
                  fontFamily: 'inherit',
                  resize: 'none',
                  outline: 'none'
                }}
              />
            </div>

            {/* Editable Synopsis when editing an existing book */}
            {isEditMode && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
                <span style={{ fontSize: 10.5, color: hig.labelSecondary, fontWeight: 600 }}>
                  Description
                </span>
                <textarea
                  rows={2}
                  placeholder="Book synopsis or description…"
                  value={bookDescription}
                  onChange={(e) => setBookDescription(e.target.value)}
                  style={{
                    width: '100%',
                    height: 45,
                    boxSizing: 'border-box',
                    padding: '5px 9px',
                    backgroundColor: isLight ? '#ffffff' : hig.inputBg,
                    border: hig.inputBorder,
                    borderRadius: 8.5,
                    color: hig.labelSecondary,
                    fontSize: 12,
                    lineHeight: 1.35,
                    fontFamily: 'inherit',
                    resize: 'none',
                    outline: 'none'
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Primary Confirm CTA */}
        <button
          type="button"
          disabled={!canSave}
          onClick={() => void handleConfirm()}
          className="hig-press"
          style={{
            width: '100%',
            minHeight: 38,
            padding: '0 14px',
            background: canSave
              ? isLight
                ? '#1c1815'
                : 'rgba(245, 240, 232, 0.22)'
              : hig.subtleFill,
            color: canSave ? '#faf6ef' : hig.labelTertiary,
            border: canSave
              ? isLight
                ? '1px solid #1c1815'
                : '1px solid rgba(255, 248, 240, 0.34)'
              : hig.cardBorder,
            borderRadius: 12,
            cursor: canSave ? 'pointer' : 'not-allowed',
            fontWeight: 600,
            fontSize: 13.5
          }}
        >
          {isEditMode ? 'Save Changes' : 'Place on Shelf'}
        </button>
        </div>
      </HigSwipeSheet>

      <SpineScannerModal
        isOpen={isSpineModalOpen}
        isLight={isLight}
        onCancel={() => setIsSpineModalOpen(false)}
        onConfirmSpine={(spineUrl, domColor) => {
          setScannedSpineUrl(spineUrl);
          setScannedSpineColor(domColor);
          setIsSpineModalOpen(false);
        }}
      />
    </>
  );
}
