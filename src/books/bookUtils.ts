import * as THREE from 'three';
import { db, type SavedBook, type FoilStyle } from '../db';

export const BOOKS_PER_SHELF = 36;
export const SHELF_HEIGHT_GAP = 3.3;
export const SHELF_DEPTH = 2.4;
export const SHELF_THICKNESS = 0.22;
export const SHELF_WIDTH = 13.2;
export const BOOK_GAP = 0.03;
export const DEFINITIVE_SHELF_Z = 14.2 * 0.7; // 9.94 minimum intimate close-up distance

export function formatStarRatingValue(rating: number): string {
  const norm = Math.round((Number(rating) || 0) * 2) / 2;
  if (norm <= 0) return 'Unrated';
  return Number.isInteger(norm) ? String(norm) : norm.toFixed(1);
}

export interface AdaptiveShelfFraming {
  camX: number;
  camY: number;
  camZ: number;
  lookX: number;
  lookY: number;
}

export function computeAdaptiveShelfFraming(
  books: SavedBook[],
  bookShelfPositions: Map<number, { x: number; row: number }>,
  totalShelves: number,
  viewportAspect: number,
  bookendRightSpan = 0.36
): AdaptiveShelfFraming {
  if (books.length === 0) {
    return { camX: 0, camY: 0.15, camZ: DEFINITIVE_SHELF_Z, lookX: 0, lookY: 0 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const rowMaxX = new Map<number, number>();
  const rowsWithBooks = new Set<number>();
  let matched = 0;

  for (const b of books) {
    if (b.id === undefined) continue;
    const p = bookShelfPositions.get(b.id);
    if (!p) continue;
    const dim = getBookDimensions(b);
    const sTopY = (p.row - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 + SHELF_THICKNESS / 2;
    const leftEdge = p.x - dim.thickness / 2;
    const rightEdge = p.x + dim.thickness / 2;

    minX = Math.min(minX, leftEdge);
    maxX = Math.max(maxX, rightEdge);
    minY = Math.min(minY, sTopY - 0.12);
    maxY = Math.max(maxY, sTopY + dim.height + 0.16);
    rowsWithBooks.add(p.row);
    rowMaxX.set(p.row, Math.max(rowMaxX.get(p.row) ?? -Infinity, rightEdge));
    matched++;
  }

  if (matched === 0) {
    return { camX: 0, camY: 0.15, camZ: DEFINITIVE_SHELF_Z, lookX: 0, lookY: 0 };
  }

  // Include room for the sculpted brass or festive bronze Christmas tree bookend sitting to the right of populated rows
  for (const rRight of rowMaxX.values()) {
    maxX = Math.max(maxX, Math.min(SHELF_WIDTH / 2 - 0.05, rRight + bookendRightSpan));
  }

  const safeAspect = Math.max(0.32, viewportAspect || 1);
  const tanHalfV = Math.tan((22.5 * Math.PI) / 180); // 45° vertical FOV
  const tanHalfH = tanHalfV * safeAspect;

  const centerX = THREE.MathUtils.clamp((minX + maxX) * 0.5, -2.4, 2.4);
  const halfSpanX = (maxX - minX) * 0.5 + 0.50;
  const halfSpanY = (maxY - minY) * 0.5 + 0.52;

  const zBookFront = 0.92;
  const zForWidth = zBookFront + halfSpanX / Math.max(0.14, tanHalfH * 0.92);
  const zForHeight = zBookFront + halfSpanY / (tanHalfV * 0.72);

  const camZ = THREE.MathUtils.clamp(
    Math.max(DEFINITIVE_SHELF_Z, zForWidth, zForHeight),
    DEFINITIVE_SHELF_Z,
    43.0
  );

  const midRow = Math.floor(totalShelves / 2);
  const onlyMiddleRow = rowsWithBooks.size === 1 && rowsWithBooks.has(midRow);
  const lookY = onlyMiddleRow
    ? 0.0
    : THREE.MathUtils.clamp((minY + maxY) * 0.5 - 0.08, -5.0, 5.0);

  const blendCenter = camZ > DEFINITIVE_SHELF_Z + 0.25 ? centerX * 0.65 : 0;

  return {
    camX: blendCenter,
    camY: lookY + 0.15,
    camZ,
    lookX: blendCenter,
    lookY
  };
}

export function getBookcaseFloorY(shelfCount: number): number {
  return -((shelfCount - 1) / 2) * SHELF_HEIGHT_GAP - 1.67;
}

export interface ResolvedBookData {
  title: string;
  author: string;
  isbn: string;
  coverUrl: string;
  coverCandidates?: string[];
  coverDataUrl?: string;
  blurb: string;
  pageCount?: number;
  format?: string;
  customHeight?: number;
  customDepth?: number;
  customThickness?: number;
}

export interface BookDimensions {
  thickness: number;
  height: number;
  depth: number;
  pageHeight: number;
  isHardcover: boolean;
  overhangY: number;
}

export function getFoilColors(hex: string, foilStyle: FoilStyle = 'auto') {
  const c = new THREE.Color(hex || '#3d3028');
  const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;

  if (foilStyle === 'gold') {
    return {
      text: '#f3d999',
      mutedText: 'rgba(243, 217, 153, 0.82)',
      border: 'rgba(235, 196, 108, 0.65)',
      shadow: 'rgba(0, 0, 0, 0.88)',
      isMetallic: true
    };
  }
  if (foilStyle === 'silver') {
    return {
      text: '#eef2f6',
      mutedText: 'rgba(238, 242, 246, 0.82)',
      border: 'rgba(215, 224, 234, 0.6)',
      shadow: 'rgba(0, 0, 0, 0.85)',
      isMetallic: true
    };
  }
  if (foilStyle === 'ink') {
    const darkInk = lum > 0.45;
    return darkInk
      ? {
          text: '#1c1917',
          mutedText: 'rgba(28, 25, 23, 0.76)',
          border: 'rgba(28, 25, 23, 0.34)',
          shadow: 'rgba(255, 255, 255, 0.35)',
          isMetallic: false
        }
      : {
          text: '#faf6ee',
          mutedText: 'rgba(250, 246, 238, 0.78)',
          border: 'rgba(250, 246, 238, 0.34)',
          shadow: 'rgba(0, 0, 0, 0.75)',
          isMetallic: false
        };
  }

  if (lum < 0.34) {
    return {
      text: '#edd7a1',
      mutedText: 'rgba(237, 215, 161, 0.80)',
      border: 'rgba(225, 188, 114, 0.55)',
      shadow: 'rgba(0, 0, 0, 0.9)',
      isMetallic: true
    };
  } else if (lum < 0.68) {
    return {
      text: '#fffdf7',
      mutedText: 'rgba(255, 253, 247, 0.82)',
      border: 'rgba(255, 253, 247, 0.42)',
      shadow: 'rgba(0, 0, 0, 0.72)',
      isMetallic: true
    };
  } else {
    return {
      text: '#1c1917',
      mutedText: 'rgba(28, 25, 23, 0.75)',
      border: 'rgba(28, 25, 23, 0.32)',
      shadow: 'rgba(255, 255, 255, 0.4)',
      isMetallic: false
    };
  }
}

export function getIsbnVariants(isbn: string): string[] {
  const clean = isbn.replace(/[^0-9X]/gi, '').toUpperCase();
  if (!clean) return [];
  const variants = [clean];

  if (clean.length === 13 && clean.startsWith('978')) {
    const core = clean.slice(3, 12);
    let sum = 0;
    for (let i = 0; i < 9; i++) {
      sum += (10 - i) * parseInt(core[i], 10);
    }
    const rem = (11 - (sum % 11)) % 11;
    const check = rem === 10 ? 'X' : String(rem);
    variants.push(core + check);
  } else if (clean.length === 10) {
    const core = '978' + clean.slice(0, 9);
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      sum += parseInt(core[i], 10) * (i % 2 === 0 ? 1 : 3);
    }
    const check = (10 - (sum % 10)) % 10;
    variants.push(core + String(check));
  }
  return [...new Set(variants)];
}

export function isValidBookBarcode(raw: string): string | null {
  const digits = raw.replace(/[^0-9X]/gi, '').toUpperCase();
  // Standard EAN-13 Bookland ISBN (978 or 979)
  if (digits.length === 13 && (digits.startsWith('978') || digits.startsWith('979'))) {
    return digits;
  }
  // EAN-13 + 5-digit price add-on concatenated
  if (digits.length === 18 && (digits.startsWith('978') || digits.startsWith('979'))) {
    return digits.slice(0, 13);
  }
  // ISBN-10
  if (digits.length === 10 && /^[0-9]{9}[0-9X]$/.test(digits)) {
    return digits;
  }
  // 12-digit UPC-A on older mass-market paperbacks
  if (digits.length === 12 && /^[0-9]{12}$/.test(digits)) {
    return digits;
  }
  return null;
}

export function parseDimensionUnit(str?: string): number | null {
  if (!str) return null;
  const match = str.toLowerCase().match(/([\d.]+)\s*(cm|mm|in|inches|inch)?/);
  if (!match) return null;
  const val = parseFloat(match[1]);
  const unit = match[2] || 'cm';
  if (unit.startsWith('in')) return val * 2.54;
  if (unit === 'mm') return val / 10;
  return val;
}

export function parseThreePartDimensions(dimStr?: string) {
  if (!dimStr) return null;
  const isInch = dimStr.toLowerCase().includes('in');
  const nums = dimStr.match(/[\d.]+/g)?.map(Number);
  if (!nums || nums.length < 2) return null;
  const factor = isInch ? 2.54 : 1.0;

  if (nums.length >= 3) {
    return {
      heightCm: Math.max(nums[0], nums[1]) * factor,
      depthCm: Math.min(nums[0], nums[1]) * factor,
      thicknessCm: nums[2] * factor,
    };
  } else if (nums.length === 2) {
    return {
      heightCm: Math.max(nums[0], nums[1]) * factor,
      depthCm: Math.min(nums[0], nums[1]) * factor,
      thicknessCm: null,
    };
  }
  return null;
}

export function getBookDimensions(book: SavedBook): BookDimensions {
  const fmt = (book.format || '').toLowerCase();
  const isHardcover =
    fmt.includes('hard') ||
    fmt.includes('bound') ||
    fmt.includes('cloth') ||
    fmt.includes('leather') ||
    fmt.includes('tapa dura') ||
    fmt.includes('cartoné') ||
    fmt.includes('cartone');
  const overhangY = isHardcover ? 0.065 : 0;

  if (book.customHeight && book.customThickness && book.customDepth) {
    const baseH = book.customHeight;
    return {
      thickness: book.customThickness,
      height: baseH + overhangY * 2,
      depth: book.customDepth,
      pageHeight: baseH,
      isHardcover,
      overhangY
    };
  }

  const pages = Math.max(book.pageCount || 300, 16);

  const thickness = book.customThickness ?? Math.min(
    Math.max((pages * 0.00058) + (isHardcover ? 0.08 : 0.032), 0.13),
    0.95
  );

  let baseHeight = book.customHeight ?? 2.12;
  if (!book.customHeight) {
    if (pages > 850) baseHeight = 2.45;
    else if (pages > 550) baseHeight = 2.32;
    else if (pages < 200) baseHeight = 1.95;
    else if (pages < 350) baseHeight = 2.08;
  }

  const outerHeight = baseHeight + overhangY * 2;
  const depth = book.customDepth ?? (1.48 + thickness * 0.08);

  return {
    thickness,
    height: outerHeight,
    depth,
    pageHeight: baseHeight,
    isHardcover,
    overhangY
  };
}

// Memory-cached rich cover color & local compressed cover bitmap cache (0ms Cover Table & immune to spine-update reloads!)
const coverColorCache = new Map<string, string>();
const inflightColorPromises = new Map<string, Promise<string>>();
const coverDataUrlCache = new Map<string, string>();
const inflightCoverCachePromises = new Map<string, Promise<string | null>>();
const invalidCoverUrls = new Set<string>();
const prewarmedImageElements = new Map<string, HTMLImageElement>();

export function upgradeBookCoverUrl(rawUrl?: string): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('data:')) return rawUrl;
  let u = rawUrl.trim().replace(/^http:\/\//i, 'https://');

  if (u.includes('books.google.') || u.includes('googleapis.com')) {
    u = u.replace(/&edge=curl/gi, '').replace(/\?edge=curl&/gi, '?');
    if (/[?&]zoom=[15]\b/.test(u)) {
      u = u.replace(/([?&]zoom=)[15]\b/, '$12');
    }
  } else if (u.includes('covers.openlibrary.org')) {
    u = u.replace(/-[SM]\.jpg(\?.*)?$/i, '-L.jpg$1');
  } else if (u.includes('mzstatic.com')) {
    u = u.replace(/\/\d+x\d+bb\.(jpg|webp|png)$/i, '/900x900bb.$1');
  }
  return u;
}

export function isKnownInvalidCoverUrl(url?: string): boolean {
  if (!url) return false;
  return invalidCoverUrls.has(url) || invalidCoverUrls.has(upgradeBookCoverUrl(url));
}

export function markCoverUrlInvalid(url?: string): void {
  if (!url || url.startsWith('data:')) return;
  invalidCoverUrls.add(url);
  const upgraded = upgradeBookCoverUrl(url);
  if (upgraded) invalidCoverUrls.add(upgraded);
}

function isBooklandIsbn13(digits: string): boolean {
  return /^(978|979)\d{10}$/.test(digits);
}

function expandGoogleCoverVariants(rawUrl?: string): string[] {
  if (!rawUrl) return [];
  const cleanHttps = rawUrl
    .trim()
    .replace(/^http:\/\//i, 'https://')
    .replace(/&edge=curl/gi, '')
    .replace(/\?edge=curl&/gi, '?');
  const upgraded = upgradeBookCoverUrl(rawUrl);
  if (upgraded && upgraded !== cleanHttps) {
    return [upgraded, cleanHttps];
  }
  return upgraded ? [upgraded] : [];
}

export function buildIsbnCoverCandidates(
  rawIsbn?: string | string[],
  primaryUrls?: Array<string | undefined>
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const pushUrl = (u?: string) => {
    if (!u) return;
    const trimmed = u.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith('data:') && isKnownInvalidCoverUrl(trimmed)) return;
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  for (const p of primaryUrls || []) {
    if (!p) continue;
    if (p.startsWith('data:')) {
      pushUrl(p);
    } else if (p.includes('books.google.') || p.includes('googleapis.com')) {
      for (const gv of expandGoogleCoverVariants(p)) pushUrl(gv);
    } else {
      pushUrl(upgradeBookCoverUrl(p));
    }
  }

  const rawList = Array.isArray(rawIsbn) ? rawIsbn : rawIsbn ? [rawIsbn] : [];
  const allVariants: string[] = [];
  for (const r of rawList) {
    for (const v of getIsbnVariants(r)) {
      if (!allVariants.includes(v)) allVariants.push(v);
    }
  }

  const isbn13s = allVariants.filter((v) => isBooklandIsbn13(v));
  const isbn10s = allVariants.filter((v) => /^\d{9}[\dX]$/.test(v));

  // 1. Casa del Libro High-Res WebP CDN (CORS *, covers Spanish 978-84, 979-13 & major international 978 editions)
  for (const i13 of isbn13s) {
    pushUrl(buildCasaDelLibroCoverUrl(i13));
  }
  // 2. Amazon Direct ISBN-10 Cover CDN (CORS *, high-res 500px JPEG; 1x1 GIF misses are rejected by >8px dimension check)
  for (const i10 of isbn10s) {
    pushUrl(`https://m.media-amazon.com/images/P/${i10}.01._SCLZZZZZZZ_SX500_.jpg`);
  }
  // 3. AbeBooks ISBN-13 Cover CDN (CORS *, supports both 978 and 979-13 ISBNs)
  for (const i13 of isbn13s) {
    pushUrl(`https://pictures.abebooks.com/isbn/${i13}-us-300.jpg`);
  }
  // 4. OpenLibrary ISBN Cover CDN (CORS *, returns 404 on miss with ?default=false)
  for (const id of isbn13s.length > 0 ? isbn13s : isbn10s) {
    pushUrl(`https://covers.openlibrary.org/b/isbn/${id}-L.jpg?default=false`);
  }

  return out;
}

function probeSingleCoverUrl(url: string, timeoutMs = 2600): Promise<string | null> {
  if (!url || isKnownInvalidCoverUrl(url)) return Promise.resolve(null);
  if (url.startsWith('data:') || coverDataUrlCache.has(url) || prewarmedImageElements.has(url)) {
    return Promise.resolve(url);
  }
  if (typeof Image === 'undefined') return Promise.resolve(url);

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const img = new Image();
    img.decoding = 'async';
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.onload = () => {
      const nw = img.naturalWidth || img.width;
      const nh = img.naturalHeight || img.height;
      // Reject OpenLibrary & Amazon 1x1 blank pixel responses and tiny broken placeholder glyphs
      if (nw <= 8 || nh <= 8) {
        markCoverUrlInvalid(url);
        finish(null);
        return;
      }
      prewarmedImageElements.set(url, img);
      finish(url);
    };
    img.onerror = () => {
      markCoverUrlInvalid(url);
      finish(null);
    };
    img.src = url;
  });
}

