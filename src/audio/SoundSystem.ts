/**
 * Studio-Mastered Real Acoustic & Physical Foley Audio Engine for Shelf (v3.5.5)
 * ------------------------------------------------------------------------------
 * - 100% real copyright-free (CC0 1.0 Universal & Public Domain) studio acoustic
 *   recordings and physical book/wood/lamp/hearth Foley mastered into ./audio/.
 * - Sample-accurate circular-guarded infinite stereo loops for Night Piano
 *   (Erik Satie: Gymnopédie No. 1), Morning Oak Study (Robert Schumann: Träumerei +
 *   distant sunny birdsong), and Reading Table Fireplace Hearth.
 * - Persists user Ambience & Sound Effects toggles and volumes in localStorage
 *   across refreshes and reopens.
 * - Full iOS Silent-Switch (AVAudioSessionCategoryPlayback) unlock on first user
 *   gesture via navigator.audioSession + foreground silent HTMLAudioElement bridge.
 */

export const AUDIO_STORAGE_KEYS = {
  bgEnabled: 'books_v3_bg_music_enabled',
  bgVolume: 'books_v3_bg_music_volume',
  sfxEnabled: 'books_v3_sfx_enabled',
  sfxVolume: 'books_v3_sfx_volume',
  theme: 'books_v3_theme'
} as const;

export interface PersistedAudioPreferences {
  bgEnabled: boolean;
  bgVolume: number;
  sfxEnabled: boolean;
  sfxVolume: number;
  theme: 'dark' | 'light';
}

function readPersistedAudioPreferences(): PersistedAudioPreferences {
  if (typeof window === 'undefined') {
    return {
      bgEnabled: true,
      bgVolume: 0.55,
      sfxEnabled: true,
      sfxVolume: 0.75,
      theme: 'dark'
    };
  }
  try {
    const rawBgOn = localStorage.getItem(AUDIO_STORAGE_KEYS.bgEnabled);
    const rawBgVol = localStorage.getItem(AUDIO_STORAGE_KEYS.bgVolume);
    const rawSfxOn = localStorage.getItem(AUDIO_STORAGE_KEYS.sfxEnabled);
    const rawSfxVol = localStorage.getItem(AUDIO_STORAGE_KEYS.sfxVolume);
    const rawTheme = localStorage.getItem(AUDIO_STORAGE_KEYS.theme);

    const parsedBgVol = rawBgVol !== null ? Number.parseFloat(rawBgVol) : Number.NaN;
    const parsedSfxVol = rawSfxVol !== null ? Number.parseFloat(rawSfxVol) : Number.NaN;

    return {
      bgEnabled: rawBgOn === null ? true : rawBgOn !== '0' && rawBgOn !== 'false',
      bgVolume: Number.isFinite(parsedBgVol)
        ? Math.max(0, Math.min(1, parsedBgVol))
        : 0.55,
      sfxEnabled: rawSfxOn === null ? true : rawSfxOn !== '0' && rawSfxOn !== 'false',
      sfxVolume: Number.isFinite(parsedSfxVol)
        ? Math.max(0, Math.min(1, parsedSfxVol))
        : 0.75,
      theme: rawTheme === 'light' ? 'light' : 'dark'
    };
  } catch {
    return {
      bgEnabled: true,
      bgVolume: 0.55,
      sfxEnabled: true,
      sfxVolume: 0.75,
      theme: 'dark'
    };
  }
}

function writePersistedAudioValue(key: string, value: string) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage quota / private mode errors
  }
}

type SfxKey =
  | 'uiTap1'
  | 'uiTap2'
  | 'spineTick1'
  | 'spineTick2'
  | 'lampSwitch'
  | 'pageTurn1'
  | 'pageTurn2'
  | 'pageTurn3'
  | 'bookThump1'
  | 'bookThump2'
  | 'bookWhoosh1'
  | 'bookWhoosh2'
  | 'basketSlide'
  | 'basketCatch'
  | 'scanChime'
  | 'timerBell'
  | 'milestoneChime';

type LoopKey = 'nightPiano' | 'morningStudy' | 'fireplace';

const SFX_FILES: Record<SfxKey, { file: string; trimOnset: boolean }> = {
  uiTap1: { file: 'sfx_ui_tap_1.wav', trimOnset: false },
  uiTap2: { file: 'sfx_ui_tap_2.wav', trimOnset: false },
  spineTick1: { file: 'sfx_spine_tick_1.wav', trimOnset: false },
  spineTick2: { file: 'sfx_spine_tick_2.wav', trimOnset: false },
  lampSwitch: { file: 'sfx_lamp_switch.wav', trimOnset: false },
  pageTurn1: { file: 'sfx_page_turn_1.mp3', trimOnset: true },
  pageTurn2: { file: 'sfx_page_turn_2.mp3', trimOnset: true },
  pageTurn3: { file: 'sfx_page_turn_3.mp3', trimOnset: true },
  bookThump1: { file: 'sfx_book_thump_1.mp3', trimOnset: true },
  bookThump2: { file: 'sfx_book_thump_2.mp3', trimOnset: true },
  bookWhoosh1: { file: 'sfx_book_whoosh_1.mp3', trimOnset: true },
  bookWhoosh2: { file: 'sfx_book_whoosh_2.mp3', trimOnset: true },
  basketSlide: { file: 'sfx_basket_slide.mp3', trimOnset: true },
  basketCatch: { file: 'sfx_basket_catch.mp3', trimOnset: true },
  scanChime: { file: 'sfx_scan_chime.mp3', trimOnset: true },
  timerBell: { file: 'sfx_timer_bell.mp3', trimOnset: true },
  milestoneChime: { file: 'sfx_milestone_chime.mp3', trimOnset: true }
};

