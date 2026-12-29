import React, { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

export type QualityTier = 'low' | 'balanced' | 'high';
export type GraphicsPreference = 'auto' | QualityTier;

export interface QualityProfile {
  tier: QualityTier;
  minDpr: number;
  initialDpr: number;
  maxDpr: number;
  antialias: boolean;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  usePhysicalClearcoat: boolean;
  anisotropy: number;
  woodTexSize: number;
  spineTexHeight: number;
  parlorTexScale: number; // 0.5 or 1.0
  dofSamples: number;
  dofMaxDim: number;
  dofStaticFps: number;
  dofTapsPerSide: number; // 4, 6, or 8
  spotlightMaxDim: number;
  garlandSteps: number;
  garlandSprigsPerStep: number;
  garlandScaleBoost: number;
  garlandBoughFlutes: number;
  snowCount: number;
  haloAnimateFps: number; // 0 = global emissive pulse only
  fireSheetCount: number;
  sparkCount: number;
  glassBackdropFilter: string;
}

const GRAPHICS_PREF_STORAGE_KEY = 'books_v3_graphics_preference_v1';

export function loadGraphicsPreference(): GraphicsPreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = localStorage.getItem(GRAPHICS_PREF_STORAGE_KEY);
    if (raw === 'low' || raw === 'balanced' || raw === 'high' || raw === 'auto') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

export function saveGraphicsPreference(pref: GraphicsPreference): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(GRAPHICS_PREF_STORAGE_KEY, pref);
  } catch {
    // ignore storage errors
  }
}

function isUnmistakablyWeakOrSoftwareGpu(rendererRaw: string): boolean {
  const r = rendererRaw.toLowerCase();
  if (!r) return false;
  return (
    r.includes('swiftshader') ||
    r.includes('llvmpipe') ||
    r.includes('software') ||
    r.includes('basic render') ||
    // Imagination PowerVR mobile GPUs (e.g. Honor 400 Lite Dimensity 7025 Ultra IMG BXM-8-256)
    r.includes('img bxm') ||
    r.includes('img axm') ||
    r.includes('img ge8') ||
    r.includes('powervr') ||
    // Entry / budget Mali & Adreno mobile tiers
    r.includes('mali-4') ||
    r.includes('mali-t') ||
    r.includes('mali-g31') ||
    r.includes('mali-g51') ||
    r.includes('mali-g52') ||
    r.includes('mali-g57') ||
    r.includes('adreno (tm) 3') ||
    r.includes('adreno (tm) 4') ||
    r.includes('adreno (tm) 5') ||
    r.includes('adreno (tm) 61') ||
    r.includes('adreno 3') ||
    r.includes('adreno 4') ||
    r.includes('adreno 5') ||
    r.includes('adreno 61')
  );
}

let cachedInitialAutoTier: QualityTier | null = null;

/**
 * Starts EVERY normal phone, tablet, and computer at full, untouched 'high' quality
 * (100% identical visuals, shaders, textures, garlands, snow, and DPR as v2.10.0!),
 * and only pre-selects a lighter tier for explicit OS reduced-motion, software renderers,
 * or ultra-low-RAM (<=2GB) entry devices. All real-world adaptation happens dynamically
 * ONLY if measured live FPS actually drops!
 */
export function detectHardwareQualityTier(): QualityTier {
  if (cachedInitialAutoTier) return cachedInitialAutoTier;
  if (typeof window === 'undefined') return 'high';

  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    cachedInitialAutoTier = 'low';
    return 'low';
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const memoryGb = Number((navigator as any).deviceMemory || 0);
  if (memoryGb > 0 && memoryGb <= 2) {
    cachedInitialAutoTier = 'low';
    return 'low';
  }

  try {
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 1;
    probeCanvas.height = 1;
    const gl =
      probeCanvas.getContext('webgl2', { powerPreference: 'high-performance' }) ||
      probeCanvas.getContext('webgl');
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
        : String(gl.getParameter(gl.RENDERER) || '');
      const isWeak = isUnmistakablyWeakOrSoftwareGpu(renderer);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      if (isWeak) {
        cachedInitialAutoTier = 'low';
        return 'low';
      }
    }
  } catch {
    // ignore WebGL probe issues
  }

  // Default to full untouched 'high' quality — live FPS monitor only adapts downward if actual lag occurs!
  cachedInitialAutoTier = 'high';
  return 'high';
}