export async function probeFirstValidCoverUrl(
  candidates: string[],
  timeoutMs = 2600
): Promise<string> {
  const clean = candidates.filter((u) => Boolean(u) && !isKnownInvalidCoverUrl(u));
  if (clean.length === 0) return '';
  // Launch probes in parallel so fallback candidates are already decoded if candidate[0] 404s
  const probes = clean.map((u) => probeSingleCoverUrl(u, timeoutMs));
  for (const p of probes) {
    const hit = await p;
    if (hit) return hit;
  }
  return '';
}

export function getInstantCoverSrc(
  book: Pick<SavedBook, 'coverDataUrl' | 'coverUrl'> & { isbn?: string }
): string {
  if (book.coverDataUrl) return book.coverDataUrl;
  if (book.coverUrl && !isKnownInvalidCoverUrl(book.coverUrl)) {
    const upgraded = upgradeBookCoverUrl(book.coverUrl);
    return coverDataUrlCache.get(upgraded) || coverDataUrlCache.get(book.coverUrl) || upgraded;
  }
  if (book.isbn) {
    const fallbackCandidates = buildIsbnCoverCandidates(book.isbn);
    for (const cand of fallbackCandidates) {
      if (coverDataUrlCache.has(cand)) return coverDataUrlCache.get(cand)!;
    }
    if (fallbackCandidates.length > 0) return fallbackCandidates[0];
  }
  return '';
}

