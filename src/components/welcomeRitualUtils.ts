export type WelcomeRitualPhase =
  | 'inactive'
  | 'awaiting-pull'
  | 'igniting-closeup'
  | 'craning-lit';

export type SameDayIsoIntroPhase = 'inactive' | 'holding-far' | 'gliding-in';

export interface DirectLampChainInput {
  isHeld: boolean;
  pullDispWorld: number;
  sideNorm: number;
  progress: number;
  armed: boolean;
  releaseStretchWorld: number;
  recoilNonce: number;
  igniteNonce: number;
}

export const LAMP_BASE_CORD_LEN = 0.56;
export const LAMP_MAX_PULL_WORLD = 0.6;
export const LAMP_FULL_PULL_PX = 132;
export const LAMP_RELEASE_LATCH_MIN_PX = 104;

export function createInitialDirectLampChainInput(): DirectLampChainInput {
  return {
    isHeld: false,
    pullDispWorld: 0,
    sideNorm: 0,
    progress: 0,
    armed: false,
    releaseStretchWorld: 0,
    recoilNonce: 0,
    igniteNonce: 0
  };
}

// Run the Welcome Back brass-cord pull strictly once per local calendar day (YYYY-MM-DD);
// all subsequent same-day refreshes open from a faraway isometric-perspective view of the shelf!
export const DAILY_CORD_PULL_DATE_KEY = 'books_v3_daily_cord_date_v1';
export const WELCOME_AWAY_THRESHOLD_MS = 15 * 60 * 1000;
export const WELCOME_LAST_HIDDEN_KEY = 'books_v3_last_hidden_ts_v1';
const WELCOME_LAST_QUOTE_IDX_KEY = 'books_v3_last_welcome_quote_idx_v1';

export function getLocalCalendarDateKey(ts = Date.now()): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function hasPulledCordToday(nowMs = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(DAILY_CORD_PULL_DATE_KEY) === getLocalCalendarDateKey(nowMs);
  } catch {
    return false;
  }
}

export function markCordPulledToday(nowMs = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DAILY_CORD_PULL_DATE_KEY, getLocalCalendarDateKey(nowMs));
  } catch {
    // ignore storage errors
  }
}

const CURATED_BOOK_PHRASES: readonly string[] = [
  '“A room without books is like a body without a soul.”',
  '“A book is a dream that you hold in your hands.”',
  '“Between the pages of a book is a lovely place to be.”',
  '“Books are a uniquely portable magic.”',
  '“A reader lives a thousand lives before he dies.”',
  '“There is no friend as loyal as a book.”',
  '“Once you learn to read, you will be forever free.”',
  '“We read to know we are not alone.”',
  '“I have always imagined that Paradise will be a kind of library.”',
  '“Reading gives us someplace to go when we have to stay where we are.”',
  '“Books are mirrors: you only see in them what you already have inside you.”',
  '“A good book has no ending.”',
  '“To acquire the habit of reading is to construct for yourself a refuge.”',
  '“Some books leave us free and some books make us free.”',
  '“A house without books is like a room without windows.”',
  '“Books wash away from the soul the dust of everyday life.”'
];

export function pickNextWelcomeBookPhrase(): string {
  const total = CURATED_BOOK_PHRASES.length;
  if (typeof window === 'undefined') return CURATED_BOOK_PHRASES[0];

  let prevIdx = -1;
  try {
    const raw = localStorage.getItem(WELCOME_LAST_QUOTE_IDX_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed < total) {
        prevIdx = parsed;
      }
    }
  } catch {
    // ignore storage errors
  }

  let nextIdx = Math.floor(Math.random() * total);
  if (total > 1 && nextIdx === prevIdx) {
    nextIdx = (nextIdx + 1 + Math.floor(Math.random() * (total - 1))) % total;
  }

  try {
    localStorage.setItem(WELCOME_LAST_QUOTE_IDX_KEY, String(nextIdx));
  } catch {
    // ignore storage errors
  }

  return CURATED_BOOK_PHRASES[nextIdx];
}

export function resolveWelcomeReaderName(
  user: { displayName?: string | null; email?: string | null } | null | undefined
): string | null {
  if (!user) return null;
  const trimmedName = (user.displayName || '').trim();
  if (trimmedName.length > 0) {
    return trimmedName;
  }
  const emailPrefix = (user.email || '').split('@')[0]?.trim() || '';
  if (emailPrefix.length > 0) {
    const cleaned = emailPrefix.replace(/[._-]+/g, ' ').trim();
    if (cleaned.length > 0) {
      return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }
  }
  return null;
}
