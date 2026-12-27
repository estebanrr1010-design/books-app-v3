import Dexie, { type Table } from 'dexie';

export type BindingFinish = 'auto' | 'cloth' | 'leather' | 'glossy' | 'matte';
export type FoilStyle = 'auto' | 'gold' | 'silver' | 'ink';
export type ReadingStatus = 'unread' | 'reading' | 'finished' | 'favorite';
export type HighlightTone = 'none' | 'amber' | 'sage' | 'rose';
export type EntryTag = 'passage' | 'quote' | 'idea' | 'character' | 'verse';

export interface FormattedBlock {
  id: string;
  type: 'chapter' | 'paragraph' | 'blockquote' | 'dialogue' | 'verse' | 'divider';
  text: string;
  indent?: boolean;
  align?: 'left' | 'center' | 'right' | 'justify';
  highlight?: HighlightTone;
}

export interface BookPageEntry {
  id?: number;
  bookId: number;
  pageNumber?: string;
  chapterTitle?: string;
  rawText: string;
  blocks: FormattedBlock[];
  dropCap?: boolean;
  highlightColor?: HighlightTone;
  highlightedQuote?: string;
  marginNote?: string;
  tag?: EntryTag;
  sourcePhotoThumb?: string;
  isFavorite?: boolean;
  createdAt: number;
  syncId?: string;
  updatedAt?: number;
}

export interface ShelfCollection {
  id?: number;
  name: string;
  createdAt: number;
  syncId?: string;
  updatedAt?: number;
}

export type ReadingSessionMode = 'timer' | 'stopwatch' | 'manual';

export interface BookReadingSession {
  id?: number;
  bookId: number;
  durationSeconds: number;
  dateKey: string; // Local calendar date 'YYYY-MM-DD'
  mode: ReadingSessionMode;
  createdAt: number;
  syncId?: string;
  updatedAt?: number;
}

export interface SavedBook {
  id?: number;
  shelfCollectionId?: number;
  title: string;
  author: string;
  isbn: string;
  coverUrl: string;
  coverDataUrl?: string;
  spineUrl?: string;
  backCoverUrl?: string;
  color: string;
  extractedColor?: string;
  rating: number;
  review: string;
  personalNotes?: string;
  pageCount?: number;
  currentPage?: number;
  customHeight?: number;
  customThickness?: number;
  customDepth?: number;
  format?: string;
  bindingFinish?: BindingFinish;
  foilStyle?: FoilStyle;
  readingStatus?: ReadingStatus;
  isFavorite?: boolean;
  shelfRow?: number;
  shelfIndex?: number;
  dateAdded: number;
  syncId?: string;
  updatedAt?: number;
}

export interface SyncMetaRecord {
  key: string;
  value: string;
}

export interface SyncTombstoneRecord {
  id?: number;
  entityType: 'shelf' | 'book' | 'entry' | 'session';
  syncId: string;
  deletedAt: number;
}

export class BooksDatabase extends Dexie {
  books!: Table<SavedBook, number>;
  entries!: Table<BookPageEntry, number>;
  shelves!: Table<ShelfCollection, number>;
  sessions!: Table<BookReadingSession, number>;
  syncMeta!: Table<SyncMetaRecord, string>;
  syncTombstones!: Table<SyncTombstoneRecord, number>;

  constructor() {
    super('BooksAppV3DB');
    this.version(5).stores({
      books: '++id, isbn, title, shelfRow, shelfIndex, dateAdded'
    });
    this.version(6).stores({
      books: '++id, isbn, title, shelfRow, shelfIndex, dateAdded, readingStatus',
      entries: '++id, bookId, pageNumber, createdAt, isFavorite'
    });
    this.version(7).stores({
      books: '++id, shelfCollectionId, isbn, title, shelfRow, shelfIndex, dateAdded, readingStatus',
      entries: '++id, bookId, pageNumber, createdAt, isFavorite',
      shelves: '++id, name, createdAt'
    });
    this.version(8).stores({
      books: '++id, shelfCollectionId, isbn, title, shelfRow, shelfIndex, dateAdded, readingStatus',
      entries: '++id, bookId, pageNumber, createdAt, isFavorite',
      shelves: '++id, name, createdAt',
      sessions: '++id, bookId, dateKey, createdAt'
    });
    this.version(9).stores({
      books: '++id, syncId, shelfCollectionId, isbn, title, shelfRow, shelfIndex, dateAdded, readingStatus',
      entries: '++id, syncId, bookId, pageNumber, createdAt, isFavorite',
      shelves: '++id, syncId, name, createdAt',
      sessions: '++id, syncId, bookId, dateKey, createdAt',
      syncMeta: 'key',
      syncTombstones: '++id, [entityType+syncId], deletedAt'
    });
  }
}

export const db = new BooksDatabase();