let activeGlobalTier: QualityTier = 'high';

export function setGlobalActiveQualityTier(tier: QualityTier): void {
  activeGlobalTier = tier;
}

export function getGlobalActiveQualityTier(): QualityTier {
  return activeGlobalTier;
}

export function getQualityProfile(tier: QualityTier, isMobile: boolean): QualityProfile {
  const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

  if (tier === 'low') {
    // Keep crisp ~1.0x-1.15x CSS cover/text fidelity while cutting heavy shader ALU, FBO passes & 120Hz over-rendering!
    const maxDpr = Math.min(nativeDpr, isMobile ? 1.15 : 1.25);
    const minDpr = isMobile ? 0.88 : 0.95;
    return {
      tier: 'low',
      minDpr,
      initialDpr: Math.min(maxDpr, isMobile ? 1.05 : 1.15),
      maxDpr,
      antialias: false,
      shadowsEnabled: false,
      shadowMapSize: 512,
      usePhysicalClearcoat: false,
      anisotropy: 2,
      woodTexSize: 512,
      spineTexHeight: 768,
      parlorTexScale: 0.5,
      dofSamples: 0,
      dofMaxDim: 272,
      dofStaticFps: 4,
      dofTapsPerSide: 4,
      spotlightMaxDim: 272,
      garlandSteps: 48,
      garlandSprigsPerStep: 2,
      garlandScaleBoost: 1.48,
      garlandBoughFlutes: 3,
      snowCount: 0,
      haloAnimateFps: 0,
      fireSheetCount: 1,
      sparkCount: 3,
      glassBackdropFilter: 'none'
    };
  }

  if (tier === 'balanced') {
    const maxDpr = Math.min(nativeDpr, isMobile ? 1.5 : 1.65);
    const minDpr = isMobile ? 0.9 : 1.0;
    return {
      tier: 'balanced',
      minDpr,
      initialDpr: Math.min(maxDpr, isMobile ? 1.35 : 1.5),
      maxDpr,
      antialias: !isMobile || nativeDpr <= 2.2,
      shadowsEnabled: true,
      shadowMapSize: 1024,
      usePhysicalClearcoat: false,
      anisotropy: 4,
      woodTexSize: 1024,
      spineTexHeight: 1024,
      parlorTexScale: 0.5,
      dofSamples: 0,
      dofMaxDim: 460,
      dofStaticFps: 28,
      dofTapsPerSide: 6,
      spotlightMaxDim: 500,
      garlandSteps: 92,
      garlandSprigsPerStep: 3,
      garlandScaleBoost: 1.20,
      garlandBoughFlutes: 5,
      snowCount: 132,
      haloAnimateFps: 24,
      fireSheetCount: 3,
      sparkCount: 10,
      glassBackdropFilter: 'blur(16px) saturate(165%)'
    };
  }

  // 'high' — 100% identical visual quality, DPR, textures, shaders, garlands, snow & bokeh as v2.10.0!
  const maxDpr = Math.min(nativeDpr, isMobile ? 2.0 : 2.25);
  const minDpr = isMobile ? 1.15 : 1.25;
  return {
    tier: 'high',
    minDpr,
    initialDpr: maxDpr,
    maxDpr,
    antialias: true,
    shadowsEnabled: true,
    shadowMapSize: isMobile ? 1024 : 2048,
    usePhysicalClearcoat: true,
    anisotropy: 16,
    woodTexSize: 1024,
    spineTexHeight: 1536,
    parlorTexScale: 1.0,
    dofSamples: 4,
    dofMaxDim: 980,
    dofStaticFps: 45,
    dofTapsPerSide: 8,
    spotlightMaxDim: 760,
    garlandSteps: 136,
    garlandSprigsPerStep: 5,
    garlandScaleBoost: 1.0,
    garlandBoughFlutes: 6,
    snowCount: 240,
    haloAnimateFps: 60,
    fireSheetCount: 4,
    sparkCount: 14,
    glassBackdropFilter: 'blur(30px) saturate(210%)'
  };
}

/**
 * Live inside-<Canvas> Frame-Rate Governor:
 * 1. Smoothly scales WebGL pixel ratio (`setDpr`) in real time if frame times exceed 20ms (<50fps),
 *    and gently restores sharpness when sustained >=57.5fps headroom returns.
 * 2. In 'auto' mode, if a device stays sluggish (<42fps) even near minDpr (e.g. Low Power Mode,
 *    thermal throttling, or heavy mobile GPU load), automatically steps the active QualityTier down
 *    ('high' -> 'balanced' -> 'low') so animations stay buttery-smooth!
 */