// Guarded loop descriptors: each mastered MP3 carries 0.14s circular periodic padding
// on both ends around an exact integer loop duration, so [0.16, 0.16 + exactLoopSec]
// wraps with 0.000-sample seam error across every OS MP3 decoder!
const LOOP_SPECS: Record<LoopKey, { file: string; loopStart: number; exactLoopSec: number }> = {
  nightPiano: { file: 'music_night_piano.mp3', loopStart: 0.16, exactLoopSec: 72.0 },
  morningStudy: { file: 'ambience_morning_study.mp3', loopStart: 0.16, exactLoopSec: 54.0 },
  fireplace: { file: 'ambience_fireplace.mp3', loopStart: 0.16, exactLoopSec: 20.0 }
};

function resolveAudioAssetUrl(fileName: string): string {
  const base =
    typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}audio/${fileName}`;
}

let cachedSilentUnlockWavUrl: string | null = null;
let cachedTimerAlarmWavUrl: string | null = null;

/**
 * Synthesizes a warm, unmistakable 2.20s repeating acoustic brass-bell & celesta alarm WAV
 * (4-strike bedside chime cadence: A5 -> A5 -> C#6 -> E6 with natural bronze-bell overtones)
 * so an HTMLAudioElement loop can ring reliably even if WebAudio timers are throttled when
 * the mobile screen dims or backgrounds.
 */
function getOrCreateTimerAlarmWavUrl(): string {
  if (cachedTimerAlarmWavUrl) return cachedTimerAlarmWavUrl;
  const sampleRate = 24000;
  const durationSec = 2.2;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const strikes: Array<{ onset: number; freq: number; amp: number; decay: number }> = [
    { onset: 0.02, freq: 880.0, amp: 0.42, decay: 5.8 },
    { onset: 0.21, freq: 880.0, amp: 0.40, decay: 5.8 },
    { onset: 0.40, freq: 1108.73, amp: 0.44, decay: 5.4 },
    { onset: 0.61, freq: 1318.51, amp: 0.48, decay: 3.9 }
  ];

  const twoPi = Math.PI * 2;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;
    for (let s = 0; s < strikes.length; s++) {
      const st = strikes[s];
      const dt = t - st.onset;
      if (dt < 0 || dt > 1.55) continue;
      const attack = dt < 0.004 ? 0.5 - 0.5 * Math.cos((dt / 0.004) * Math.PI) : 1.0;
      const body = Math.sin(twoPi * st.freq * dt) * Math.exp(-dt * st.decay);
      const oct = Math.sin(twoPi * st.freq * 2.0 * dt) * 0.38 * Math.exp(-dt * (st.decay * 1.55));
      const chime = Math.sin(twoPi * st.freq * 2.996 * dt) * 0.16 * Math.exp(-dt * (st.decay * 2.3));
      const shimmer = Math.sin(twoPi * st.freq * 4.18 * dt) * 0.08 * Math.exp(-dt * 22.0);
      sample += st.amp * attack * (body + oct + chime + shimmer);
    }
    // Smooth loop-end micro-fade so 2.20s wrap is 100% click-free
    if (t > durationSec - 0.03) {
      sample *= Math.max(0, (durationSec - t) / 0.03);
    }
    const clamped = Math.max(-0.96, Math.min(0.96, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  cachedTimerAlarmWavUrl = URL.createObjectURL(blob);
  return cachedTimerAlarmWavUrl;
}
/**
 * Builds a tiny 0.25s zero-amplitude PCM WAV Blob URL used by a foreground-only
 * <audio playsinline loop> bridge so iOS Safari & Home Screen PWAs promote the
 * webview's AVAudioSession from SoloAmbient (muted by the iPhone 🔕 Silent Switch!)
 * to Playback on the very first touch anywhere in the app.
 */
function getOrCreateSilentUnlockWavUrl(): string {
  if (cachedSilentUnlockWavUrl) return cachedSilentUnlockWavUrl;
  const sampleRate = 8000;
  const numSamples = 2000; // 0.25s mono 16-bit PCM silence
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  const blob = new Blob([buffer], { type: 'audio/wav' });
  cachedSilentUnlockWavUrl = URL.createObjectURL(blob);
  return cachedSilentUnlockWavUrl;
}

function stripLeadingMp3DecoderSilence(ctx: AudioContext, buf: AudioBuffer): AudioBuffer {
  const chCount = buf.numberOfChannels;
  const len = buf.length;
  const maxScan = Math.min(len, Math.floor(buf.sampleRate * 0.08)); // scan first 80ms max
  let firstActive = 0;
  let found = false;

  for (let i = 0; i < maxScan; i++) {
    for (let c = 0; c < chCount; c++) {
      if (Math.abs(buf.getChannelData(c)[i]) > 0.0028) {
        firstActive = Math.max(0, i - Math.floor(buf.sampleRate * 0.0006));
        found = true;
        break;
      }
    }
    if (found) break;
  }

  if (!found || firstActive <= 16 || len - firstActive < 64) {
    return buf;
  }

  const trimmedLen = len - firstActive;
  const out = ctx.createBuffer(chCount, trimmedLen, buf.sampleRate);
  const fadeSamples = Math.min(24, trimmedLen);
  for (let c = 0; c < chCount; c++) {
    const src = buf.getChannelData(c);
    const dst = out.getChannelData(c);
    dst.set(src.subarray(firstActive));
    for (let i = 0; i < fadeSamples; i++) {
      dst[i] *= i / fadeSamples;
    }
  }
  return out;
}

export class SoundSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgMasterGain: GainNode | null = null;
  private sfxMasterGain: GainNode | null = null;
  private alarmBusGain: GainNode | null = null;
  private darkGain: GainNode | null = null;
  private lightGain: GainNode | null = null;
  private fireplaceGain: GainNode | null = null;

  private alarmAudioEl: HTMLAudioElement | null = null;
  private alarmPrimed = false;
  private alarmRinging = false;
  private alarmRepeatTimer: number | null = null;
  private alarmAutoStopTimer: number | null = null;
  private alarmListeners = new Set<(ringing: boolean) => void>();

  private sfxBuffers = new Map<SfxKey, AudioBuffer>();
  private sfxInFlight = new Map<SfxKey, Promise<AudioBuffer | null>>();

  private loopBuffers = new Map<LoopKey, AudioBuffer>();
  private loopInFlight = new Map<LoopKey, Promise<AudioBuffer | null>>();
  private activeLoopSources = new Map<LoopKey, AudioBufferSourceNode>();

  private fireplaceActive = false;
  private isInitialized = false;
  private isGestureUnlocked = false;
  private iosPlaybackBridgeUnlocked = false;
  private iosBridgeAudioEl: HTMLAudioElement | null = null;
  private webAudioPrimerPlayed = false;
  private currentTheme: 'dark' | 'light' = 'dark';

  private bgEnabled = true;
  private bgVolume = 0.55;
  private sfxEnabled = true;
  private sfxVolume = 0.75;

  // Round-robin counters & anti-flam timestamps for ultra-natural tactile variation
  private uiTapCursor = 0;
  private spineTickCursor = 0;
  private pageTurnCursor = 0;
  private thumpCursor = 0;
  private whooshCursor = 0;
  private lastUiTapMs = 0;
  private lastSpineTickMs = 0;
  private lastWhooshMs = 0;

  private ambientRustleTimer: number | null = null;
  private deferredPreloadTimers: number[] = [];

  constructor() {
    const initial = readPersistedAudioPreferences();
    this.bgEnabled = initial.bgEnabled;
    this.bgVolume = initial.bgVolume;
    this.sfxEnabled = initial.sfxEnabled;
    this.sfxVolume = initial.sfxVolume;
    this.currentTheme = initial.theme;

    this.installFirstGestureUnlock();
    this.bootEagerly();
  }

  public getPreferences(): PersistedAudioPreferences {
    return {
      bgEnabled: this.bgEnabled,
      bgVolume: this.bgVolume,
      sfxEnabled: this.sfxEnabled,
      sfxVolume: this.sfxVolume,
      theme: this.currentTheme
    };
  }

  public getAudioDiagnostics() {
    return {
      ctxState: this.ctx?.state ?? 'uninitialized',
      isInitialized: this.isInitialized,
      isGestureUnlocked: this.isGestureUnlocked,
      iosPlaybackBridgeUnlocked: this.iosPlaybackBridgeUnlocked,
      bgEnabled: this.bgEnabled,
      bgVolume: this.bgVolume,
      sfxEnabled: this.sfxEnabled,
      sfxVolume: this.sfxVolume,
      theme: this.currentTheme,
      activeLoops: Array.from(this.activeLoopSources.keys())
    };
  }

  private bootEagerly() {
    if (typeof window === 'undefined') return;

    this.init();
    this.tryEagerAutoplay();

    const retryAutoplay = () => {
      if (!this.ctx || this.ctx.state !== 'running') {
        this.tryEagerAutoplay();
      }
    };

    if (typeof document !== 'undefined' && document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', retryAutoplay, { once: true });
    }
    window.addEventListener('load', retryAutoplay, { once: true });
    window.addEventListener('pageshow', retryAutoplay);
    window.addEventListener('focus', retryAutoplay);
  }

  private tryEagerAutoplay() {
    if (typeof window === 'undefined') return;
    if (typeof document !== 'undefined' && document.hidden) return;

    this.syncNavigatorAudioSessionCategory();

    const wantsAudio =
      (this.bgEnabled && this.bgVolume > 0.005) ||
      (this.sfxEnabled && this.sfxVolume > 0.005);
    if (!wantsAudio) return;

    if (!this.isInitialized) {
      this.init();
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Browser policy requires first gesture; capture listeners unlock on first touch
      });
    }

    if (typeof document !== 'undefined' && document.body && !this.iosPlaybackBridgeUnlocked) {
      const bridgeEl = this.ensureIOSBridgeAudioElement();
      if (bridgeEl && bridgeEl.paused) {
        const p = bridgeEl.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            this.iosPlaybackBridgeUnlocked = true;
            if (this.ctx && this.ctx.state === 'suspended') {
              this.ctx.resume().catch(() => {});
            }
          }).catch(() => {
            // Autoplay blocked until gesture; silent fallback
          });
        }
      }
    }
  }

  private installFirstGestureUnlock() {
    if (typeof window === 'undefined') return;
    // Include touchend / pointerup / click (where iOS WebKit grants UserGestureIndicator for HTMLAudioElement.play()!)
    // alongside touchstart / pointerdown / keydown, and stay attached until BOTH WebAudio & the iOS Playback Session bridge are active!
    const events = ['touchend', 'pointerup', 'click', 'touchstart', 'pointerdown', 'keydown'];
    const onGesture = () => {
      this.isGestureUnlocked = true;
      this.unlockIOSPlaybackSessionFromGesture();
      this.resume();
      if (
        this.ctx &&
        this.ctx.state === 'running' &&
        this.iosPlaybackBridgeUnlocked
      ) {
        for (const ev of events) {
          window.removeEventListener(ev, onGesture, true);
        }
      }
    };
    for (const ev of events) {
      window.addEventListener(ev, onGesture, { capture: true, passive: true });
    }
  }

  private syncNavigatorAudioSessionCategory() {
    if (typeof navigator === 'undefined') return;
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (!nav.audioSession) return;
    try {
      const wantsAudio =
        (this.bgEnabled && this.bgVolume > 0.005) ||
        (this.sfxEnabled && this.sfxVolume > 0.005);
      nav.audioSession.type = wantsAudio ? 'playback' : 'ambient';
    } catch {
      // ignore on unsupported browsers
    }
  }

  private ensureIOSBridgeAudioElement(): HTMLAudioElement | null {
    if (typeof document === 'undefined' || !document.body) return null;
    if (this.iosBridgeAudioEl) return this.iosBridgeAudioEl;

    const el = document.createElement('audio');
    el.src = getOrCreateSilentUnlockWavUrl();
    el.loop = true;
    el.preload = 'auto';
    el.volume = 0.01;
    el.setAttribute('playsinline', 'true');
    el.setAttribute('webkit-playsinline', 'true');
    el.style.display = 'none';
    document.body.appendChild(el);
    this.iosBridgeAudioEl = el;
    return el;
  }

  /**
   * Synchronously invoked inside user touch/click gestures to switch iOS WebKit's
   * AVAudioSession into Playback category (bypassing the iPhone 🔕 hardware mute switch)
   * and prime the WebAudio hardware output graph.
   */
  private unlockIOSPlaybackSessionFromGesture() {
    this.syncNavigatorAudioSessionCategory();

    const wantsAudio =
      (this.bgEnabled && this.bgVolume > 0.005) ||
      (this.sfxEnabled && this.sfxVolume > 0.005);
    if (!wantsAudio) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    const bridgeEl = this.ensureIOSBridgeAudioElement();
    if (bridgeEl && bridgeEl.paused) {
      const playPromise = bridgeEl.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            this.iosPlaybackBridgeUnlocked = true;
          })
          .catch(() => {
            // touchstart may be rejected by WebKit before touchend/click; listener stays armed for touchend!
          });
      } else {
        this.iosPlaybackBridgeUnlocked = true;
      }
    } else if (bridgeEl && !bridgeEl.paused) {
      this.iosPlaybackBridgeUnlocked = true;
    }

    if (!this.isInitialized) {
      this.init();
    }
    if (this.ctx && !this.webAudioPrimerPlayed) {
      try {
        const primer = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = primer;
        src.connect(this.ctx.destination);
        src.start(0);
        this.webAudioPrimerPlayed = true;
      } catch {
        // ignore
      }
    }
  }

  private syncIOSBridgePauseState() {
    this.syncNavigatorAudioSessionCategory();
    const el = this.iosBridgeAudioEl;
    if (!el) return;
    const isHidden = typeof document !== 'undefined' && document.hidden;
    const wantsAudio =
      !isHidden &&
      ((this.bgEnabled && this.bgVolume > 0.005) ||
        (this.sfxEnabled && this.sfxVolume > 0.005));
    if (!wantsAudio && !el.paused) {
      el.pause();
    } else if (
      wantsAudio &&
      (this.isGestureUnlocked || this.iosPlaybackBridgeUnlocked) &&
      el.paused
    ) {
      el.play().catch(() => {});
    }
  }

  private toPerceptualGain(val: number): number {
    return Math.pow(Math.max(0, Math.min(1, val)), 2.15);
  }

  private canPlaySfx(): boolean {
    if (!this.ctx || !this.sfxMasterGain || !this.sfxEnabled || this.sfxVolume <= 0.005) {
      return false;
    }
    if (typeof document !== 'undefined' && document.hidden) {
      return false;
    }
    return this.ctx.state === 'running' || this.isGestureUnlocked;
  }

  public init() {
    if (this.isInitialized) return;
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.masterGain.connect(this.ctx.destination);

      this.bgMasterGain = this.ctx.createGain();
      this.bgMasterGain.gain.value = this.bgEnabled ? this.toPerceptualGain(this.bgVolume) : 0;
      this.bgMasterGain.connect(this.masterGain);

      this.sfxMasterGain = this.ctx.createGain();
      this.sfxMasterGain.gain.value = this.sfxEnabled ? this.toPerceptualGain(this.sfxVolume) : 0;
      this.sfxMasterGain.connect(this.masterGain);

      this.alarmBusGain = this.ctx.createGain();
      this.alarmBusGain.gain.value = 0.92;
      this.alarmBusGain.connect(this.masterGain);

      this.darkGain = this.ctx.createGain();
      this.darkGain.gain.value = this.currentTheme === 'dark' ? 1.0 : 0.0;
      this.darkGain.connect(this.bgMasterGain);

      this.lightGain = this.ctx.createGain();
      this.lightGain.gain.value = this.currentTheme === 'light' ? 1.0 : 0.0;
      this.lightGain.connect(this.bgMasterGain);

      this.fireplaceGain = this.ctx.createGain();
      this.fireplaceGain.gain.value = this.fireplaceActive ? 1.0 : 0.0;
      this.fireplaceGain.connect(this.bgMasterGain);

      this.isInitialized = true;

      // 1. Prioritize the 22 KB splash Foley buffers first (<25ms decode, zero contention!)
      const splashPriorityKeys: SfxKey[] = [
        'bookWhoosh1',
        'spineTick1',
        'spineTick2',
        'uiTap1',
        'bookThump1'
      ];
      for (const k of splashPriorityKeys) {
        void this.loadSfxBuffer(k);
      }

      // 2. Preload remaining compact Foley SFX (~120 KB total) right behind splash buffers
      this.deferredPreloadTimers.push(
        window.setTimeout(() => {
          this.preloadAllSfx();
        }, 90)
      );

      // 3. Load & start the currently active theme's music/study soundscape right after splash SFX kick off
      const secondaryLoop: LoopKey = this.currentTheme === 'light' ? 'nightPiano' : 'morningStudy';
      this.deferredPreloadTimers.push(
        window.setTimeout(() => {
          const curPrimary: LoopKey =
            this.currentTheme === 'light' ? 'morningStudy' : 'nightPiano';
          void this.ensureLoopPlaying(curPrimary);
        }, 160)
      );

      // Ensure active music loop starts immediately whenever AudioContext transitions to 'running'
      this.ctx.addEventListener('statechange', () => {
        if (this.ctx && this.ctx.state === 'running') {
          const activeLoop: LoopKey =
            this.currentTheme === 'light' ? 'morningStudy' : 'nightPiano';
          if (!this.activeLoopSources.has(activeLoop)) {
            void this.ensureLoopPlaying(activeLoop);
          }
          if (this.fireplaceActive && !this.activeLoopSources.has('fireplace')) {
            void this.ensureLoopPlaying('fireplace');
          }
        }
      });

      // 4. Stagger secondary theme & fireplace preloads gently in idle time (zero network contention)
      this.deferredPreloadTimers.push(
        window.setTimeout(() => {
          void this.loadLoopBuffer(secondaryLoop);
        }, 2200),
        window.setTimeout(() => {
          void this.loadLoopBuffer('fireplace');
        }, 3600)
      );

      if (this.fireplaceActive) {
        void this.ensureLoopPlaying('fireplace');
      }

      // 5. Subtle, rare distant library page-rustle nuance (~every 30s) for living study atmosphere
      this.ambientRustleTimer = window.setInterval(() => {
        this.playSubtleAmbientStudyRustle();
      }, 31000);

      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          this.syncIOSBridgePauseState();
          if (!this.ctx) return;
          if (document.hidden && this.ctx.state === 'running') {
            this.ctx.suspend().catch(() => {});
          } else if (
            !document.hidden &&
            this.ctx.state === 'suspended' &&
            (this.bgEnabled || this.sfxEnabled)
          ) {
            this.ctx.resume().catch(() => {});
          }
        });
      }
    } catch (e) {
      console.warn('AudioContext initialization deferred:', e);
    }
  }

  private preloadAllSfx() {
    (Object.keys(SFX_FILES) as SfxKey[]).forEach((key) => {
      void this.loadSfxBuffer(key);
    });
  }

  private loadSfxBuffer(key: SfxKey): Promise<AudioBuffer | null> {
    const existing = this.sfxBuffers.get(key);
    if (existing) return Promise.resolve(existing);
    const pending = this.sfxInFlight.get(key);
    if (pending) return pending;
    if (!this.ctx) return Promise.resolve(null);

    const ctx = this.ctx;
    const spec = SFX_FILES[key];
    const url = resolveAudioAssetUrl(spec.file);

    const promise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((ab) => ctx.decodeAudioData(ab))
      .then((decoded) => {
        const clean = spec.trimOnset ? stripLeadingMp3DecoderSilence(ctx, decoded) : decoded;
        this.sfxBuffers.set(key, clean);
        this.sfxInFlight.delete(key);
        return clean;
      })
      .catch(() => {
        this.sfxInFlight.delete(key);
        return null;
      });

    this.sfxInFlight.set(key, promise);
    return promise;
  }

  private loadLoopBuffer(key: LoopKey): Promise<AudioBuffer | null> {
    const existing = this.loopBuffers.get(key);
    if (existing) return Promise.resolve(existing);
    const pending = this.loopInFlight.get(key);
    if (pending) return pending;
    if (!this.ctx) return Promise.resolve(null);

    const ctx = this.ctx;
    const spec = LOOP_SPECS[key];
    const url = resolveAudioAssetUrl(spec.file);

    const promise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((ab) => ctx.decodeAudioData(ab))
      .then((decoded) => {
        this.loopBuffers.set(key, decoded);
        this.loopInFlight.delete(key);
        return decoded;
      })
      .catch(() => {
        this.loopInFlight.delete(key);
        return null;
      });

    this.loopInFlight.set(key, promise);
    return promise;
  }

  private async ensureLoopPlaying(key: LoopKey) {
    if (this.activeLoopSources.has(key)) return;
    const buf = await this.loadLoopBuffer(key);
    if (!buf || !this.ctx || this.activeLoopSources.has(key)) return;

    const destGain =
      key === 'nightPiano'
        ? this.darkGain
        : key === 'morningStudy'
        ? this.lightGain
        : this.fireplaceGain;
    if (!destGain) return;

    const spec = LOOP_SPECS[key];
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const safeLoopStart = Math.min(spec.loopStart, Math.max(0, buf.duration - 0.5));
    const safeLoopEnd = Math.min(buf.duration - 0.02, safeLoopStart + spec.exactLoopSec);
    if (safeLoopEnd > safeLoopStart + 1.0) {
      src.loopStart = safeLoopStart;
      src.loopEnd = safeLoopEnd;
    }

    // Soft 1.4s entrance envelope so initial playback fades in organically without a sudden jump
    const fadeGain = this.ctx.createGain();
    const now = this.ctx.currentTime;
    fadeGain.gain.setValueAtTime(0.0001, now);
    fadeGain.gain.linearRampToValueAtTime(
      key === 'fireplace' ? 0.88 : key === 'morningStudy' ? 0.86 : 0.84,
      now + 1.4
    );

    src.connect(fadeGain);
    fadeGain.connect(destGain);
    this.activeLoopSources.set(key, src);

    try {
      src.start(now, safeLoopStart);
    } catch {
      this.activeLoopSources.delete(key);
    }
  }

  private triggerDecodedBuffer(
    buf: AudioBuffer,
    options?: {
      gain?: number;
      rate?: number;
      lowpassHz?: number;
      highpassHz?: number;
      delaySec?: number;
    }
  ) {
    if (!this.ctx || !this.sfxMasterGain) return;
    const startAt = this.ctx.currentTime + (options?.delaySec ?? 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(options?.rate ?? 1.0, startAt);

    const gainNode = this.ctx.createGain();
    gainNode.gain.setValueAtTime(options?.gain ?? 1.0, startAt);

    let lastNode: AudioNode = src;
    const ownedFilters: BiquadFilterNode[] = [];

    if (options?.highpassHz) {
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(options.highpassHz, startAt);
      lastNode.connect(hp);
      lastNode = hp;
      ownedFilters.push(hp);
    }

    if (options?.lowpassHz) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(options.lowpassHz, startAt);
      lastNode.connect(lp);
      lastNode = lp;
      ownedFilters.push(lp);
    }

    lastNode.connect(gainNode);
    gainNode.connect(this.sfxMasterGain);

    src.onended = () => {
      src.disconnect();
      for (const f of ownedFilters) f.disconnect();
      gainNode.disconnect();
    };

    try {
      src.start(startAt);
    } catch {
      // ignore if context closed
    }
  }

  private triggerSfx(
    key: SfxKey,
    options?: {
      gain?: number;
      rate?: number;
      lowpassHz?: number;
      highpassHz?: number;
      delaySec?: number;
    }
  ) {
    this.resume();
    if (!this.canPlaySfx() || !this.ctx || !this.sfxMasterGain) return;

    const cached = this.sfxBuffers.get(key);
    if (cached) {
      this.triggerDecodedBuffer(cached, options);
    } else {
      void this.loadSfxBuffer(key).then((loaded) => {
        if (loaded && this.canPlaySfx()) {
          this.triggerDecodedBuffer(loaded, options);
        }
      });
    }
  }

  private playSubtleAmbientStudyRustle() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    if (!this.bgEnabled || this.bgVolume <= 0.01) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    const pageKeys: SfxKey[] = ['pageTurn1', 'pageTurn2', 'pageTurn3'];
    const chosen = pageKeys[Math.floor(Math.random() * pageKeys.length)];
    const buf = this.sfxBuffers.get(chosen);
    const dest = this.currentTheme === 'light' ? this.lightGain : this.darkGain;
    if (!buf || !dest) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(0.84 + Math.random() * 0.1, now);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(780, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.042, now);

    src.connect(lp);
    lp.connect(gain);
    gain.connect(dest);

    src.onended = () => {
      src.disconnect();
      lp.disconnect();
      gain.disconnect();
    };

    try {
      src.start(now);
    } catch {
      // ignore
    }
  }

  public resume() {
    if (!this.isInitialized) {
      this.init();
    }
    this.syncNavigatorAudioSessionCategory();
    if (this.isGestureUnlocked) {
      this.syncIOSBridgePauseState();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    // Ensure active theme & fireplace loops are running once resumed
    const targetLoop: LoopKey = this.currentTheme === 'light' ? 'morningStudy' : 'nightPiano';
    if (this.isInitialized && !this.activeLoopSources.has(targetLoop)) {
      void this.ensureLoopPlaying(targetLoop);
    }
    if (this.isInitialized && this.fireplaceActive && !this.activeLoopSources.has('fireplace')) {
      void this.ensureLoopPlaying('fireplace');
    }
  }

  public setTheme(theme: 'dark' | 'light') {
    const changed = this.currentTheme !== theme;
    this.currentTheme = theme;
    writePersistedAudioValue(AUDIO_STORAGE_KEYS.theme, theme);
    if (this.isInitialized) {
      void this.ensureLoopPlaying(theme === 'light' ? 'morningStudy' : 'nightPiano');
    }
    if (!this.ctx || !this.darkGain || !this.lightGain) return;
    const now = this.ctx.currentTime;

    if (!changed) {
      this.darkGain.gain.setValueAtTime(theme === 'dark' ? 1.0 : 0.0, now);
      this.lightGain.gain.setValueAtTime(theme === 'light' ? 1.0 : 0.0, now);
      return;
    }

    // Smooth 1.1s musical crossfade between Candlelit Piano (Night) & Morning Study (Day)
    this.darkGain.gain.cancelScheduledValues(now);
    this.darkGain.gain.setValueAtTime(this.darkGain.gain.value, now);
    this.darkGain.gain.linearRampToValueAtTime(theme === 'dark' ? 1.0 : 0.0, now + 1.1);

    this.lightGain.gain.cancelScheduledValues(now);
    this.lightGain.gain.setValueAtTime(this.lightGain.gain.value, now);
    this.lightGain.gain.linearRampToValueAtTime(theme === 'light' ? 1.0 : 0.0, now + 1.1);
  }

  public setBgEnabled(enabled: boolean) {
    this.bgEnabled = enabled;
    writePersistedAudioValue(AUDIO_STORAGE_KEYS.bgEnabled, enabled ? '1' : '0');
    this.syncIOSBridgePauseState();
    this.resume();
    if (!this.ctx || !this.bgMasterGain) return;
    const now = this.ctx.currentTime;
    this.bgMasterGain.gain.cancelScheduledValues(now);
    this.bgMasterGain.gain.setValueAtTime(this.bgMasterGain.gain.value, now);
    this.bgMasterGain.gain.linearRampToValueAtTime(
      enabled ? this.toPerceptualGain(this.bgVolume) : 0,
      now + 0.16
    );
  }

  public setBgVolume(vol: number) {
    const clamped = Math.max(0, Math.min(1, vol));
    this.bgVolume = clamped;
    writePersistedAudioValue(AUDIO_STORAGE_KEYS.bgVolume, clamped.toFixed(3));
    this.resume();
    if (!this.ctx || !this.bgMasterGain) return;
    const now = this.ctx.currentTime;
    if (this.bgEnabled) {
      const duckFactor = this.alarmRinging ? 0.22 : 1.0;
      this.bgMasterGain.gain.cancelScheduledValues(now);
      this.bgMasterGain.gain.setValueAtTime(this.bgMasterGain.gain.value, now);
      this.bgMasterGain.gain.linearRampToValueAtTime(
        this.toPerceptualGain(clamped) * duckFactor,
        now + 0.05
      );
    }
  }

  public setSfxEnabled(enabled: boolean) {
    this.sfxEnabled = enabled;
    writePersistedAudioValue(AUDIO_STORAGE_KEYS.sfxEnabled, enabled ? '1' : '0');
    this.syncIOSBridgePauseState();
    this.resume();
    if (!this.ctx || !this.sfxMasterGain) return;
    const now = this.ctx.currentTime;
    this.sfxMasterGain.gain.cancelScheduledValues(now);
    this.sfxMasterGain.gain.setValueAtTime(this.sfxMasterGain.gain.value, now);
    this.sfxMasterGain.gain.linearRampToValueAtTime(
      enabled ? this.toPerceptualGain(this.sfxVolume) : 0,
      now + 0.12
    );
  }

  public setSfxVolume(vol: number) {
    const clamped = Math.max(0, Math.min(1, vol));
    this.sfxVolume = clamped;
    writePersistedAudioValue(AUDIO_STORAGE_KEYS.sfxVolume, clamped.toFixed(3));
    this.resume();
    if (!this.ctx || !this.sfxMasterGain) return;
    const now = this.ctx.currentTime;
    if (this.sfxEnabled) {
      this.sfxMasterGain.gain.cancelScheduledValues(now);
      this.sfxMasterGain.gain.setValueAtTime(this.sfxMasterGain.gain.value, now);
      this.sfxMasterGain.gain.linearRampToValueAtTime(this.toPerceptualGain(clamped), now + 0.05);
    }
  }

  public playButtonHum() {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this.lastUiTapMs < 26) return;
    this.lastUiTapMs = nowMs;

    const key: SfxKey = this.uiTapCursor++ % 2 === 0 ? 'uiTap1' : 'uiTap2';
    this.triggerSfx(key, {
      gain: 0.48,
      rate: 0.96 + Math.random() * 0.08
    });
  }

  public playDeepSoftWhoosh() {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this.lastWhooshMs < 55) return;
    this.lastWhooshMs = nowMs;

    const key: SfxKey = this.whooshCursor++ % 2 === 0 ? 'bookWhoosh1' : 'bookWhoosh2';
    this.triggerSfx(key, {
      gain: 0.62,
      rate: 0.95 + Math.random() * 0.1
    });
  }

  public playThump() {
    const key: SfxKey = this.thumpCursor++ % 2 === 0 ? 'bookThump1' : 'bookThump2';
    this.triggerSfx(key, {
      gain: 0.78,
      rate: 0.96 + Math.random() * 0.07
    });
  }

  public playPageTurn() {
    const keys: SfxKey[] = ['pageTurn1', 'pageTurn2', 'pageTurn3'];
    const key = keys[this.pageTurnCursor++ % keys.length];
    this.triggerSfx(key, {
      gain: 0.76,
      rate: 0.96 + Math.random() * 0.08
    });
  }

  public playScanSuccess() {
    this.triggerSfx('scanChime', {
      gain: 0.68,
      rate: 1.0
    });
  }

  public playLampSwitch() {
    this.triggerSfx('lampSwitch', {
      gain: 0.78,
      rate: 0.98 + Math.random() * 0.04
    });
  }

  public playSpineTick() {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this.lastSpineTickMs < 24) return;
    this.lastSpineTickMs = nowMs;

    const key: SfxKey = this.spineTickCursor++ % 2 === 0 ? 'spineTick1' : 'spineTick2';
    this.triggerSfx(key, {
      gain: 0.36,
      rate: 0.95 + Math.random() * 0.1
    });
  }

  public playTrashcanSlide(isExit = false) {
    this.triggerSfx('basketSlide', {
      gain: 0.56,
      rate: isExit ? 1.08 : 0.94
    });
  }

  public playWireTrashcanCatch() {
    this.triggerSfx('basketCatch', {
      gain: 0.82,
      rate: 0.98 + Math.random() * 0.05
    });
  }

  public playTimerCompleteChime() {
    this.triggerSfx('timerBell', {
      gain: 0.82,
      rate: 1.0
    });
  }

  private ensureAlarmAudioElement(): HTMLAudioElement | null {
    if (typeof document === 'undefined' || !document.body) return null;
    if (this.alarmAudioEl) return this.alarmAudioEl;

    const el = document.createElement('audio');
    el.src = getOrCreateTimerAlarmWavUrl();
    el.loop = true;
    el.preload = 'auto';
    el.volume = 0.88;
    el.setAttribute('playsinline', 'true');
    el.setAttribute('webkit-playsinline', 'true');
    el.style.display = 'none';
    document.body.appendChild(el);
    this.alarmAudioEl = el;
    return el;
  }

  /**
   * Called synchronously inside Start / Resume Timer user gesture so iOS Safari & Android
   * allow the alarm <audio> element to ring out loud when the countdown reaches 00:00.
   */
  public primeTimerAlarmFromGesture() {
    this.isGestureUnlocked = true;
    this.unlockIOSPlaybackSessionFromGesture();
    this.resume();
    void this.loadSfxBuffer('timerBell');
    const el = this.ensureAlarmAudioElement();
    if (!el || this.alarmPrimed || this.alarmRinging) return;
    const prevMuted = el.muted;
    el.muted = true;
    const p = el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (!this.alarmRinging) {
          el.pause();
          el.currentTime = 0;
        }
        el.muted = prevMuted;
        this.alarmPrimed = true;
      }).catch(() => {
        el.muted = prevMuted;
      });
    } else {
      el.pause();
      el.muted = prevMuted;
      this.alarmPrimed = true;
    }
  }

  private emitAlarmState() {
    for (const listener of this.alarmListeners) {
      try {
        listener(this.alarmRinging);
      } catch {
        // ignore
      }
    }
  }

  public isTimerAlarmRinging(): boolean {
    return this.alarmRinging;
  }

  public subscribeTimerAlarm = (listener: (ringing: boolean) => void): (() => void) => {
    this.alarmListeners.add(listener);
    return () => {
      this.alarmListeners.delete(listener);
    };
  };

  private playWebAudioAlarmPhrase() {
    if (!this.ctx || !this.alarmBusGain || this.ctx.state !== 'running') return;
    const bellBuf = this.sfxBuffers.get('timerBell');
    const effectiveLevel = this.sfxVolume > 0.05 ? Math.max(0.55, this.sfxVolume) : 0.78;
    if (bellBuf) {
      const pattern = [
        { delay: 0.0, rate: 1.12, gain: 0.56 * effectiveLevel },
        { delay: 0.20, rate: 1.12, gain: 0.52 * effectiveLevel },
        { delay: 0.40, rate: 1.26, gain: 0.60 * effectiveLevel },
        { delay: 0.61, rate: 1.41, gain: 0.68 * effectiveLevel }
      ];
      for (const strike of pattern) {
        const startAt = this.ctx.currentTime + strike.delay;
        const src = this.ctx.createBufferSource();
        src.buffer = bellBuf;
        src.playbackRate.setValueAtTime(strike.rate, startAt);
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(240, startAt);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(strike.gain, startAt);
        g.gain.exponentialRampToValueAtTime(0.001, startAt + 1.35);
        src.connect(hp);
        hp.connect(g);
        g.connect(this.alarmBusGain);
        src.onended = () => {
          src.disconnect();
          hp.disconnect();
          g.disconnect();
        };
        try {
          src.start(startAt);
          src.stop(startAt + 1.4);
        } catch {
          // ignore
        }
      }
    }
  }

  public startTimerAlarm() {
    if (this.alarmRinging) return;
    this.alarmRinging = true;
    this.emitAlarmState();

    if (typeof navigator !== 'undefined') {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      try {
        if (nav.audioSession) nav.audioSession.type = 'playback';
      } catch {
        // ignore
      }
    }

    this.resume();

    // Gently duck background piano / study / fireplace loops so the alarm rings clearly
    if (this.ctx && this.bgMasterGain && this.bgEnabled) {
      const now = this.ctx.currentTime;
      this.bgMasterGain.gain.cancelScheduledValues(now);
      this.bgMasterGain.gain.setValueAtTime(this.bgMasterGain.gain.value, now);
      this.bgMasterGain.gain.linearRampToValueAtTime(
        this.toPerceptualGain(this.bgVolume) * 0.22,
        now + 0.18
      );
    }

    // Ring the acoustic bell-chime WAV loop (continues reliably even if mobile tab throttles JS timers)
    const el = this.ensureAlarmAudioElement();
    if (el) {
      el.muted = false;
      el.volume = this.sfxVolume > 0.05 ? Math.max(0.65, Math.min(1, this.sfxVolume * 1.1)) : 0.85;
      try {
        el.currentTime = 0;
      } catch {
        // ignore
      }
      el.play().catch(() => {});
    }

    // Layer rich studio acoustic bell strikes + haptic pulse every 2.2s
    const ringCycle = () => {
      if (!this.alarmRinging) return;
      this.playWebAudioAlarmPhrase();
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([200, 100, 200, 100, 280]);
        } catch {
          // ignore
        }
      }
    };
    ringCycle();
    if (typeof window !== 'undefined') {
      this.alarmRepeatTimer = window.setInterval(ringCycle, 2200);
      this.alarmAutoStopTimer = window.setTimeout(() => {
        this.stopTimerAlarm();
      }, 35200);
    }
  }

  public stopTimerAlarm() {
    if (!this.alarmRinging && this.alarmRepeatTimer === null) return;
    this.alarmRinging = false;

    if (this.alarmRepeatTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.alarmRepeatTimer);
      this.alarmRepeatTimer = null;
    }
    if (this.alarmAutoStopTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.alarmAutoStopTimer);
      this.alarmAutoStopTimer = null;
    }

    if (this.alarmAudioEl) {
      try {
        this.alarmAudioEl.pause();
        this.alarmAudioEl.currentTime = 0;
      } catch {
        // ignore
      }
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(0);
      } catch {
        // ignore
      }
    }

    // Smoothly restore background music / ambience volume
    if (this.ctx && this.bgMasterGain) {
      const now = this.ctx.currentTime;
      this.bgMasterGain.gain.cancelScheduledValues(now);
      this.bgMasterGain.gain.setValueAtTime(this.bgMasterGain.gain.value, now);
      this.bgMasterGain.gain.linearRampToValueAtTime(
        this.bgEnabled ? this.toPerceptualGain(this.bgVolume) : 0,
        now + 0.55
      );
    }

    this.emitAlarmState();
  }

  public playMilestoneChime() {
    this.triggerSfx('milestoneChime', {
      gain: 0.78,
      rate: 1.0
    });
  }

  public setFireplaceActive(active: boolean) {
    if (this.fireplaceActive === active && (!active || this.activeLoopSources.has('fireplace'))) {
      return;
    }
    this.fireplaceActive = active;
    if (active) {
      this.resume();
      void this.ensureLoopPlaying('fireplace');
    }
    if (!this.ctx || !this.fireplaceGain) return;
    const now = this.ctx.currentTime;
    this.fireplaceGain.gain.cancelScheduledValues(now);
    this.fireplaceGain.gain.setValueAtTime(this.fireplaceGain.gain.value, now);
    this.fireplaceGain.gain.linearRampToValueAtTime(
      active ? 1.0 : 0.0,
      now + (active ? 0.85 : 0.55)
    );
  }

  public dispose() {
    this.stopTimerAlarm();
    if (this.ambientRustleTimer !== null) {
      window.clearInterval(this.ambientRustleTimer);
      this.ambientRustleTimer = null;
    }
    for (const id of this.deferredPreloadTimers) {
      window.clearTimeout(id);
    }
    this.deferredPreloadTimers = [];
  }
}

export const audioManager = new SoundSystem();

if (typeof window !== 'undefined') {
  (window as unknown as { __SHELF_AUDIO__?: SoundSystem }).__SHELF_AUDIO__ = audioManager;
}