function tryLoadAndCompressSingleCover(rawCoverUrl: string): Promise<string | null> {
  const coverUrl = upgradeBookCoverUrl(rawCoverUrl);
  if (!coverUrl || isKnownInvalidCoverUrl(coverUrl)) return Promise.resolve(null);
  if (coverUrl.startsWith('data:')) return Promise.resolve(coverUrl);
  if (coverDataUrlCache.has(coverUrl)) {
    return Promise.resolve(coverDataUrlCache.get(coverUrl)!);
  }
  if (inflightCoverCachePromises.has(coverUrl)) {
    return inflightCoverCachePromises.get(coverUrl)!;
  }

  const promise = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      const nw = img.naturalWidth || img.width;
      const nh = img.naturalHeight || img.height;
      // OpenLibrary & Amazon return a 1x1 blank pixel when an ISBN has no cover; reject it so covers never turn blank!
      if (nw <= 8 || nh <= 8) {
        markCoverUrlInvalid(coverUrl);
        markCoverUrlInvalid(rawCoverUrl);
        resolve(null);
        return;
      }

      try {
        const maxW = 720;
        const maxH = 1080;
        const scale = Math.min(1, maxW / nw, maxH / nh);
        const cw = Math.max(40, Math.round(nw * scale));
        const ch = Math.max(60, Math.round(nh * scale));
        const cv = document.createElement('canvas');
        cv.width = cw;
        cv.height = ch;
        const ctx = cv.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, cw, ch);
          const dataUrl = cv.toDataURL('image/jpeg', 0.92);
          coverDataUrlCache.set(coverUrl, dataUrl);
          if (rawCoverUrl) coverDataUrlCache.set(rawCoverUrl, dataUrl);
          resolve(dataUrl);
          return;
        }
      } catch {
        // Non-CORS host: still pre-warm decoded image in memory for instant Cover Table display
      }

      prewarmedImageElements.set(coverUrl, img);
      resolve(null);
    };
    img.onerror = () => {
      // Fallback: check without crossOrigin in case host simply lacked CORS headers
      const plainImg = new Image();
      plainImg.decoding = 'async';
      plainImg.onload = () => {
        if ((plainImg.naturalWidth || 0) <= 8 || (plainImg.naturalHeight || 0) <= 8) {
          markCoverUrlInvalid(coverUrl);
          markCoverUrlInvalid(rawCoverUrl);
        } else {
          prewarmedImageElements.set(coverUrl, plainImg);
        }
        resolve(null);
      };
      plainImg.onerror = () => {
        markCoverUrlInvalid(coverUrl);
        markCoverUrlInvalid(rawCoverUrl);
        resolve(null);
      };
      plainImg.src = coverUrl;
    };
    img.src = coverUrl;
  });

  inflightCoverCachePromises.set(coverUrl, promise);
  promise.finally(() => inflightCoverCachePromises.delete(coverUrl));
  return promise;
}

export async function cacheBookCoverLocally(
  rawCoverUrl: string,
  bookId?: number,
  isbn?: string,
  extraCandidates?: string[]
): Promise<string | null> {
  const candidates = buildIsbnCoverCandidates(isbn, [rawCoverUrl, ...(extraCandidates || [])]);
  for (const cand of candidates) {
    const dataUrl = await tryLoadAndCompressSingleCover(cand);
    if (dataUrl) {
      if (rawCoverUrl && cand !== rawCoverUrl) {
        coverDataUrlCache.set(rawCoverUrl, dataUrl);
      }
      if (bookId !== undefined) {
        db.books.update(bookId, { coverUrl: cand, coverDataUrl: dataUrl }).catch(() => {});
      }
      return dataUrl;
    }
    if (prewarmedImageElements.has(upgradeBookCoverUrl(cand))) {
      if (bookId !== undefined && cand !== rawCoverUrl) {
        db.books.update(bookId, { coverUrl: cand }).catch(() => {});
      }
      return null;
    }
  }

  // All candidates failed: clear broken coverUrl on saved book so UI never attempts a dead 404 URL again
  if (bookId !== undefined && rawCoverUrl && isKnownInvalidCoverUrl(rawCoverUrl)) {
    db.books.update(bookId, { coverUrl: '' }).catch(() => {});
  }
  return null;
}

export function prewarmBookCovers(books: SavedBook[]): void {
  for (const b of books) {
    if (!b.coverDataUrl && (b.coverUrl || b.isbn)) {
      cacheBookCoverLocally(b.coverUrl || '', b.id, b.isbn).catch(() => {});
    }
  }
}

export async function extractRichCoverColor(coverUrl: string, fallback: string, bookId?: number): Promise<string> {
  if (!coverUrl) return fallback;
  if (coverColorCache.has(coverUrl)) {
    return coverColorCache.get(coverUrl)!;
  }
  if (inflightColorPromises.has(coverUrl)) {
    return inflightColorPromises.get(coverUrl)!;
  }

  const promise = new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      try {
        const cv = document.createElement('canvas');
        cv.width = 24;
        cv.height = 24;
        const ctx = cv.getContext('2d');
        if (!ctx) {
          resolve(fallback);
          return;
        }
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;

        let rSum = 0, gSum = 0, bSum = 0, weightSum = 0;
        // Sample interior pixels (skip 2px outer border which is often white/black scan margin)
        for (let y = 2; y < 22; y++) {
          for (let x = 2; x < 10; x++) {
            // Bias slightly toward spine-side edge (x: 2..10) so spine blends naturally with front cover!
            const idx = (y * 24 + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const a = data[idx + 3];
            if (a < 128) continue;

            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
            const sat = max === 0 ? 0 : (max - min) / max;

            // Down-weight pure white or pure black background pixels unless that's all there is
            let w = 1.0 + sat * 1.6;
            if (lum > 0.93 || lum < 0.05) w *= 0.18;

            rSum += r * w;
            gSum += g * w;
            bSum += b * w;
            weightSum += w;
          }
        }

        if (weightSum > 0) {
          const rf = Math.round(rSum / weightSum);
          const gf = Math.round(gSum / weightSum);
          const bf = Math.round(bSum / weightSum);
          const hex = `#${((1 << 24) + (rf << 16) + (gf << 8) + bf).toString(16).slice(1)}`;
          coverColorCache.set(coverUrl, hex);
          if (bookId !== undefined) {
            db.books.update(bookId, { extractedColor: hex }).catch(() => {});
          }
          resolve(hex);
          return;
        }
      } catch {
        // Tainted CORS canvas fallback
      }
      coverColorCache.set(coverUrl, fallback);
      resolve(fallback);
    };
    img.onerror = () => {
      resolve(fallback);
    };
    img.src = coverUrl;
  });

  inflightColorPromises.set(coverUrl, promise);
  promise.finally(() => inflightColorPromises.delete(coverUrl));
  return promise;
}