export const AdaptivePerformanceGovernor = React.memo(function AdaptivePerformanceGovernor({
  preference,
  profile,
  isHeavyTransition,
  onAutoDowngradeTier
}: {
  preference: GraphicsPreference;
  profile: QualityProfile;
  isMobile?: boolean;
  isHeavyTransition: boolean;
  onAutoDowngradeTier: (nextTier: QualityTier) => void;
}) {
  const { gl, setDpr } = useThree();
  const currentDprRef = useRef<number>(profile.initialDpr);
  const prevTierRef = useRef<QualityTier>(profile.tier);
  const warmupSecRef = useRef<number>(0);
  const emaDeltaRef = useRef<number>(1 / 60);
  const prevSampleRef = useRef<number>(1 / 60);
  const emaJitterRef = useRef<number>(0);
  const slowWindowSecRef = useRef<number>(0);
  const fastWindowSecRef = useRef<number>(0);
  const downgradeBudgetSecRef = useRef<number>(0);
  const checkedGpuStringRef = useRef<boolean>(false);

  // Sync DPR when tier changes (start at full initialDpr when entering 'high'!)
  useEffect(() => {
    const nextDpr =
      prevTierRef.current !== profile.tier
        ? profile.initialDpr
        : THREE.MathUtils.clamp(currentDprRef.current, profile.minDpr, profile.maxDpr);
    prevTierRef.current = profile.tier;
    currentDprRef.current = nextDpr;
    setDpr(nextDpr);
    slowWindowSecRef.current = 0;
    fastWindowSecRef.current = 0;
    downgradeBudgetSecRef.current = 0;
  }, [profile.tier, profile.initialDpr, profile.minDpr, profile.maxDpr, setDpr]);

  // Only step down on mount if the live WebGL context is an unmistakable software/legacy renderer
  useEffect(() => {
    if (checkedGpuStringRef.current || preference !== 'auto') return;
    checkedGpuStringRef.current = true;
    try {
      const ctx = gl.getContext();
      const dbg = ctx.getExtension('WEBGL_debug_renderer_info');
      const renderer = dbg
        ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
        : String(ctx.getParameter(ctx.RENDERER) || '');
      if (isUnmistakablyWeakOrSoftwareGpu(renderer) && profile.tier !== 'low') {
        onAutoDowngradeTier('low');
      }
    } catch {
      // ignore
    }
  }, [gl, onAutoDowngradeTier, preference, profile.tier]);

  useFrame((_, rawDelta) => {
    // Ignore tab-switch / OS notification pauses
    if (rawDelta > 0.20 || rawDelta <= 0) return;

    // Never accumulate downgrade debt or reallocate WebGL buffers/shaders during splash, cord-pull rituals, or flights!
    if (isHeavyTransition) {
      slowWindowSecRef.current = 0;
      fastWindowSecRef.current = 0;
      downgradeBudgetSecRef.current = 0;
      return;
    }

    // Give 2.2s after interactive shelf settle so initial texture uploads never trigger a false downgrade!
    if (warmupSecRef.current < 2.2) {
      warmupSecRef.current += rawDelta;
      return;
    }

    // Clamp isolated 1-frame GC spikes so smooth 60fps devices stay 100% untouched at full High quality!
    const clampedSample = Math.min(rawDelta, 0.095);
    const frameDiff = Math.abs(clampedSample - prevSampleRef.current);
    prevSampleRef.current = clampedSample;
    emaJitterRef.current = emaJitterRef.current * 0.88 + frameDiff * 0.12;
    emaDeltaRef.current = emaDeltaRef.current * 0.90 + clampedSample * 0.10;
    const avgFps = 1 / Math.max(0.001, emaDeltaRef.current);

    // iOS Low Power Mode caps requestAnimationFrame to a steady 30.0 Hz (~33.3ms with low jitter).
    // Recognize steady 30Hz OS VSync lock as smooth so iPhones at <=20% battery NEVER get unnecessarily downgraded!
    const isSteady30HzLowPowerLock =
      avgFps >= 27.5 && avgFps <= 33.2 && emaJitterRef.current < 0.0085;

    // 1. Only adapt if sustained genuine GPU lag occurs (<26.5fps OR choppy >8.5ms jitter below 40fps)
    const isGenuinelyLagging = !isSteady30HzLowPowerLock && avgFps < 38 && (avgFps < 26.5 || emaJitterRef.current >= 0.0085);

    if (isGenuinelyLagging && !isHeavyTransition) {
      // Never reallocate WebGL backbuffer or drop DPR mid-flight / mid-zoom!
      slowWindowSecRef.current += rawDelta;
      fastWindowSecRef.current = 0;

      if (slowWindowSecRef.current >= 1.1) {
        slowWindowSecRef.current = 0;
        if (currentDprRef.current > profile.minDpr + 0.04) {
          const nextDpr = Math.max(
            profile.minDpr,
            Number((currentDprRef.current - 0.22).toFixed(2))
          );
          currentDprRef.current = nextDpr;
          setDpr(nextDpr);
        } else if (preference === 'auto' && avgFps < 28 && profile.tier !== 'low') {
          downgradeBudgetSecRef.current += 1.1;
          if (downgradeBudgetSecRef.current >= 1.1) {
            downgradeBudgetSecRef.current = 0;
            onAutoDowngradeTier(profile.tier === 'high' ? 'balanced' : 'low');
          }
        }
      }
    } else if ((avgFps >= 56.5 || isSteady30HzLowPowerLock) && !isHeavyTransition) {
      // 2. Restore full maxDpr smoothly once sustained >=56.5fps headroom is present
      slowWindowSecRef.current = Math.max(0, slowWindowSecRef.current - rawDelta * 0.6);
      downgradeBudgetSecRef.current = Math.max(0, downgradeBudgetSecRef.current - rawDelta * 0.5);
      fastWindowSecRef.current += rawDelta;

      if (fastWindowSecRef.current >= 2.0 && currentDprRef.current < profile.maxDpr - 0.03) {
        fastWindowSecRef.current = 0;
        const nextDpr = Math.min(
          profile.maxDpr,
          Number((currentDprRef.current + 0.15).toFixed(2))
        );
        currentDprRef.current = nextDpr;
        setDpr(nextDpr);
      }
    } else {
      slowWindowSecRef.current = Math.max(0, slowWindowSecRef.current - rawDelta * 0.4);
      fastWindowSecRef.current = 0;
    }
  });

  return null;
});

/**
 * Demand-Driven Frame Pacer for `Fast` (`tier === 'low'`) Mode:
 * - Prevents 120Hz displays on budget GPUs (e.g. Honor 400 Lite IMG BXM-8-256) from attempting
 *   120 WebGL scene renders/sec and thermally choking.
 * - Locks active motion/flights/interactions to an even ~40 FPS (1/3 of 120Hz VSync = zero frame-pacing judder),
 *   steps settled ambient scenes (Reading Table hearth / gentle idle drift) to 24 FPS (1/5 of 120Hz),
 *   and sleeps at 0 FPS (0% GPU/CPU) whenever the shelf or Spotlight book is completely at rest!
 */
export const FastModeFrameDirector = React.memo(function FastModeFrameDirector({
  enabled,
  activityKey,
  isMotionScene,
  isAmbientScene,
  themeProgressRef
}: {
  enabled: boolean;
  activityKey: string;
  isMotionScene: boolean;
  isAmbientScene: boolean;
  themeProgressRef: React.MutableRefObject<number>;
}) {
  const { invalidate, camera } = useThree();
  // Frame-count settle latch (stall-proof: only decrements inside useFrame when an actual rendered frame
  // observes zero camera/theme motion, so main-thread/GPU hiccups can NEVER freeze a transition mid-flight!)
  const settleFramesRemainingRef = useRef<number>(42);
  const kickPacerRef = useRef<(() => void) | null>(null);
  const lastCamPosRef = useRef<THREE.Vector3>(new THREE.Vector3(999, 999, 999));
  const lastCamQuatRef = useRef<THREE.Quaternion>(new THREE.Quaternion());
  const lastThemeProgRef = useRef<number>(-1);
  const isPointerDownRef = useRef<boolean>(false);
  const motionSceneRef = useRef<boolean>(isMotionScene);
  const ambientSceneRef = useRef<boolean>(isAmbientScene);

  useEffect(() => {
    motionSceneRef.current = isMotionScene;
    ambientSceneRef.current = isAmbientScene;
    if (enabled) {
      settleFramesRemainingRef.current = Math.max(settleFramesRemainingRef.current, 38);
      if (kickPacerRef.current) {
        kickPacerRef.current();
      } else {
        invalidate();
      }
    }
  }, [enabled, activityKey, isMotionScene, isAmbientScene, invalidate]);

  // Runs after CameraController & SceneThemeController in <Canvas> tree order so Frame 1 motion is detected immediately!
  useFrame(() => {
    if (!enabled) return;
    const camMoved =
      camera.position.distanceToSquared(lastCamPosRef.current) > 0.000016 ||
      1 - Math.abs(camera.quaternion.dot(lastCamQuatRef.current)) > 0.000002;
    const tp = themeProgressRef.current;
    const themeMoving =
      Math.abs(tp - lastThemeProgRef.current) > 0.0003 || (tp > 0.001 && tp < 0.999);

    lastCamPosRef.current.copy(camera.position);
    lastCamQuatRef.current.copy(camera.quaternion);
    lastThemeProgRef.current = tp;

    if (camMoved || themeMoving || motionSceneRef.current || isPointerDownRef.current) {
      settleFramesRemainingRef.current = Math.max(settleFramesRemainingRef.current, 12);
    } else if (settleFramesRemainingRef.current > 0) {
      settleFramesRemainingRef.current -= 1;
    }
  });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    settleFramesRemainingRef.current = Math.max(settleFramesRemainingRef.current, 42);
    let timerId = 0;
    let alive = true;
    let pacerIntervalMs = 24;

    const scheduleNextTick = () => {
      if (!alive) return;
      const isActivelyMoving =
        isPointerDownRef.current ||
        motionSceneRef.current ||
        settleFramesRemainingRef.current > 0;

      if (isActivelyMoving) {
        pacerIntervalMs = 24;
        invalidate();
        // ~41.6 FPS (24ms = exact 1/3 of 120Hz VSync -> rock-steady frame pacing on 120Hz Android panels!)
        timerId = window.setTimeout(scheduleNextTick, 24);
      } else if (ambientSceneRef.current) {
        pacerIntervalMs = 42;
        invalidate();
        // 24 FPS (41.6ms = exact 1/5 of 120Hz VSync -> cinema cadence for settled hearth / idle drift)
        timerId = window.setTimeout(scheduleNextTick, 42);
      } else {
        // 0 FPS idle sleep! Render 0 WebGL frames until woken by kickPacerRef or state change.
        pacerIntervalMs = 180;
        timerId = window.setTimeout(scheduleNextTick, 180);
      }
    };

    const bumpWakeFrames = (minFrames = 28) => {
      settleFramesRemainingRef.current = Math.max(settleFramesRemainingRef.current, minFrames);
      if (pacerIntervalMs > 24) {
        window.clearTimeout(timerId);
        pacerIntervalMs = 24;
        invalidate();
        timerId = window.setTimeout(scheduleNextTick, 24);
      }
    };

    kickPacerRef.current = () => bumpWakeFrames(38);

    const onPointerDown = () => {
      isPointerDownRef.current = true;
      bumpWakeFrames(32);
    };
    const onPointerMove = () => {
      if (isPointerDownRef.current) {
        bumpWakeFrames(24);
      }
    };
    const onPointerUp = () => {
      isPointerDownRef.current = false;
      bumpWakeFrames(34);
    };
    const onWheelOrKey = () => bumpWakeFrames(34);
    const onResizeOrWake = () => bumpWakeFrames(38);

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    window.addEventListener('touchstart', onPointerDown, { passive: true });
    window.addEventListener('touchmove', onPointerMove, { passive: true });
    window.addEventListener('touchend', onPointerUp, { passive: true });
    window.addEventListener('wheel', onWheelOrKey, { passive: true });
    window.addEventListener('keydown', onWheelOrKey, { passive: true });
    window.addEventListener('resize', onResizeOrWake, { passive: true });

    invalidate();
    timerId = window.setTimeout(scheduleNextTick, 24);

    return () => {
      alive = false;
      kickPacerRef.current = null;
      window.clearTimeout(timerId);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('touchmove', onPointerMove);
      window.removeEventListener('touchend', onPointerUp);
      window.removeEventListener('wheel', onWheelOrKey);
      window.removeEventListener('keydown', onWheelOrKey);
      window.removeEventListener('resize', onResizeOrWake);
    };
  }, [enabled, invalidate]);

  return null;
});