export function getBookHue(hex: string): number {
  const c = new THREE.Color(hex || '#3d3028');
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return hsl.h;
}

function stripHtmlTags(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeMatchText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatHyphenatedIsbn13(digits: string): string | null {
  // Helpful for Wikidata P212 & full-text queries on Spanish 979-13 / 978-84 prefixes
  if (digits.length !== 13) return null;
  if (digits.startsWith('97884')) {
    return `978-84-${digits.slice(5, 12)}-${digits.slice(12)}`;
  }
  if (digits.startsWith('97913')) {
    return `979-13-${digits.slice(5, 12)}-${digits.slice(12)}`;
  }
  return null;
}

function mapRawBindingFormat(raw?: string): string | undefined {
  if (!raw) return undefined;
  const f = raw.toLowerCase();
  if (
    f.includes('hard') ||
    f.includes('bound') ||
    f.includes('tapa dura') ||
    f.includes('cartoné') ||
    f.includes('cartone') ||
    f.includes('tela') ||
    f.includes('cloth')
  ) {
    return 'Hardcover';
  }
  if (
    f.includes('paper') ||
    f.includes('pocket') ||
    f.includes('mass') ||
    f.includes('blanda') ||
    f.includes('bolsillo') ||
    f.includes('rústica') ||
    f.includes('rustica')
  ) {
    return 'Paperback';
  }
  return undefined;
}

function buildCasaDelLibroCoverUrl(ean: string): string {
  const clean = ean.replace(/[^0-9]/g, '');
  if (!isBooklandIsbn13(clean)) return '';
  const last1 = clean.slice(-1);
  const last2 = clean.slice(-2);
  return `https://imagessl${last1}.casadellibro.com/a/l/s7/${last2}/${clean}.webp`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isValidCasaDelLibroBookItem(it: any): boolean {
  if (!it || typeof it !== 'object') return false;
  const pt = String(it.productType || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (
    pt &&
    (pt.includes('papeleria') ||
      pt.includes('merchandising') ||
      pt.includes('regalo') ||
      pt.includes('juego') ||
      pt.includes('juguete') ||
      pt.includes('audiolibro') ||
      pt.includes('accesorio') ||
      (!pt.includes('libro') && !pt.includes('ebook')))
  ) {
    return false;
  }
  const urlStr = String(it.url || '').toLowerCase();
  if (
    urlStr.includes('/papeleria-') ||
    urlStr.includes('/regalo-') ||
    urlStr.includes('/audiolibro-')
  ) {
    return false;
  }
  const ean = String(it.ean || '').replace(/[^0-9X]/gi, '').toUpperCase();
  const isbn = String(it.isbn || '').replace(/[^0-9X]/gi, '').toUpperCase();
  return isBooklandIsbn13(ean) || isBooklandIsbn13(isbn) || /^\d{9}[\dX]$/.test(isbn);
}

const OPENLIBRARY_SEARCH_FIELDS =
  'key,title,author_name,number_of_pages_median,cover_i,isbn,editions,editions.number_of_pages,editions.physical_dimensions,editions.physical_format';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchJsonWithTimeout(url: string, timeoutMs = 6500): Promise<any | null> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(
  url: string,
  timeoutMs = 5200,
  headers?: Record<string, string>
): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

interface CasaDelLibroFichaSpecs {
  pageCount?: number;
  heightCm?: number;
  widthCm?: number;
  thickCm?: number;
  format?: string;
  synopsis?: string;
}

function parseSpanishMetricCm(valStr: string, unitStr?: string): number | null {
  const clean = parseFloat(valStr.replace(',', '.'));
  if (!Number.isFinite(clean) || clean <= 0) return null;
  const u = (unitStr || 'cm').toLowerCase();
  if (u === 'mm') return clean / 10;
  // Values >= 45 without unit on book dimensions are in millimeters (e.g. 190 -> 19.0 cm)
  if (!unitStr && clean >= 45) return clean / 10;
  return clean;
}

function extractCasaDelLibroFichaSpecs(md: string): CasaDelLibroFichaSpecs {
  const out: CasaDelLibroFichaSpecs = {};
  if (!md) return out;

  const pagesMatch = md.match(
    /n[uú]mero\s+de\s+p[aá]ginas\s*:\s*\*{0,3}\s*(\d{2,5})\b/i
  );
  if (pagesMatch) {
    const p = parseInt(pagesMatch[1], 10);
    if (p >= 16 && p <= 5000) out.pageCount = p;
  }

  const altoMatch = md.match(
    /\balto\s*:\s*\*{0,3}\s*([\d]+(?:[.,]\d+)?)\s*(cm|mm)?\b/i
  );
  if (altoMatch) {
    const cm = parseSpanishMetricCm(altoMatch[1], altoMatch[2]);
    if (cm && cm >= 10 && cm <= 38) out.heightCm = cm;
  }

  const anchoMatch = md.match(
    /\bancho\s*:\s*\*{0,3}\s*([\d]+(?:[.,]\d+)?)\s*(cm|mm)?\b/i
  );
  if (anchoMatch) {
    const cm = parseSpanishMetricCm(anchoMatch[1], anchoMatch[2]);
    if (cm && cm >= 7 && cm <= 30) out.widthCm = cm;
  }

  const gruesoMatch = md.match(
    /\bgrueso\s*:\s*\*{0,3}\s*([\d]+(?:[.,]\d+)?)\s*(cm|mm)?\b/i
  );
  if (gruesoMatch) {
    const cm = parseSpanishMetricCm(gruesoMatch[1], gruesoMatch[2]);
    if (cm && cm >= 0.3 && cm <= 11) out.thickCm = cm;
  }

  const encMatch = md.match(/\bencuadernaci[oó]n\s*:\s*\*{0,3}\s*([^\n*]+)/i);
  if (encMatch) {
    const mapped = mapRawBindingFormat(encMatch[1]);
    if (mapped) out.format = mapped;
  }

  const fichaIdx = md.search(/##\s*Ficha\s+T[eé]cnica/i);
  if (fichaIdx > 120) {
    const beforeFicha = md.slice(Math.max(0, fichaIdx - 2200), fichaIdx);
    const resenaMatch = beforeFicha.match(
      /(?:Sinopsis|Resumen)\s+de\s+[^\n]+\n+([\s\S]{60,1600}?)(?:\n+Ver\s+m[aá]s|\n*$)/i
    );
    if (resenaMatch?.[1]) {
      const cleaned = resenaMatch[1]
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[*_#]+/g, '')
        .replace(/\s+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (cleaned.length >= 50) out.synopsis = cleaned;
    }
  }

  return out;
}

async function fetchCasaDelLibroFichaByUrl(rawUrl?: string): Promise<CasaDelLibroFichaSpecs | null> {
  if (!rawUrl) return null;
  const fullUrl = rawUrl.startsWith('http')
    ? rawUrl
    : `https://www.casadellibro.com${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
  // X-Engine: direct parses Casa del Libro's SSR HTML directly (~2.4s instead of 18s headless Chromium!)
  const md = await fetchTextWithTimeout(`https://r.jina.ai/${fullUrl}`, 8500, {
    'X-Engine': 'direct',
    'X-Return-Format': 'markdown'
  });
  if (!md) return null;
  return extractCasaDelLibroFichaSpecs(md);
}

export async function lookupBookByIsbn(rawIsbn: string): Promise<ResolvedBookData | null> {
  const cleanIsbn = rawIsbn
    .replace(/^isbn[:\s-]*/i, '')
    .replace(/[^0-9X]/gi, '')
    .toUpperCase()
    .trim();
  if (!cleanIsbn) return null;
  const isbnVariants = getIsbnVariants(cleanIsbn);
  const variantSet = new Set(isbnVariants.map((v) => v.toUpperCase()));
  const primary13 = isbnVariants.find((v) => v.length === 13) || cleanIsbn;
  const hyphGuess = formatHyphenatedIsbn13(primary13);

  // Query 6 complementary international & Spanish book catalogs in parallel:
  // 1. OpenLibrary Edition JSON
  // 2. OpenLibrary Search (isbn + general query)
  // 3. Google Books (strict isbn: + raw unprefixed fallback for Spanish 979-13 / 978-84 & biographies)
  // 4. Casa del Libro Empathy Catalog (complete Spanish print market: 979-13, 978-84, biographies, essays, hardcover/paperback)
  // 5. Apple Books / iTunes Lookup (ES & global stores: high-res 900x900 covers + full synopses, zero rate limit)
  // 6. Internet Archive Metadata Search (classic biographies, academic & historical non-fiction)
  const [
    olEdList,
    olSearchRes,
    gbStrictRes,
    cdlList,
    appleEsList,
    appleGlobalList,
    archiveRes
  ] = await Promise.all([
    Promise.all(isbnVariants.map((v) => fetchJsonWithTimeout(`https://openlibrary.org/isbn/${v}.json`))),
    fetchJsonWithTimeout(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(
        primary13
      )}&fields=${OPENLIBRARY_SEARCH_FIELDS}&limit=3`
    ),
    // Single primary Google Books query avoids 429 Too Many Requests IP throttling!
    fetchJsonWithTimeout(`https://www.googleapis.com/books/v1/volumes?q=isbn:${primary13}`),
    Promise.all(
      isbnVariants.map((v) =>
        fetchJsonWithTimeout(
          `https://api.empathy.co/search/v1/query/cdl/search?query=${encodeURIComponent(
            v
          )}&lang=es&rows=4&start=0&origin=search_box%3Anone&scope=desktop&currency=EUR&store=ES`
        )
      )
    ),
    Promise.all(
      isbnVariants.map((v) =>
        fetchJsonWithTimeout(`https://itunes.apple.com/lookup?isbn=${encodeURIComponent(v)}&country=ES`)
      )
    ),
    Promise.all(
      isbnVariants.map((v) =>
        fetchJsonWithTimeout(`https://itunes.apple.com/lookup?isbn=${encodeURIComponent(v)}`)
      )
    ),
    fetchJsonWithTimeout(
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
        `isbn:${primary13}`
      )}&fl[]=title,creator,description,imagecount&rows=2&output=json`
    )
  ]);

  const olEd = olEdList.find(Boolean) || null;
  const olSearchDoc = (olSearchRes?.docs || []).find(Boolean) || null;
  const olSubEdition = olSearchDoc?.editions?.docs?.[0] || null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const matchesVariantInGb = (item: any): boolean => {
    const ids: Array<{ identifier?: string }> = item?.volumeInfo?.industryIdentifiers || [];
    if (ids.some((id) => variantSet.has(String(id.identifier || '').replace(/[^0-9X]/gi, '').toUpperCase()))) {
      return true;
    }
    const blob = JSON.stringify(item?.volumeInfo || '');
    return isbnVariants.some((v) => blob.includes(v));
  };

  let gbVolumes = (gbStrictRes?.items || []).filter(Boolean);
  if (gbVolumes.length === 0) {
    const fallbackQ = hyphGuess || primary13;
    const gbRawRes = await fetchJsonWithTimeout(
      `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(`"${fallbackQ}"`)}&maxResults=3`,
      4200
    );
    gbVolumes = (gbRawRes?.items || []).filter((it: unknown) => it && matchesVariantInGb(it));
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let gbItem: any =
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    gbVolumes.find((v: any) => v.volumeInfo?.pageCount || v.volumeInfo?.dimensions) || gbVolumes[0] || null;

  // Match Casa del Libro item strictly by Bookland EAN / ISBN / URL so stationery or unrelated fuzzy hits are never accepted
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cdlItem: any =
    cdlList
      .flatMap((r) => r?.catalog?.content || [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .find((it: any) => {
        if (!isValidCasaDelLibroBookItem(it)) return false;
        const ean = String(it.ean || '').replace(/[^0-9X]/gi, '').toUpperCase();
        const isb = String(it.isbn || '').replace(/[^0-9X]/gi, '').toUpperCase();
        const urlStr = String(it.url || '');
        return (
          variantSet.has(ean) ||
          variantSet.has(isb) ||
          (primary13.length === 13 && primary13.slice(3, 12) === isb.slice(0, 9)) ||
          isbnVariants.some((v) => urlStr.includes(v))
        );
      }) || null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const appleItem: any =
    [...appleEsList, ...appleGlobalList]
      .flatMap((r) => r?.results || [])
      .find(Boolean) || null;

  const archiveDoc = archiveRes?.response?.docs?.[0] || null;

  if (!olEd && !olSearchDoc && !gbItem && !cdlItem && !appleItem && !archiveDoc) {
    return null;
  }

  // Kick off Casa del Libro Ficha Técnica SSR fetch immediately in parallel with any GB/OL follow-ups!
  const cdlFichaPromise: Promise<CasaDelLibroFichaSpecs | null> = cdlItem?.url
    ? fetchCasaDelLibroFichaByUrl(String(cdlItem.url))
    : Promise.resolve(null);

  if (gbItem?.id && (!gbItem.volumeInfo?.dimensions || !gbItem.volumeInfo?.pageCount)) {
    const deepData = await fetchJsonWithTimeout(
      `https://www.googleapis.com/books/v1/volumes/${gbItem.id}`,
      4000
    );
    if (deepData?.volumeInfo) {
      gbItem = deepData;
    }
  }

  let title =
    cdlItem?.name ||
    olEd?.title ||
    gbItem?.volumeInfo?.title ||
    appleItem?.trackName ||
    appleItem?.trackCensoredName ||
    olSearchDoc?.title ||
    archiveDoc?.title ||
    'Unknown Title';
  const subtitle = gbItem?.volumeInfo?.subtitle;
  if (subtitle && !title.toLowerCase().includes(subtitle.toLowerCase())) {
    title = `${title}: ${subtitle}`;
  }

  const isCJK = (str: string) => /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(str);
  let author = '';
  if (cdlItem?.author1) {
    author = String(cdlItem.author1).trim();
  } else if (Array.isArray(cdlItem?.authors) && cdlItem.authors.length > 0) {
    author = String(cdlItem.authors[0]).trim();
  }
  if (!author && olSearchDoc?.author_name?.length) {
    author = olSearchDoc.author_name.join(', ');
  }
  if (!author || isCJK(author)) {
    const gbAuthors = gbItem?.volumeInfo?.authors;
    if (gbAuthors?.length) {
      const joined = gbAuthors.join(', ');
      if (!isCJK(joined) || !author) author = joined;
    }
  }
  if (!author && appleItem?.artistName) {
    author = String(appleItem.artistName).trim();
  }
  if (!author && archiveDoc?.creator) {
    author = Array.isArray(archiveDoc.creator)
      ? archiveDoc.creator.join(', ')
      : String(archiveDoc.creator);
  }
  if (!author && olEd?.authors?.length) {
    const authKey = olEd.authors[0].key;
    const authJson = await fetchJsonWithTimeout(`https://openlibrary.org${authKey}.json`, 3500);
    if (authJson?.name) author = authJson.name;
  }
  if (!author) author = 'Unknown Author';

  let pageCount: number | undefined = undefined;
  if (olEd?.number_of_pages && Number(olEd.number_of_pages) > 0) {
    pageCount = Number(olEd.number_of_pages);
  } else if (olSubEdition?.number_of_pages && Number(olSubEdition.number_of_pages) > 0) {
    pageCount = Number(olSubEdition.number_of_pages);
  } else if (gbItem?.volumeInfo?.pageCount && Number(gbItem.volumeInfo.pageCount) > 0) {
    pageCount = Number(gbItem.volumeInfo.pageCount);
  } else if (gbItem?.volumeInfo?.printedPageCount && Number(gbItem.volumeInfo.printedPageCount) > 0) {
    pageCount = Number(gbItem.volumeInfo.printedPageCount);
  } else if (olSearchDoc?.number_of_pages_median && Number(olSearchDoc.number_of_pages_median) > 0) {
    pageCount = Number(olSearchDoc.number_of_pages_median);
  } else if (archiveDoc?.imagecount && Number(archiveDoc.imagecount) > 10) {
    pageCount = Math.max(24, Number(archiveDoc.imagecount) - 8);
  }

  if (!pageCount && olEd?.pagination) {
    const match = String(olEd.pagination).match(/(\d+)\s*(?:p|pages)?/i);
    if (match) pageCount = parseInt(match[1], 10);
  }

  if (!pageCount && olEd?.works?.[0]?.key) {
    const workData = await fetchJsonWithTimeout(
      `https://openlibrary.org${olEd.works[0].key}/editions.json?limit=5`,
      3500
    );
    for (const ed of workData?.entries || []) {
      if (ed.number_of_pages && Number(ed.number_of_pages) > 0) {
        pageCount = Number(ed.number_of_pages);
        break;
      }
    }
  }

  let format =
    mapRawBindingFormat(cdlItem?.encuadernation) ||
    mapRawBindingFormat(olEd?.physical_format) ||
    mapRawBindingFormat(olSubEdition?.physical_format) ||
    mapRawBindingFormat(gbItem?.volumeInfo?.printType);

  let customHeight: number | undefined = undefined;
  let customDepth: number | undefined = undefined;
  let customThickness: number | undefined = undefined;

  const gbDim = gbItem?.volumeInfo?.dimensions;
  if (gbDim) {
    const h = parseDimensionUnit(gbDim.height);
    const w = parseDimensionUnit(gbDim.width);
    const t = parseDimensionUnit(gbDim.thickness);
    if (h) customHeight = THREE.MathUtils.clamp(h / 10, 1.70, 2.75);
    if (w) customDepth = THREE.MathUtils.clamp(w / 10, 1.15, 1.95);
    if (t) customThickness = THREE.MathUtils.clamp(t / 10, 0.12, 0.95);
  }

  const rawOlDimensions = olEd?.physical_dimensions || olSubEdition?.physical_dimensions;
  if (!customHeight && rawOlDimensions) {
    const parsed = parseThreePartDimensions(rawOlDimensions);
    if (parsed) {
      customHeight = THREE.MathUtils.clamp(parsed.heightCm / 10, 1.70, 2.75);
      customDepth = THREE.MathUtils.clamp(parsed.depthCm / 10, 1.15, 1.95);
      if (parsed.thicknessCm) {
        customThickness = THREE.MathUtils.clamp(parsed.thicknessCm / 10, 0.12, 0.95);
      }
    }
  }

  // Exact Spanish & Biography Ficha Técnica Enrichment from Casa del Libro product page (Número de páginas + Alto × Ancho × Grueso!)
  let cdlSynopsis = '';
  if (cdlItem?.url && (!customHeight || !customDepth || !customThickness || !pageCount || Boolean(cdlItem))) {
    const cdlSpecs = await cdlFichaPromise;
    if (cdlSpecs) {
      if (cdlSpecs.pageCount && (!pageCount || Boolean(cdlItem))) {
        // Prefer exact Spanish edition page count over English work median!
        pageCount = cdlSpecs.pageCount;
      }
      if (!customHeight && cdlSpecs.heightCm) {
        customHeight = THREE.MathUtils.clamp(cdlSpecs.heightCm / 10, 1.70, 2.75);
      }
      if (!customDepth && cdlSpecs.widthCm) {
        customDepth = THREE.MathUtils.clamp(cdlSpecs.widthCm / 10, 1.15, 1.95);
      }
      if (!customThickness && cdlSpecs.thickCm) {
        customThickness = THREE.MathUtils.clamp(cdlSpecs.thickCm / 10, 0.12, 0.95);
      }
      if (!format && cdlSpecs.format) {
        format = cdlSpecs.format;
      }
      if (cdlSpecs.synopsis) {
        cdlSynopsis = cdlSpecs.synopsis;
      }
    }
  }

  // Authentic Spanish editorial binding proportions fallback if Ficha Técnica had no explicit cm measurements
  if (cdlItem && (!customHeight || !customDepth)) {
    const encRaw = `${cdlItem.encuadernation || ''} ${cdlItem.editorial || ''}`.toLowerCase();
    if (encRaw.includes('bolsillo') || encRaw.includes('pocket')) {
      if (!customHeight) customHeight = 1.90;
      if (!customDepth) customDepth = 1.25;
    } else if (encRaw.includes('dura') || encRaw.includes('carton')) {
      if (!customHeight) customHeight = 2.34;
      if (!customDepth) customDepth = 1.54;
    } else if (encRaw.includes('blanda') || encRaw.includes('rústica') || encRaw.includes('rustica')) {
      if (!customHeight) customHeight = 2.26;
      if (!customDepth) customDepth = 1.48;
    }
  }

  // Collect ALL explicit catalog cover URLs + multi-CDN ISBN candidates and probe them so a 404 on one CDN
  // (e.g. a Casa del Libro pre-order, Google Books 429, or OpenLibrary ?default=false miss) NEVER produces a broken cover!
  const explicitCatalogCovers: string[] = [];
  if (gbItem?.volumeInfo?.imageLinks) {
    const links = gbItem.volumeInfo.imageLinks;
    for (const rawLink of [links.extraLarge, links.large, links.medium, links.thumbnail]) {
      if (rawLink) explicitCatalogCovers.push(String(rawLink));
    }
  }
  if (cdlItem?.ean) {
    const cdlCover = buildCasaDelLibroCoverUrl(String(cdlItem.ean));
    if (cdlCover) explicitCatalogCovers.push(cdlCover);
  }
  if (appleItem?.artworkUrl100) {
    explicitCatalogCovers.push(upgradeBookCoverUrl(String(appleItem.artworkUrl100)));
  }
  const olCoverId = olEd?.covers?.[0] || olSearchDoc?.cover_i;
  if (olCoverId && Number(olCoverId) > 0) {
    explicitCatalogCovers.push(`https://covers.openlibrary.org/b/id/${olCoverId}-L.jpg`);
  }

  const allIsbnSeeds = [...isbnVariants];
  if (cdlItem?.ean) allIsbnSeeds.push(String(cdlItem.ean));

  let coverCandidates = buildIsbnCoverCandidates(allIsbnSeeds, explicitCatalogCovers);
  let coverUrl = await probeFirstValidCoverUrl(coverCandidates, 2500);

  let blurb = stripHtmlTags(
    gbItem?.volumeInfo?.description ||
      cdlSynopsis ||
      appleItem?.description ||
      olEd?.description?.value ||
      olEd?.description ||
      (Array.isArray(archiveDoc?.description) ? archiveDoc.description[0] : archiveDoc?.description) ||
      ''
  );

  // Stage 2 Cross-Catalog Enrichment: if a print edition resolved title + author without a verified cover,
  // synopsis, or page count, cross-query Apple Books (ES + US) & OpenLibrary by core Title + Author to backfill!
  if (title !== 'Unknown Title' && (!blurb || !coverUrl || !pageCount)) {
    const coreTitle = title.split(':')[0].split('(')[0].split('[')[0].trim() || title.split(':')[0].trim();
    const searchPhrase = `${coreTitle} ${author !== 'Unknown Author' ? author : ''}`.trim();
    const normTitle = normalizeMatchText(coreTitle);
    const normAuthorLast =
      author !== 'Unknown Author'
        ? normalizeMatchText(author.split(',')[0] || '').split(' ').filter(Boolean).slice(-1)[0] || ''
        : '';
    const isLikelySpanish = primary13.startsWith('97884') || primary13.startsWith('97913') || Boolean(cdlItem);
    const primaryStore = isLikelySpanish ? 'ES' : 'US';
    const secondaryStore = isLikelySpanish ? 'US' : 'ES';

    const matchesCoreWork = (candidateTitle: string, candidateAuthor: string): boolean => {
      const ct = normalizeMatchText(candidateTitle.split(':')[0].split('(')[0].split('[')[0]);
      if (!ct || !normTitle) return false;
      const titleMatch =
        normTitle.length <= 3
          ? ct === normTitle
          : ct.includes(normTitle) || normTitle.includes(ct);
      if (!titleMatch) return false;
      if (normTitle.length <= 4 && normAuthorLast) {
        return normalizeMatchText(candidateAuthor).includes(normAuthorLast);
      }
      return true;
    };

    const [applePrimary, appleSecondary, olEnrich] = await Promise.all([
      !blurb || !coverUrl
        ? fetchJsonWithTimeout(
            `https://itunes.apple.com/search?term=${encodeURIComponent(
              searchPhrase
            )}&media=ebook&country=${primaryStore}&limit=5`,
            3800
          )
        : Promise.resolve(null),
      !coverUrl
        ? fetchJsonWithTimeout(
            `https://itunes.apple.com/search?term=${encodeURIComponent(
              searchPhrase
            )}&media=ebook&country=${secondaryStore}&limit=5`,
            3800
          )
        : Promise.resolve(null),
      !pageCount || !coverUrl
        ? fetchJsonWithTimeout(
            `https://openlibrary.org/search.json?q=${encodeURIComponent(
              searchPhrase
            )}&fields=${OPENLIBRARY_SEARCH_FIELDS}&limit=5`,
            3800
          )
        : Promise.resolve(null)
    ]);

    const stage2CoverUrls: string[] = [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of [...(applePrimary?.results || []), ...(appleSecondary?.results || [])] as any[]) {
      const rawCandTitle = String(r?.trackName || r?.trackCensoredName || '');
      const rawCandAuthor = String(r?.artistName || '');
      if (!matchesCoreWork(rawCandTitle, rawCandAuthor)) continue;
      if (!blurb && r.description) {
        blurb = stripHtmlTags(r.description);
      }
      if (r.artworkUrl100) {
        stage2CoverUrls.push(upgradeBookCoverUrl(String(r.artworkUrl100)));
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const d of (olEnrich?.docs || []) as any[]) {
      const rawCandTitle = String(d?.title || '');
      const rawCandAuthor = Array.isArray(d?.author_name) ? d.author_name.join(' ') : '';
      if (!matchesCoreWork(rawCandTitle, rawCandAuthor)) continue;
      if (!pageCount && d.number_of_pages_median && Number(d.number_of_pages_median) > 0) {
        pageCount = Number(d.number_of_pages_median);
      }
      if (d.cover_i && Number(d.cover_i) > 0) {
        stage2CoverUrls.push(`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`);
      }
    }

    if (!coverUrl && stage2CoverUrls.length > 0) {
      coverUrl = await probeFirstValidCoverUrl(stage2CoverUrls, 2500);
    }
    if (stage2CoverUrls.length > 0) {
      coverCandidates = buildIsbnCoverCandidates(allIsbnSeeds, [
        ...(coverUrl ? [coverUrl] : []),
        ...explicitCatalogCovers,
        ...stage2CoverUrls
      ]);
    }
  }

  return {
    title,
    author,
    isbn: primary13,
    coverUrl,
    coverCandidates,
    blurb,
    pageCount,
    format,
    customHeight,
    customDepth,
    customThickness
  };
}

export async function searchBooksByQuery(query: string): Promise<ResolvedBookData[]> {
  const q = query.trim();
  if (!q) return [];
  const normQuery = normalizeMatchText(q);
  const queryTokens = normQuery.split(' ').filter((t) => t.length >= 2);

  // Multi-source search across Google Books, Casa del Libro (filtered strictly to real 978/979 books, excluding stationery/pens!),
  // Apple Books (ES + US, immune to Google 429 rate limits!), and OpenLibrary!
  const [gbData, cdlData, appleEsData, appleUsData, olData] = await Promise.all([
    fetchJsonWithTimeout(
      `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&printType=books&maxResults=8`,
      5000
    ),
    fetchJsonWithTimeout(
      `https://api.empathy.co/search/v1/query/cdl/search?query=${encodeURIComponent(
        q
      )}&lang=es&rows=16&start=0&origin=search_box%3Anone&scope=desktop&currency=EUR&store=ES`,
      5000
    ),
    fetchJsonWithTimeout(
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=ebook&country=ES&limit=6`,
      5000
    ),
    fetchJsonWithTimeout(
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=ebook&country=US&limit=6`,
      5000
    ),
    fetchJsonWithTimeout(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(
        q
      )}&fields=${OPENLIBRARY_SEARCH_FIELDS}&limit=8`,
      5000
    )
  ]);

  interface MergedSearchBook {
    title: string;
    author: string;
    isbns: string[];
    explicitCovers: string[];
    blurb: string;
    pageCount?: number;
    format?: string;
    sourceCount: number;
    hasGuaranteedCover: boolean;
    firstSeenOrder: number;
  }

  const mergedMap = new Map<string, MergedSearchBook>();
  let orderCounter = 0;

  const upsertCandidate = (input: {
    title: string;
    author: string;
    isbn?: string;
    explicitCover?: string;
    guaranteedCover?: boolean;
    blurb?: string;
    pageCount?: number;
    format?: string;
  }) => {
    const cleanTitle = input.title.trim();
    if (!cleanTitle || cleanTitle === 'Unknown Title') return;
    const cleanAuthor = (input.author || 'Unknown Author').trim() || 'Unknown Author';
    const normBaseTitle = normalizeMatchText(cleanTitle.split(':')[0].split('(')[0]);
    if (!normBaseTitle) return;
    const normFirstAuthor =
      cleanAuthor === 'Unknown Author'
        ? ''
        : normalizeMatchText(cleanAuthor.split(',')[0] || '');

    // Match existing entry even if one catalog omitted author and another supplied it
    let dedupeKey = `${normBaseTitle}::${normFirstAuthor}`;
    if (!mergedMap.has(dedupeKey)) {
      for (const [existingKey, existingVal] of mergedMap.entries()) {
        const [exTitle, exAuthor] = existingKey.split('::');
        if (exTitle === normBaseTitle && (!exAuthor || !normFirstAuthor || exAuthor === normFirstAuthor)) {
          dedupeKey = existingKey;
          if (!exAuthor && normFirstAuthor && existingVal.author === 'Unknown Author') {
            existingVal.author = cleanAuthor;
          }
          break;
        }
      }
    }

    let entry = mergedMap.get(dedupeKey);
    if (!entry) {
      entry = {
        title: cleanTitle,
        author: cleanAuthor,
        isbns: [],
        explicitCovers: [],
        blurb: input.blurb || '',
        pageCount: input.pageCount,
        format: input.format,
        sourceCount: 0,
        hasGuaranteedCover: false,
        firstSeenOrder: orderCounter++
      };
      mergedMap.set(dedupeKey, entry);
    }

    entry.sourceCount += 1;
    if (entry.author === 'Unknown Author' && cleanAuthor !== 'Unknown Author') {
      entry.author = cleanAuthor;
    }
    if (input.isbn) {
      const cleanIsbn = input.isbn.replace(/[^0-9X]/gi, '').toUpperCase();
      if (cleanIsbn && !entry.isbns.includes(cleanIsbn)) {
        entry.isbns.push(cleanIsbn);
      }
    }
    if (input.explicitCover) {
      if (input.guaranteedCover) {
        entry.explicitCovers.unshift(input.explicitCover);
        entry.hasGuaranteedCover = true;
      } else if (!entry.explicitCovers.includes(input.explicitCover)) {
        entry.explicitCovers.push(input.explicitCover);
      }
    }
    if (!entry.blurb && input.blurb) entry.blurb = input.blurb;
    if (!entry.pageCount && input.pageCount && input.pageCount > 0) entry.pageCount = input.pageCount;
    if (!entry.format && input.format) entry.format = input.format;
  };

  // 1. Google Books (when not 429-throttled)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const item of (gbData?.items || []) as any[]) {
    const info = item?.volumeInfo || {};
    const identifiers: Array<{ type: string; identifier: string }> = info.industryIdentifiers || [];
    const isbn13 = identifiers.find((i) => i.type === 'ISBN_13')?.identifier;
    const isbn10 = identifiers.find((i) => i.type === 'ISBN_10')?.identifier;
    const isbn = isbn13 || isbn10 || '';
    const img =
      info.imageLinks?.large ||
      info.imageLinks?.medium ||
      info.imageLinks?.thumbnail ||
      '';

    upsertCandidate({
      title: info.subtitle ? `${info.title}: ${info.subtitle}` : info.title || 'Unknown Title',
      author: info.authors?.length ? info.authors.join(', ') : 'Unknown Author',
      isbn,
      explicitCover: img || undefined,
      guaranteedCover: Boolean(img),
      blurb: stripHtmlTags(info.description || ''),
      pageCount: info.pageCount && Number(info.pageCount) > 0 ? Number(info.pageCount) : undefined,
      format: mapRawBindingFormat(info.printType)
    });
  }

  // 2. OpenLibrary Works Search (high-authority work ranking + guaranteed cover_i archive JPEGs!)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const doc of (olData?.docs || []) as any[]) {
    const rawIsbns: string[] = Array.isArray(doc?.isbn) ? doc.isbn.map(String) : [];
    const preferredIsbn =
      rawIsbns.find((v) => /^(978|979)\d{10}$/.test(v.replace(/[^0-9]/g, ''))) ||
      rawIsbns[0] ||
      '';
    const explicitCover =
      doc?.cover_i && Number(doc.cover_i) > 0
        ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
        : undefined;

    upsertCandidate({
      title: String(doc?.title || 'Unknown Title').trim(),
      author: Array.isArray(doc?.author_name) ? doc.author_name.join(', ') : 'Unknown Author',
      isbn: preferredIsbn,
      explicitCover,
      guaranteedCover: Boolean(explicitCover),
      pageCount:
        doc?.number_of_pages_median && Number(doc.number_of_pages_median) > 0
          ? Number(doc.number_of_pages_median)
          : undefined
    });
  }

  // 3. Apple Books (US & ES stores — guaranteed 900x900 mzstatic covers with CORS * and full synopses)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const it of [...(appleUsData?.results || []), ...(appleEsData?.results || [])] as any[]) {
    const art = it?.artworkUrl100 ? upgradeBookCoverUrl(String(it.artworkUrl100)) : undefined;
    upsertCandidate({
      title: String(it?.trackName || it?.trackCensoredName || 'Unknown Title').trim(),
      author: String(it?.artistName || 'Unknown Author').trim(),
      explicitCover: art,
      guaranteedCover: Boolean(art),
      blurb: stripHtmlTags(it?.description || '')
    });
  }

  // 4. Casa del Libro (Spanish print editions — strictly filtered to real 978/979 books, excluding stationery/pens!)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const it of (cdlData?.catalog?.content || []) as any[]) {
    if (!isValidCasaDelLibroBookItem(it)) continue;
    const ean = String(it?.ean || '').replace(/[^0-9]/g, '');
    const author =
      (it?.author1 && String(it.author1).trim()) ||
      (Array.isArray(it?.authors) && it.authors[0] ? String(it.authors[0]).trim() : 'Unknown Author');
    const isPreorder = String(it?.availability || '').toLowerCase().includes('preventa');
    const cdlCover = !isPreorder && ean ? buildCasaDelLibroCoverUrl(ean) : undefined;

    upsertCandidate({
      title: String(it?.name || 'Unknown Title').trim(),
      author,
      isbn: ean || String(it?.isbn || '').trim(),
      explicitCover: cdlCover,
      guaranteedCover: false,
      format: mapRawBindingFormat(it?.encuadernation)
    });
  }

  // Score & rank merged book candidates by query relevance, author quality, and cover reliability
  const scored = Array.from(mergedMap.values()).map((entry) => {
    const normTitle = normalizeMatchText(entry.title);
    const normAuthor = entry.author === 'Unknown Author' ? '' : normalizeMatchText(entry.author);
    const combined = `${normTitle} ${normAuthor}`.trim();

    let score = 0;
    if (normTitle === normQuery) score += 60;
    else if (normTitle.startsWith(normQuery)) score += 42;
    else if (normTitle.includes(normQuery)) score += 26;

    if (queryTokens.length > 0) {
      let matchedTokens = 0;
      for (const tok of queryTokens) {
        if (combined.includes(tok)) matchedTokens += 1;
      }
      score += (matchedTokens / queryTokens.length) * 28;
    }

    if (entry.author !== 'Unknown Author') score += 16;
    else score -= 18;

    if (entry.hasGuaranteedCover) score += 18;
    if (entry.pageCount) score += 8;
    if (entry.isbns.length > 0) score += 6;
    score += Math.min(18, (entry.sourceCount - 1) * 9);
    score -= entry.firstSeenOrder * 0.35;

    const coverCandidates = buildIsbnCoverCandidates(entry.isbns, entry.explicitCovers);
    const primaryIsbn =
      entry.isbns.find((v) => isBooklandIsbn13(v)) || entry.isbns[0] || '';

    const resolved: ResolvedBookData = {
      title: entry.title,
      author: entry.author,
      isbn: primaryIsbn,
      coverUrl: coverCandidates[0] || '',
      coverCandidates,
      blurb: entry.blurb,
      pageCount: entry.pageCount,
      format: entry.format
    };
    return { resolved, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 10).map((s) => s.resolved);
}

const backfilledBookIdsInSession = new Set<number>();
let isBackfillingDimensions = false;

/**
 * Quietly upgrades existing shelf books (especially Spanish 978-84 / 979-13 & biography ISBNs added earlier)
 * that lacked physical dimensions or fell back to generic 300/320 page counts.
 */
export function backfillMissingBookDimensions(books: SavedBook[]): void {
  if (isBackfillingDimensions || typeof window === 'undefined') return;
  const candidates = books.filter((b) => {
    if (b.id === undefined || backfilledBookIdsInSession.has(b.id)) return false;
    const clean = (b.isbn || '').replace(/[^0-9X]/gi, '');
    if (clean.length !== 10 && clean.length !== 13) return false;
    try {
      if (localStorage.getItem(`books_v3_dim_${b.id}`) === '1') return false;
    } catch {
      // ignore
    }
    const isSpanishIsbn = clean.startsWith('97884') || clean.startsWith('97913');
    const needsMissingCover = !b.coverDataUrl && (!b.coverUrl || isKnownInvalidCoverUrl(b.coverUrl));
    if (
      !needsMissingCover &&
      b.customHeight &&
      b.customDepth &&
      b.customThickness &&
      b.pageCount !== 320 &&
      !isSpanishIsbn
    ) {
      return false;
    }
    return (
      needsMissingCover ||
      !b.customHeight ||
      !b.customThickness ||
      b.pageCount === 320 ||
      b.pageCount === 300 ||
      isSpanishIsbn
    );
  });

  if (candidates.length === 0) return;
  isBackfillingDimensions = true;

  void (async () => {
    try {
      for (const b of candidates) {
        if (b.id === undefined) continue;
        backfilledBookIdsInSession.add(b.id);
        const clean = (b.isbn || '').replace(/[^0-9X]/gi, '');
        const isSpanishIsbn = clean.startsWith('97884') || clean.startsWith('97913');
        const resolved = await lookupBookByIsbn(b.isbn);
        if (!resolved) continue;

        const patch: Partial<SavedBook> = {};
        if ((!b.coverDataUrl && (!b.coverUrl || isKnownInvalidCoverUrl(b.coverUrl))) && resolved.coverUrl) {
          patch.coverUrl = resolved.coverUrl;
        }
        if ((!b.customHeight || isSpanishIsbn) && resolved.customHeight) {
          patch.customHeight = resolved.customHeight;
        }
        if ((!b.customDepth || isSpanishIsbn) && resolved.customDepth) {
          patch.customDepth = resolved.customDepth;
        }
        if ((!b.customThickness || isSpanishIsbn) && resolved.customThickness) {
          patch.customThickness = resolved.customThickness;
        }
        if (
          resolved.pageCount &&
          resolved.pageCount > 0 &&
          (!b.pageCount || b.pageCount === 320 || b.pageCount === 300 || isSpanishIsbn)
        ) {
          patch.pageCount = resolved.pageCount;
        }

        if (Object.keys(patch).length > 0) {
          await db.books.update(b.id, patch).catch(() => {});
        }
        if (patch.coverUrl) {
          cacheBookCoverLocally(patch.coverUrl, b.id, b.isbn, resolved.coverCandidates).catch(() => {});
        }
        if (resolved.customHeight || resolved.pageCount) {
          try {
            localStorage.setItem(`books_v3_dim_${b.id}`, '1');
          } catch {
            // ignore
          }
        }
      }
    } finally {
      isBackfillingDimensions = false;
    }
  })();
}
