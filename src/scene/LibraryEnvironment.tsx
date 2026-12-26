import React, { useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { SavedBook } from '../db';
import {
  SHELF_HEIGHT_GAP,
  SHELF_DEPTH,
  SHELF_THICKNESS,
  SHELF_WIDTH,
  BOOK_GAP,
  computeAdaptiveShelfFraming,
  getBookDimensions
} from '../books/bookUtils';
import {
  getLibraryPMREMEnvironment,
  getSharedBokehTexture,
  getSharedFloorAssets,
  getSharedLightPoolTexture,
  getSharedWoodAssets
} from './pbrAssets';
import { audioManager } from '../audio/SoundSystem';
import { BronzeChristmasTreeBookend } from './FestiveHolidaySkin';
import type { QualityProfile } from './devicePerformance';
import {
  OPTICAL_BOKEH_SAMPLE_GLSL,
  createOpticalBokehPyramid
} from './opticalBokeh';
import {
  LAMP_BASE_CORD_LEN,
  LAMP_FULL_PULL_PX,
  LAMP_MAX_PULL_WORLD,
  LAMP_RELEASE_LATCH_MIN_PX,
  type DirectLampChainInput
} from '../components/welcomeRitualUtils';
import type { LiveEnvironmentPalette } from './environmentLabStore';

export type LampMood = 'warm' | 'bright' | 'candle';
export type LampPullPhase = 'idle' | 'pulling' | 'armed';
export type OnboardingCameraStage =
  | 'homescreen'
  | 'lamp-unlit'
  | 'welcome-unlit'
  | 'lamp-igniting'
  | 'lamp-lit'
  | 'welcome-lit'
  | 'isometric-far-intro'
  | 'isometric-glide-in'
  | 'shelf-name'
  | 'first-book'
  | 'second-book'
  | 'browse-tour'
  | 'ready'
  | null;

// Warm obsidian / espresso dark palette (zero blue hues!) & crisp studio white light palette (#FFFFFF!)
const DARK_BG = new THREE.Color('#0e0b09');
const LIGHT_BG = new THREE.Color('#ffffff');
const SCRATCH_COLOR = new THREE.Color();

const DARK_CURTAIN = new THREE.Color('#0e0b09');
const LIGHT_CURTAIN = new THREE.Color('#f7f5f0');

const DARK_BRASS = new THREE.Color('#a68b6b');
const LIGHT_BRASS = new THREE.Color('#9e8260');

const DARK_AMB = new THREE.Color('#b09c86');
const LIGHT_AMB = new THREE.Color('#fff4e4');

const DARK_DIR = new THREE.Color('#fff8ed');
const LIGHT_DIR = new THREE.Color('#ffe8c2');

const CANDLE_DIR = new THREE.Color('#ffcf8c');

const INSP_DARK = new THREE.Color('#fffaf0');
const INSP_LIGHT = new THREE.Color('#fff6ec');

// Lighter, richer medium-roasted walnut in dark mode; warm natural honey-oak (not white!) in light mode
const DARK_WOOD_TINT = new THREE.Color('#6e5039');
const LIGHT_WOOD_TINT = new THREE.Color('#c2a07d');

const DARK_BACK_TINT = new THREE.Color('#4a3525');
const LIGHT_BACK_TINT = new THREE.Color('#ad8b68');

const DARK_TRIM_ACCENT = new THREE.Color('#8c6b4d');
const LIGHT_TRIM_ACCENT = new THREE.Color('#9a7958');

const DARK_FLOOR_TINT = new THREE.Color('#423022');
const LIGHT_FLOOR_TINT = new THREE.Color('#ccb396');

const LAMP_OFF_COLOR = new THREE.Color('#3a3028');
const FILAMENT_EMBER_COLOR = new THREE.Color('#ff761e');
const FILAMENT_AMBER_COLOR = new THREE.Color('#ffc164');
const PUCK_OFF_COLOR = new THREE.Color('#261f19');
const PUCK_ON_COLOR = new THREE.Color('#fff7df');

function smoothStepWindow(t: number, start: number, duration: number): number {
  const u = THREE.MathUtils.clamp((t - start) / Math.max(0.001, duration), 0, 1);
  return u * u * (3 - 2 * u);
}

function setIncandescentFilamentColor(
  out: THREE.Color,
  offColor: THREE.Color,
  litColor: THREE.Color,
  progress: number
): THREE.Color {
  const p = THREE.MathUtils.clamp(progress, 0, 1);
  if (p <= 0.001) {
    return out.copy(offColor);
  }
  if (p < 0.38) {
    return out.lerpColors(offColor, FILAMENT_EMBER_COLOR, p / 0.38);
  }
  if (p < 0.74) {
    return out.lerpColors(FILAMENT_EMBER_COLOR, FILAMENT_AMBER_COLOR, (p - 0.38) / 0.36);
  }
  return out.lerpColors(FILAMENT_AMBER_COLOR, litColor, (p - 0.74) / 0.26);
}

const VEC_ZERO = new THREE.Vector3(0, 0, 0);
const SCRATCH_VEC_A = new THREE.Vector3();
const SCRATCH_VEC_B = new THREE.Vector3();
const SCRATCH_VEC_C = new THREE.Vector3();
const SCRATCH_VEC_D = new THREE.Vector3();

export const SceneThemeController = React.memo(function SceneThemeController({
  theme,
  themeProgressRef,
  envPaletteRef,
  shadowActivityKey,
  shadowsEnabled = true,
  cinemaDawnTransition = false
}: {
  theme: 'dark' | 'light';
  themeProgressRef: React.MutableRefObject<number>;
  envPaletteRef?: React.MutableRefObject<LiveEnvironmentPalette>;
  shadowActivityKey?: string;
  shadowsEnabled?: boolean;
  cinemaDawnTransition?: boolean;
}) {
  const { gl } = useThree();
  const envTex = useMemo(() => getLibraryPMREMEnvironment(gl), [gl]);
  const shadowWarmFramesRef = useRef(8);
  const prevActivityKeyRef = useRef<string | undefined>(undefined);
  const prevShadowsEnabledRef = useRef<boolean | undefined>(undefined);
  // Keep a single persistent THREE.Fog attached permanently via ref so USE_FOG never toggles at runtime (0 shader recompiles!)
  const persistentFogRef = useRef<THREE.Fog | null>(null);

  useFrame((state, delta) => {
    if (state.scene.environment !== envTex) {
      state.scene.environment = envTex;
    }
    if (!persistentFogRef.current) {
      persistentFogRef.current = new THREE.Fog('#0e0b09', 9000, 12000);
    }
    const activeFog = persistentFogRef.current;
    if (state.scene.fog !== activeFog) {
      state.scene.fog = activeFog;
    }
    if (prevShadowsEnabledRef.current !== shadowsEnabled) {
      prevShadowsEnabledRef.current = shadowsEnabled;
      state.gl.shadowMap.enabled = shadowsEnabled;
      if (shadowsEnabled) {
        shadowWarmFramesRef.current = Math.max(shadowWarmFramesRef.current, 3);
      }
    }
    if (state.gl.shadowMap.autoUpdate) {
      state.gl.shadowMap.autoUpdate = false;
      state.gl.shadowMap.type = THREE.PCFShadowMap;
      if (shadowsEnabled) state.gl.shadowMap.needsUpdate = true;
    }
    if (prevActivityKeyRef.current !== shadowActivityKey) {
      prevActivityKeyRef.current = shadowActivityKey;
      // 2-frame static shadow refresh on real shelf layout edits (zero 24-frame stalls on hover/scroll!)
      shadowWarmFramesRef.current = shadowsEnabled ? 2 : 0;
    }

    const target = theme === 'light' ? 1.0 : 0.0;
    const dt = Math.min(delta, 0.05);
    const dampSpeed = cinemaDawnTransition ? 1.32 : 4.5;
    themeProgressRef.current = THREE.MathUtils.damp(themeProgressRef.current, target, dampSpeed, dt);

    if (shadowsEnabled && shadowWarmFramesRef.current > 0) {
      shadowWarmFramesRef.current -= 1;
      state.gl.shadowMap.needsUpdate = true;
    }

    const tp = themeProgressRef.current;
    const pal = envPaletteRef?.current;
    SCRATCH_COLOR.lerpColors(pal ? pal.darkFog : DARK_BG, pal ? pal.lightFog : LIGHT_BG, tp);
    state.gl.setClearColor(SCRATCH_COLOR);

    activeFog.color.copy(SCRATCH_COLOR);
    const activeHaze = THREE.MathUtils.lerp(
      pal ? pal.darkFogHaze : 0,
      pal ? pal.lightFogHaze : 0,
      tp
    );
    if (activeHaze > 0.005) {
      const camDist = Math.max(8, state.camera.position.length());
      activeFog.near = camDist * THREE.MathUtils.lerp(1.25, 0.36, activeHaze);
      activeFog.far = camDist * THREE.MathUtils.lerp(3.55, 1.38, activeHaze);
    } else {
      activeFog.near = 9000;
      activeFog.far = 12000;
    }

    state.scene.environmentIntensity = THREE.MathUtils.lerp(0.76, 0.78, tp);
  });

  return null;
});

const DEFINITIVE_SCROLLER_SCALE = 1.08;

function computeIsometricFarCameraPose(
  totalShelves: number,
  viewportAspect: number,
  isMobile: boolean
): {
  camX: number;
  camY: number;
  camZ: number;
  lookX: number;
  lookY: number;
  lookZ: number;
  fov: number;
} {
  const topY = ((totalShelves - 1) / 2) * SHELF_HEIGHT_GAP + 1.65;
  const bottomY = -((totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.45;
  const midY = (topY + bottomY) * 0.5;
  const fullHeight = topY + 0.72 - (bottomY - 0.26);
  const halfW = (SHELF_WIDTH + 0.68) * 0.5;
  const halfD = (SHELF_DEPTH + 0.45) * 0.5;

  // Classic architectural isometric-perspective viewing angles from the RIGHT (+35° azimuth + 25.5° elevation)
  const yawRad = THREE.MathUtils.degToRad(35);
  const pitchRad = THREE.MathUtils.degToRad(25.5);
  const cosYaw = Math.cos(Math.abs(yawRad));
  const sinYaw = Math.sin(Math.abs(yawRad));
  const cosPitch = Math.cos(pitchRad);
  const sinPitch = Math.sin(pitchRad);

  // Telephoto FOV + further-back studio framing so the full shelf & compact floor halo float crisply in isometric view!
  const fov = isMobile ? 31.5 : 25.5;
  const tanHalfV = Math.tan(THREE.MathUtils.degToRad(fov * 0.5));
  const safeAspect = Math.max(0.36, viewportAspect);
  const tanHalfH = tanHalfV * safeAspect;

  const projHalfW = halfW * cosYaw + halfD * sinYaw + (isMobile ? 4.05 : 5.25);
  const projHalfH =
    fullHeight * 0.5 * cosPitch +
    halfW * sinYaw * sinPitch +
    halfD * cosYaw * sinPitch +
    (isMobile ? 4.05 : 4.25);

  const distForW = projHalfW / Math.max(0.08, tanHalfH);
  const distForH = projHalfH / Math.max(0.08, tanHalfV);
  const dist = Math.max(distForW, distForH) * (isMobile ? 1.14 : 1.2);

  const lookX = 0;
  const lookY = midY - (isMobile ? 0.1 : 0.15);
  const lookZ = 0;

  const horizDist = dist * cosPitch;
  const camX = lookX + horizDist * Math.sin(yawRad);
  const camY = lookY + dist * sinPitch;
  const camZ = lookZ + horizDist * Math.cos(yawRad);

  return { camX, camY, camZ, lookX, lookY, lookZ, fov };
}

export const CameraController = React.memo(function CameraController({
  isSelected,
  isDeleting = false,
  isPickingPosition,
  isBrowseMode,
  isIdle,
  onboardingStage = null,
  books,
  bookShelfPositions,
  totalShelves,
  browsedTargetPos,
  isUserInteracting,
  isMobile,
  isFestive = false,
  controlsRef
}: {
  isSelected: boolean;
  isDeleting?: boolean;
  isPickingPosition: boolean;
  isBrowseMode: boolean;
  isIdle: boolean;
  onboardingStage?: OnboardingCameraStage;
  books: SavedBook[];
  bookShelfPositions: Map<number, { x: number; row: number }>;
  totalShelves: number;
  browsedTargetPos: { x: number; y: number; height?: number } | null;
  isUserInteracting: React.MutableRefObject<boolean>;
  isMobile: boolean;
  isFestive?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  controlsRef: React.RefObject<any>;
}) {
  // Must be a Camera instance (isCamera === true) so .lookAt() aims -Z at target instead of +Z (180° backwards)!
  const dummy = useMemo(() => new THREE.PerspectiveCamera(), []);
  const dummyRef = useRef(dummy);
  const wasSelected = useRef(false);
  const wasDeleting = useRef(false);
  const wasBrowseMode = useRef(false);
  const wasIdle = useRef(false);
  const returningToNeutral = useRef(false);

  const idleElapsed = useRef(0);
  const initialIdleCamPos = useRef(new THREE.Vector3());
  const initialIdleLookAt = useRef(new THREE.Vector3());

  // Exact bounding cluster of ONLY the placed books so idle camera adapts tightly to actual book count & span
  const idleBounds = useMemo(() => {
    if (books.length === 0) {
      return {
        count: 0,
        centerX: 0,
        centerY: 0,
        panAmplitudeX: 0.22,
        panAmplitudeY: 0.06,
        camZ: 11.8
      };
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let matched = 0;

    for (const b of books) {
      if (b.id !== undefined) {
        const p = bookShelfPositions.get(b.id);
        if (p) {
          const dim = getBookDimensions(b);
          const sTopY = (p.row - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 + SHELF_THICKNESS / 2;
          const bCenterY = sTopY + dim.height / 2;
          minX = Math.min(minX, p.x - dim.thickness / 2);
          maxX = Math.max(maxX, p.x + dim.thickness / 2);
          minY = Math.min(minY, bCenterY - dim.height * 0.35);
          maxY = Math.max(maxY, bCenterY + dim.height * 0.35);
          matched++;
        }
      }
    }

    if (matched === 0) {
      return {
        count: 0,
        centerX: 0,
        centerY: 0,
        panAmplitudeX: 0.22,
        panAmplitudeY: 0.06,
        camZ: 11.8
      };
    }

    const spanX = Math.max(0, maxX - minX);
    const spanY = Math.max(0, maxY - minY);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    if (matched === 1) {
      return {
        count: 1,
        centerX,
        centerY,
        panAmplitudeX: 0.24,
        panAmplitudeY: 0.04,
        camZ: isMobile ? 4.8 : 4.3
      };
    }

    const panAmplitudeX = Math.min(Math.max(0.28, spanX * 0.44), 4.6);
    const panAmplitudeY = spanY > 1.8 ? Math.min(spanY * 0.32, 1.65) : 0.05;
    const camZ = THREE.MathUtils.clamp(
      (isMobile ? 4.5 : 3.9) + spanY * 0.44 + Math.min(spanX * 0.09, 1.2),
      4.0,
      8.6
    );

    return {
      count: matched,
      centerX,
      centerY,
      panAmplitudeX,
      panAmplitudeY,
      camZ
    };
  }, [books, bookShelfPositions, totalShelves, isMobile]);

  const { size } = useThree();
  const viewportAspect = size.width / Math.max(1, size.height);

  const adaptiveNeutral = useMemo(
    () =>
      computeAdaptiveShelfFraming(
        books,
        bookShelfPositions,
        totalShelves,
        viewportAspect,
        isFestive ? 0.64 : 0.36
      ),
    [books, bookShelfPositions, totalShelves, viewportAspect, isFestive]
  );

  const wasPickingPosition = useRef(false);
  const wasOnboardingRef = useRef(false);
  const onboardingElapsedRef = useRef(0);
  const onboardingCamVelRef = useRef(new THREE.Vector3());
  const onboardingLookVelRef = useRef(new THREE.Vector3());
  const onboardingLookTargetRef = useRef(new THREE.Vector3());
  const lastNeutralSignature = useRef<string>('');

  useEffect(() => {
    const sig = `${books.length}:${totalShelves}:${Math.round(adaptiveNeutral.camZ * 10)}`;
    if (lastNeutralSignature.current !== sig) {
      lastNeutralSignature.current = sig;
      if (!isSelected && !isPickingPosition && !isBrowseMode && !isIdle && !isDeleting) {
        returningToNeutral.current = true;
      }
    }
  }, [
    books.length,
    totalShelves,
    adaptiveNeutral.camZ,
    isSelected,
    isPickingPosition,
    isBrowseMode,
    isIdle,
    isDeleting
  ]);

  useEffect(() => {
    if (wasPickingPosition.current && !isPickingPosition) {
      returningToNeutral.current = true;
    }
    wasPickingPosition.current = isPickingPosition;
  }, [isPickingPosition]);

  useEffect(() => {
    if (wasBrowseMode.current && !isBrowseMode) {
      returningToNeutral.current = true;
    }
    wasBrowseMode.current = isBrowseMode;
  }, [isBrowseMode]);

  useEffect(() => {
    if (wasIdle.current && !isIdle) {
      returningToNeutral.current = true;
      idleElapsed.current = 0;
    }
    wasIdle.current = isIdle;
  }, [isIdle]);

  useFrame(({ camera }, delta) => {
    const dt = Math.min(delta, 0.05);
    const perspCam = camera as THREE.PerspectiveCamera;
    const isIsoFarStage = onboardingStage === 'isometric-far-intro';
    const isoPose =
      isIsoFarStage || onboardingStage === 'isometric-glide-in'
        ? computeIsometricFarCameraPose(totalShelves, viewportAspect, isMobile)
        : null;
    const desiredFov = isIsoFarStage && isoPose ? isoPose.fov : 45;
    let projNeedsUpdate = false;
    if (isIsoFarStage && !wasOnboardingRef.current) {
      perspCam.fov = desiredFov;
      projNeedsUpdate = true;
    } else if (Math.abs(perspCam.fov - desiredFov) > 0.015) {
      const fovSpeed =
        onboardingStage === 'isometric-glide-in'
          ? 1.85
          : isIsoFarStage
          ? 3.6
          : 2.6;
      perspCam.fov = THREE.MathUtils.damp(perspCam.fov, desiredFov, fovSpeed, dt);
      if (Math.abs(perspCam.fov - desiredFov) <= 0.015) {
        perspCam.fov = desiredFov;
      }
      projNeedsUpdate = true;
    }

    // Dynamically tighten near/far clipping planes proportional to camera distance (~250x higher mobile depth-buffer precision -> 0 skin Z-fighting!)
    const approxDist =
      isIsoFarStage && !wasOnboardingRef.current && isoPose
        ? Math.hypot(isoPose.camX, isoPose.camY, isoPose.camZ)
        : camera.position.length();
    const desiredNear = THREE.MathUtils.clamp(approxDist * 0.22, 0.55, 23.5);
    const desiredFar = Math.max(160, approxDist + 120);
    if (
      Math.abs(perspCam.near - desiredNear) > 0.08 ||
      Math.abs(perspCam.far - desiredFar) > 4.0
    ) {
      perspCam.near = desiredNear;
      perspCam.far = desiredFar;
      projNeedsUpdate = true;
    }
    if (projNeedsUpdate) {
      perspCam.updateProjectionMatrix();
    }

    const targetNeutralX = adaptiveNeutral.camX;
    const targetNeutralY = adaptiveNeutral.camY;
    const targetNeutralZ = adaptiveNeutral.camZ;

    if (isDeleting) {
      wasDeleting.current = true;
      wasSelected.current = false;
      returningToNeutral.current = false;
      return;
    }

    if (wasDeleting.current) {
      wasDeleting.current = false;
      returningToNeutral.current = true;
    }

    if (!onboardingStage && wasOnboardingRef.current) {
      wasOnboardingRef.current = false;
      onboardingCamVelRef.current.set(0, 0, 0);
      onboardingLookVelRef.current.set(0, 0, 0);
      returningToNeutral.current = true;
    }

    if (isPickingPosition) {
      const pickAlpha = 1 - Math.exp(-(onboardingStage ? 2.5 : 4.5) * dt);
      camera.position.x = THREE.MathUtils.lerp(camera.position.x, 0, pickAlpha);
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, 0.1, pickAlpha);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, 13.6, pickAlpha);
      if (controlsRef.current) {
        controlsRef.current.target.lerp(VEC_ZERO, pickAlpha);
        controlsRef.current.update();
        onboardingLookTargetRef.current.copy(controlsRef.current.target);
      }
      onboardingCamVelRef.current.set(0, 0, 0);
      onboardingLookVelRef.current.set(0, 0, 0);
    } else if (isSelected) {
      // Stable optical axis at (0, 0.45, 9.0) -> BookMesh projects exact safe-area viewport center & auto-scale!
      wasSelected.current = true;
      const camX = 0;
      const camY = 0.45;
      const camZ = 9.0;
      const selAlpha = 1 - Math.exp(-6.0 * dt);

      camera.position.x = THREE.MathUtils.lerp(camera.position.x, camX, selAlpha);
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, camY, selAlpha);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, camZ, selAlpha);

      SCRATCH_VEC_A.set(0, camY, 0);
      dummyRef.current.position.copy(camera.position);
      dummyRef.current.lookAt(SCRATCH_VEC_A);
      camera.quaternion.slerp(dummyRef.current.quaternion, selAlpha);

      if (controlsRef.current) {
        controlsRef.current.target.lerp(SCRATCH_VEC_A, selAlpha);
      }
    } else if (wasSelected.current) {
      const retAlpha = 1 - Math.exp(-4.6 * dt);
      camera.position.x = THREE.MathUtils.lerp(camera.position.x, targetNeutralX, retAlpha);
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, targetNeutralY, retAlpha);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, targetNeutralZ, retAlpha);

      SCRATCH_VEC_A.set(adaptiveNeutral.lookX, adaptiveNeutral.lookY, 0);
      if (controlsRef.current) {
        controlsRef.current.target.lerp(SCRATCH_VEC_A, retAlpha);
        controlsRef.current.update();
      }

      if (
        Math.abs(camera.position.z - targetNeutralZ) < 0.08 &&
        Math.abs(camera.position.x - targetNeutralX) < 0.08
      ) {
        wasSelected.current = false;
      }
    } else if (isBrowseMode && browsedTargetPos) {
      // Pull camera comfortably back in Perspective Browse so full book covers & neighboring spines
      // remain completely unobstructed between the top UI / onboarding card and the bottom scroller!
      const isTourBrowse = onboardingStage === 'browse-tour';
      const bookH = browsedTargetPos.height ?? 2.15;
      const tallScale = 1 + Math.max(0, (bookH - 2.12) * 0.25);
      const tourPullback = isTourBrowse ? (isMobile ? 1.28 : 1.18) : 1.0;
      const scrollerScale = DEFINITIVE_SCROLLER_SCALE * tallScale * tourPullback;
      const lookY = isTourBrowse
        ? browsedTargetPos.y + (isMobile ? 0.38 : 0.22)
        : browsedTargetPos.y - (isMobile ? 0.04 : 0.02);
      SCRATCH_VEC_A.set(browsedTargetPos.x, lookY, 1.45);
      const camDistX = (isMobile ? 5.4 : 4.9) * scrollerScale;
      const camDistY =
        (isMobile ? 0.30 : 0.34) * THREE.MathUtils.lerp(1, scrollerScale, 0.6);
      const camDistZ = (isMobile ? 4.35 : 4.05) * scrollerScale;
      SCRATCH_VEC_B.set(browsedTargetPos.x + camDistX, lookY + camDistY, 1.45 + camDistZ);

      if (!isUserInteracting.current) {
        const browseSpeed = onboardingStage === 'browse-tour' ? 3.2 : 5.4;
        const browsePosAlpha = 1 - Math.exp(-browseSpeed * dt);
        const browseLookAlpha = 1 - Math.exp(-(browseSpeed + 0.4) * dt);
        camera.position.lerp(SCRATCH_VEC_B, browsePosAlpha);
        if (controlsRef.current) {
          controlsRef.current.target.lerp(SCRATCH_VEC_A, browseLookAlpha);
          controlsRef.current.update();
          onboardingLookTargetRef.current.copy(controlsRef.current.target);
        } else {
          dummyRef.current.position.copy(camera.position);
          dummyRef.current.lookAt(SCRATCH_VEC_A);
          camera.quaternion.slerp(dummyRef.current.quaternion, browseLookAlpha);
        }
        onboardingCamVelRef.current.set(0, 0, 0);
        onboardingLookVelRef.current.set(0, 0, 0);
      }
    } else if (onboardingStage) {
      const topCrownY = ((totalShelves - 1) / 2) * SHELF_HEIGHT_GAP + 1.65;
      const centerRow = Math.floor(totalShelves / 2);
      const centerShelfY = (centerRow - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25;

      if (!wasOnboardingRef.current) {
        wasOnboardingRef.current = true;
        onboardingCamVelRef.current.set(0, 0, 0);
        onboardingLookVelRef.current.set(0, 0, 0);
        if (onboardingStage === 'welcome-unlit') {
          // Poise the initial camera right in front of the centered glowing brass acorn on Frame 0
          // so splash fade-out reveals the acorn immediately with a subtle micro-glide arrival!
          const initCamY = topCrownY - (isMobile ? 0.05 : 0.02);
          const initCamZ = isMobile ? 6.35 : 5.45;
          const initLookY = topCrownY - (isMobile ? 0.08 : 0.05);
          camera.position.set(0.2, initCamY - 0.24, initCamZ + 0.36);
          onboardingLookTargetRef.current.set(0.21, initLookY - 0.14, 2.27);
          camera.lookAt(onboardingLookTargetRef.current);
        } else if (onboardingStage === 'isometric-far-intro' && isoPose) {
          // Poise the camera on Frame 0 in a distant elevated right-side isometric perspective of the bookcase
          // so subsequent same-day refreshes reveal the entire Night/Day study diorama as the splash dissolves!
          onboardingElapsedRef.current = 0;
          camera.position.set(isoPose.camX + 0.45, isoPose.camY + 0.32, isoPose.camZ + 0.52);
          onboardingLookTargetRef.current.set(isoPose.lookX, isoPose.lookY, isoPose.lookZ);
          camera.lookAt(onboardingLookTargetRef.current);
          if (controlsRef.current) {
            controlsRef.current.target.copy(onboardingLookTargetRef.current);
          }
        } else if (controlsRef.current) {
          onboardingLookTargetRef.current.copy(controlsRef.current.target);
        } else {
          onboardingLookTargetRef.current.set(0, 0, 0);
        }
      }
      onboardingElapsedRef.current += dt;
      const t = onboardingElapsedRef.current;

      let camX = 0;
      let camY = 0.15;
      let camZ = 9.8;
      let lookX = 0;
      let lookY = 0;
      let lookZ = 0;
      let omega = 1.75;

      if (onboardingStage === 'homescreen') {
        camX = -1.55 + Math.sin(t * 0.28) * 0.24;
        camY = topCrownY * 0.26 + Math.cos(t * 0.22) * 0.08;
        camZ = isMobile ? 10.4 : 9.3;
        lookX = 0.14;
        lookY = topCrownY * 0.3;
        lookZ = 0;
        omega = 1.65;
      } else if (onboardingStage === 'lamp-unlit' || onboardingStage === 'welcome-unlit') {
        // Centered close-up framing the overhanging 3D brass lamp & long beaded acorn chain right down screen center
        camX = 0.2 + Math.sin(t * 0.24) * 0.015;
        camY = topCrownY - (isMobile ? 0.05 : 0.02);
        camZ = isMobile ? 6.35 : 5.45;
        lookX = 0.21;
        lookY = topCrownY - (isMobile ? 0.08 : 0.05);
        lookZ = 2.27;
        omega = 2.65;
      } else if (onboardingStage === 'lamp-igniting') {
        // Lingers intimately on the brass lamp as the chain recoils and the tungsten filament warms from ember to gold
        camX = 0.16 + Math.sin(t * 0.22) * 0.018;
        camY = topCrownY - (isMobile ? 0.14 : 0.08);
        camZ = isMobile ? 6.85 : 5.95;
        lookX = 0.14;
        lookY = topCrownY - (isMobile ? 0.2 : 0.12);
        lookZ = 1.95;
        omega = 1.02;
      } else if (onboardingStage === 'lamp-lit') {
        // Unhurried, sweeping ~3.2s cinematic crane pullback revealing the full illuminated bookcase from crown lamp to floor
        camX = Math.sin(t * 0.22) * 0.22;
        camY = isMobile ? -0.25 : 0.08;
        camZ = isMobile ? 17.6 : 11.4;
        lookX = 0;
        lookY = isMobile ? -0.35 : 0.14;
        lookZ = 0;
        omega = 0.84;
      } else if (onboardingStage === 'welcome-lit') {
        // Sweeps smoothly from the overhead brass lamp directly to the reader's personal adaptive book framing
        camX = targetNeutralX;
        camY = targetNeutralY;
        camZ = targetNeutralZ;
        lookX = adaptiveNeutral.lookX;
        lookY = adaptiveNeutral.lookY;
        lookZ = 0;
        omega = 0.88;
      } else if (onboardingStage === 'isometric-far-intro' && isoPose) {
        // Settle cleanly to a rock-steady architectural isometric pose (zero continuous sub-pixel shimmer or skin flicker!)
        camX = isoPose.camX;
        camY = isoPose.camY;
        camZ = isoPose.camZ;
        lookX = isoPose.lookX;
        lookY = isoPose.lookY;
        lookZ = isoPose.lookZ;
        omega = 1.9;
      } else if (onboardingStage === 'isometric-glide-in') {
        // Smooth critically-damped glide from the distant right-side isometric corner into the active shelf framing
        camX = targetNeutralX;
        camY = targetNeutralY;
        camZ = targetNeutralZ;
        lookX = adaptiveNeutral.lookX;
        lookY = adaptiveNeutral.lookY;
        lookZ = 0;
        omega = 1.24;
      } else if (onboardingStage === 'shelf-name') {
        // Unhurried macro glide framing the 3D engraved brushed-brass plaque on the walnut bullnose
        camX = Math.sin(t * 0.3) * 0.035;
        camY = centerShelfY - (isMobile ? 0.2 : 0.12);
        camZ = isMobile ? 4.38 : 3.55;
        lookX = 0;
        lookY = centerShelfY - (isMobile ? 0.32 : 0.18);
        lookZ = 1.25;
        omega = 1.85;
      } else if (onboardingStage === 'first-book' || onboardingStage === 'second-book') {
        // Eye-level center bay framing above the engraved brass plaque
        const sideBias = onboardingStage === 'second-book' ? -0.28 : 0.3;
        camX = sideBias + Math.sin(t * 0.28) * 0.06;
        camY = centerShelfY + (isMobile ? 0.34 : 0.48);
        camZ = isMobile ? 6.05 : 5.45;
        lookX = 0;
        lookY = centerShelfY + (isMobile ? 0.28 : 0.42);
        lookZ = 0.2;
        omega = 1.78;
      } else if (onboardingStage === 'browse-tour') {
        camX = 2.6;
        camY = centerShelfY + (isMobile ? 0.88 : 0.96);
        camZ = isMobile ? 5.25 : 4.85;
        lookX = 0;
        lookY = centerShelfY + 0.72;
        lookZ = 1.2;
        omega = 1.75;
      } else if (onboardingStage === 'ready') {
        // Hero gallery portrait of the newly placed books resting beside the sculpted bookend
        camX = -0.78 + Math.sin(t * 0.28) * 0.1;
        camY = centerShelfY + (isMobile ? 0.52 : 0.68);
        camZ = isMobile ? 5.15 : 4.55;
        lookX = 0.05;
        lookY = centerShelfY + (isMobile ? 0.46 : 0.62);
        lookZ = 0.16;
        omega = 1.62;
      }

      // Exact analytical critically-damped 2nd-order S-curve spring (zero snap on Frame 0, zero overshoot)
      const expPos = Math.exp(-omega * dt);
      const dx = camera.position.x - camX;
      const dy = camera.position.y - camY;
      const dz = camera.position.z - camZ;
      const vx = onboardingCamVelRef.current.x;
      const vy = onboardingCamVelRef.current.y;
      const vz = onboardingCamVelRef.current.z;
      const tx = (vx + omega * dx) * dt;
      const ty = (vy + omega * dy) * dt;
      const tz = (vz + omega * dz) * dt;
      onboardingCamVelRef.current.set(
        (vx - omega * tx) * expPos,
        (vy - omega * ty) * expPos,
        (vz - omega * tz) * expPos
      );
      camera.position.set(
        camX + (dx + tx) * expPos,
        camY + (dy + ty) * expPos,
        camZ + (dz + tz) * expPos
      );

      const omegaLook = omega * 1.12;
      const expLook = Math.exp(-omegaLook * dt);
      const curLook = onboardingLookTargetRef.current;
      const ldx = curLook.x - lookX;
      const ldy = curLook.y - lookY;
      const ldz = curLook.z - lookZ;
      const lvx = onboardingLookVelRef.current.x;
      const lvy = onboardingLookVelRef.current.y;
      const lvz = onboardingLookVelRef.current.z;
      const ltx = (lvx + omegaLook * ldx) * dt;
      const lty = (lvy + omegaLook * ldy) * dt;
      const ltz = (lvz + omegaLook * ldz) * dt;
      onboardingLookVelRef.current.set(
        (lvx - omegaLook * ltx) * expLook,
        (lvy - omegaLook * lty) * expLook,
        (lvz - omegaLook * ltz) * expLook
      );
      curLook.set(
        lookX + (ldx + ltx) * expLook,
        lookY + (ldy + lty) * expLook,
        lookZ + (ldz + ltz) * expLook
      );

      camera.lookAt(curLook);
      if (controlsRef.current) {
        controlsRef.current.target.copy(curLook);
      }
    } else if (isIdle) {
      if (idleElapsed.current === 0) {
        initialIdleCamPos.current.copy(camera.position);
        if (controlsRef.current) {
          initialIdleLookAt.current.copy(controlsRef.current.target);
        } else {
          initialIdleLookAt.current.set(0, 0, 0);
        }
      }

      idleElapsed.current += dt;
      const t = idleElapsed.current;

      // Ultra-calm, glacial idle drift strictly confined to placed books
      const panSpeed = 0.022;
      const rawPanX = Math.sin(t * panSpeed);
      const rawPanY = Math.sin(t * panSpeed * 0.63);
      const panOffsetX = rawPanX * idleBounds.panAmplitudeX;
      const panOffsetY = rawPanY * idleBounds.panAmplitudeY;

      const targetCamX = idleBounds.centerX + panOffsetX;
      const targetLookX = idleBounds.centerX + panOffsetX * 0.88;
      const targetY = idleBounds.centerY + panOffsetY;

      SCRATCH_VEC_A.set(targetCamX + rawPanX * 0.32, targetY + 0.06, idleBounds.camZ);
      SCRATCH_VEC_B.set(targetLookX, targetY, 0.45);

      const zoomFrac = Math.min(t / 14.0, 1.0);
      const easeZoom = 0.5 - 0.5 * Math.cos(zoomFrac * Math.PI);

      SCRATCH_VEC_C.lerpVectors(initialIdleCamPos.current, SCRATCH_VEC_A, easeZoom);
      SCRATCH_VEC_D.lerpVectors(initialIdleLookAt.current, SCRATCH_VEC_B, easeZoom);

      camera.position.lerp(SCRATCH_VEC_C, dt * 1.1);
      if (controlsRef.current) {
        controlsRef.current.target.lerp(SCRATCH_VEC_D, dt * 1.1);
        controlsRef.current.update();
      }
    } else if (returningToNeutral.current) {
      if (isUserInteracting.current) {
        returningToNeutral.current = false;
        return;
      }
      const neutralAlpha = 1 - Math.exp(-5.8 * dt);
      camera.position.x = THREE.MathUtils.lerp(camera.position.x, targetNeutralX, neutralAlpha);
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, targetNeutralY, neutralAlpha);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, targetNeutralZ, neutralAlpha);

      SCRATCH_VEC_A.set(adaptiveNeutral.lookX, adaptiveNeutral.lookY, 0);
      if (controlsRef.current) {
        controlsRef.current.target.lerp(SCRATCH_VEC_A, neutralAlpha);
        controlsRef.current.update();
      }

      if (
        Math.abs(camera.position.z - targetNeutralZ) < 0.05 &&
        Math.abs(camera.position.x - targetNeutralX) < 0.05 &&
        Math.abs(camera.position.y - targetNeutralY) < 0.05
      ) {
        returningToNeutral.current = false;
      }
    }
  });

  return null;
});

const BOKEH_BLUR_VERTEX_SHADER = /* glsl */ `
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BOKEH_BLUR_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uBokehTex;
  uniform vec2 uDrawingSize;
  uniform vec2 uBokehTexelSize;
  uniform vec3 uTintColor;
  uniform float uDimStrength;
  uniform float uOpacity;

  ${OPTICAL_BOKEH_SAMPLE_GLSL}

  void main() {
    vec2 uv = gl_FragCoord.xy / max(uDrawingSize, vec2(1.0));
    vec3 blurred = sampleOpticalBokehSmooth(uBokehTex, uv, uBokehTexelSize);
    vec3 tinted = mix(blurred, uTintColor, uDimStrength);
    gl_FragColor = vec4(tinted, uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb = applyOpticalBokehSrgbDither(gl_FragColor.rgb);
  }
`;

const CURTAIN_TINT_SCRATCH = new THREE.Color();
const CURTAIN_DRAW_SIZE = new THREE.Vector2();
const NOOP_CURTAIN_RAYCAST = () => null;

export const DarkFocusCurtain = React.memo(function DarkFocusCurtain({
  active,
  fastDismiss = false,
  softDim = false,
  quality,
  themeProgressRef,
  envPaletteRef
}: {
  active: boolean;
  fastDismiss?: boolean;
  softDim?: boolean;
  quality?: QualityProfile;
  themeProgressRef: React.MutableRefObject<number>;
  envPaletteRef?: React.MutableRefObject<LiveEnvironmentPalette>;
}) {
  const meshRef = useRef<THREE.Mesh>(null!);
  const bokehTexture = useMemo(() => getSharedBokehTexture(), []);

  // Multi-level Anti-Flicker Dual-Kawase + 3x3 Tent Optical Bokeh Pyramid (zero pixelation, zero 30fps lag!)
  const bokehPyramid = useMemo(
    () => createOpticalBokehPyramid(quality?.tier ?? 'high'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const bokehPyramidRef = useRef(bokehPyramid);

  const blurShaderMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: BOKEH_BLUR_VERTEX_SHADER,
        fragmentShader: BOKEH_BLUR_FRAGMENT_SHADER,
        uniforms: {
          uBokehTex: { value: bokehPyramid.outputTexture },
          uDrawingSize: { value: new THREE.Vector2(1024, 768) },
          uBokehTexelSize: { value: bokehPyramid.outputTexelSize },
          uTintColor: { value: DARK_CURTAIN.clone() },
          uDimStrength: { value: 0.28 },
          uOpacity: { value: 0.0 }
        },
        transparent: true,
        depthWrite: false,
        depthTest: true,
        toneMapped: true
      }),
    [bokehPyramid]
  );

  const legacyBasicMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: bokehTexture,
        transparent: true,
        opacity: 0,
        depthWrite: false
      }),
    [bokehTexture]
  );

  useEffect(() => {
    bokehPyramidRef.current = bokehPyramid;
    return () => {
      bokehPyramid.dispose();
      blurShaderMat.dispose();
      legacyBasicMat.dispose();
    };
  }, [bokehPyramid, blurShaderMat, legacyBasicMat]);

  const opacityRef = useRef(0);
  const lastCapturedCamPos = useRef(new THREE.Vector3(999, 999, 999));
  const lastCapturedTheme = useRef(-1);
  const lastCapturedPaletteVer = useRef(-1);
  const needsSettledCaptureRef = useRef(false);
  const cachedBlurHiddenTargetsRef = useRef<THREE.Object3D[]>([]);
  const cachedSpotlightBgTargetsRef = useRef<THREE.Object3D[]>([]);
  const spotlightBgCulledRef = useRef(false);
  const wasActiveRef = useRef(false);

  const restoreSpotlightBg = () => {
    if (!spotlightBgCulledRef.current) return;
    spotlightBgCulledRef.current = false;
    const bgList = cachedSpotlightBgTargetsRef.current;
    for (let i = 0; i < bgList.length; i++) {
      bgList[i].visible = true;
    }
  };

  useEffect(() => {
    return () => {
      const bgList = cachedSpotlightBgTargetsRef.current;
      for (let i = 0; i < bgList.length; i++) {
        bgList[i].visible = true;
      }
    };
  }, []);

  useFrame((state, delta) => {
    if (!meshRef.current) return;
    const dt = Math.min(delta, 0.05);
    const tp = themeProgressRef.current;

    // Immediately dismiss Spotlight curtain on Frame 0 when launching Reading Table flythrough or Trashcan throw
    // so a world-space plane at z=2.2 never lingers while the camera orbits across the room!
    if (!active && fastDismiss) {
      restoreSpotlightBg();
      wasActiveRef.current = false;
      opacityRef.current = 0;
      meshRef.current.visible = false;
      lastCapturedCamPos.current.set(999, 999, 999);
      return;
    }

    if (!active) {
      wasActiveRef.current = false;
      restoreSpotlightBg();
    } else if (!wasActiveRef.current) {
      wasActiveRef.current = true;
      restoreSpotlightBg();
      const targets: THREE.Object3D[] = [];
      const bgTargets: THREE.Object3D[] = [];
      state.scene.traverse((obj) => {
        if (obj.userData?.isSelectedBook || obj.userData?.isFallingSnow) {
          targets.push(obj);
        }
        if (
          obj.userData?.isSpotlightBg ||
          (obj.userData?.isBookRoot && !obj.userData?.isSelectedBook)
        ) {
          bgTargets.push(obj);
        }
      });
      cachedBlurHiddenTargetsRef.current = targets;
      cachedSpotlightBgTargetsRef.current = bgTargets;
    }

    if (!softDim) {
      const mat = meshRef.current.material as THREE.MeshBasicMaterial;
      const pal = envPaletteRef?.current;
      CURTAIN_TINT_SCRATCH.lerpColors(
        pal ? pal.darkCurtain : DARK_CURTAIN,
        pal ? pal.lightCurtain : LIGHT_CURTAIN,
        tp
      );
      mat.color.copy(CURTAIN_TINT_SCRATCH);
      const targetOpacity = active ? 0.94 : 0.0;
      const fadeAlpha = 1 - Math.exp(-6.5 * dt);
      mat.opacity = THREE.MathUtils.lerp(mat.opacity, targetOpacity, fadeAlpha);
      meshRef.current.visible = mat.opacity > 0.004;
      return;
    }

    const shaderMat = meshRef.current.material as THREE.ShaderMaterial;
    const targetOpacity = active ? 1.0 : 0.0;
    const fadeAlpha = 1 - Math.exp(-(active ? 7.4 : 6.8) * dt);
    opacityRef.current = THREE.MathUtils.lerp(opacityRef.current, targetOpacity, fadeAlpha);

    if (opacityRef.current <= 0.005) {
      restoreSpotlightBg();
      meshRef.current.visible = false;
      lastCapturedCamPos.current.set(999, 999, 999);
      return;
    }

    state.gl.getDrawingBufferSize(CURTAIN_DRAW_SIZE);
    const pyramid = bokehPyramidRef.current;

    // Phase-locked 1:1 capture while the camera glides into/out of Spotlight, freezing to 0.00ms/frame once settled!
    const pal = envPaletteRef?.current;
    const palVer = pal ? pal.version : 0;
    const camMoved =
      state.camera.position.distanceToSquared(lastCapturedCamPos.current) > 0.000015;
    const themeMoved =
      Math.abs(tp - lastCapturedTheme.current) > 0.003 ||
      palVer !== lastCapturedPaletteVer.current;
    if (camMoved) {
      needsSettledCaptureRef.current = true;
    }
    const shouldCapture =
      lastCapturedTheme.current < 0 ||
      themeMoved ||
      camMoved ||
      needsSettledCaptureRef.current;

    if (shouldCapture) {
      if (!camMoved) needsSettledCaptureRef.current = false;

      // Temporarily un-cull background shelf for the offscreen capture pass
      restoreSpotlightBg();

      const candidates = cachedBlurHiddenTargetsRef.current;
      const hiddenForBlur: THREE.Object3D[] = [];
      for (let i = 0; i < candidates.length; i++) {
        const obj = candidates[i];
        if (obj.visible) {
          obj.visible = false;
          hiddenForBlur.push(obj);
        }
      }
      meshRef.current.visible = false;

      pyramid.renderSceneToBokeh(
        state.gl,
        state.scene,
        state.camera,
        state.size.width,
        state.size.height,
        quality?.tier ?? 'high',
        0.72
      );

      for (let i = 0; i < hiddenForBlur.length; i++) {
        hiddenForBlur[i].visible = true;
      }

      lastCapturedCamPos.current.copy(state.camera.position);
      lastCapturedTheme.current = tp;
      lastCapturedPaletteVer.current = palVer;
    }

    // Once the curtain reaches full opacity, cull the hidden 3D bookcase, garlands & unselected books
    // from R3F's main Retina MSAA pass so inspecting/rotating the selected book renders ONLY 1 book!
    if (active && opacityRef.current >= 0.992) {
      if (!spotlightBgCulledRef.current) {
        spotlightBgCulledRef.current = true;
        const bgList = cachedSpotlightBgTargetsRef.current;
        for (let i = 0; i < bgList.length; i++) {
          bgList[i].visible = false;
        }
      }
    } else {
      restoreSpotlightBg();
    }

    shaderMat.uniforms.uBokehTex.value = pyramid.outputTexture;
    shaderMat.uniforms.uBokehTexelSize.value.copy(pyramid.outputTexelSize);
    shaderMat.uniforms.uDrawingSize.value.copy(CURTAIN_DRAW_SIZE);
    CURTAIN_TINT_SCRATCH.lerpColors(
      pal ? pal.darkCurtain : DARK_CURTAIN,
      pal ? pal.lightCurtain : LIGHT_CURTAIN,
      tp
    );
    shaderMat.uniforms.uTintColor.value.copy(CURTAIN_TINT_SCRATCH);
    shaderMat.uniforms.uDimStrength.value = THREE.MathUtils.lerp(0.18, 0.08, tp);
    shaderMat.uniforms.uOpacity.value = opacityRef.current;
    meshRef.current.visible = true;
  });

  return (
    <mesh
      ref={meshRef}
      position={[0, 0, 2.2]}
      visible={false}
      raycast={NOOP_CURTAIN_RAYCAST}
      material={softDim ? blurShaderMat : legacyBasicMat}
    >
      <planeGeometry args={[65, 40]} />
    </mesh>
  );
});

const LAMP_CHAIN_BEAD_FRACTIONS = [0.11, 0.21, 0.31, 0.41, 0.51, 0.61, 0.71, 0.81, 0.9] as const;

// Interactive Brass Bookcase Lamp with Centered Long-Stroke Pull-Chain, Hold Tension Physics & Release Latch
const BookcaseLamp = React.memo(function BookcaseLamp({
  position,
  brassMaterial,
  bulbMaterial,
  highlightPullChain = false,
  disableInteraction = false,
  pullSignal = 0,
  directChainInputRef,
  liveAcornOffsetYRef,
  onPullPhaseChange,
  onToggleLamp
}: {
  position: [number, number, number];
  brassMaterial: THREE.MeshStandardMaterial;
  bulbMaterial: THREE.MeshBasicMaterial;
  highlightPullChain?: boolean;
  disableInteraction?: boolean;
  pullSignal?: number;
  directChainInputRef?: React.MutableRefObject<DirectLampChainInput>;
  liveAcornOffsetYRef?: React.MutableRefObject<number>;
  onPullPhaseChange?: (phase: LampPullPhase) => void;
  onToggleLamp: () => void;
}) {
  const fixtureFlexGroupRef = useRef<THREE.Group>(null!);
  const pullRef = useRef<THREE.Group>(null!);
  const cordMeshRef = useRef<THREE.Mesh>(null!);
  const beadMeshRefs = useRef<Array<THREE.Mesh | null>>([]);
  const acornGroupRef = useRef<THREE.Group>(null!);
  const acornMatRef = useRef<THREE.MeshStandardMaterial>(null!);
  const haloMeshRef = useRef<THREE.Mesh>(null!);
  const outerHaloMeshRef = useRef<THREE.Mesh>(null!);
  const pullHintMeshRef = useRef<THREE.Mesh>(null!);

  const pullDispRef = useRef(0);
  const pullVelRef = useRef(0);
  const dragDispRef = useRef(0);
  const dragSideXRef = useRef(0);
  const dragProgressRef = useRef(0);
  const dragArmedRef = useRef(false);
  const holdElapsedRef = useRef(0);
  const isDraggingChainRef = useRef(false);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const lastSignalRef = useRef(pullSignal);
  const lastRecoilNonceRef = useRef(0);
  const lastIgniteNonceRef = useRef(0);
  const reportedPhaseRef = useRef<LampPullPhase>('idle');

  const reportPhase = (nextPhase: LampPullPhase) => {
    if (reportedPhaseRef.current !== nextPhase) {
      reportedPhaseRef.current = nextPhase;
      onPullPhaseChange?.(nextPhase);
    }
  };

  const chainHaloMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: getSharedLightPoolTexture(),
        color: '#ffe0a3',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }),
    []
  );

  const outerChainHaloMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: getSharedLightPoolTexture(),
        color: '#ffbe66',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }),
    []
  );

  const pullHintMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: getSharedLightPoolTexture(),
        color: '#ffe0a8',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }),
    []
  );

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      chainHaloMat.dispose();
      outerChainHaloMat.dispose();
      pullHintMat.dispose();
    };
  }, [chainHaloMat, outerChainHaloMat, pullHintMat]);

  useEffect(() => {
    if (!highlightPullChain && reportedPhaseRef.current !== 'idle') {
      reportedPhaseRef.current = 'idle';
      onPullPhaseChange?.('idle');
    }
  }, [highlightPullChain, onPullPhaseChange]);

  useEffect(() => {
    if (pullSignal !== lastSignalRef.current) {
      lastSignalRef.current = pullSignal;
      pullDispRef.current = 0.12;
      pullVelRef.current = 1.55;
    }
  }, [pullSignal]);

  useFrame((state, delta) => {
    if (!pullRef.current) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;

    const extInput = directChainInputRef?.current;
    if (extInput) {
      if (extInput.recoilNonce !== lastRecoilNonceRef.current) {
        lastRecoilNonceRef.current = extInput.recoilNonce;
        pullDispRef.current = Math.max(0.04, extInput.releaseStretchWorld);
        pullVelRef.current = -1.65;
      }
      if (extInput.igniteNonce !== lastIgniteNonceRef.current) {
        lastIgniteNonceRef.current = extInput.igniteNonce;
        pullDispRef.current = Math.max(0.32, extInput.releaseStretchWorld);
        pullVelRef.current = -2.05;
      }
    }

    const isDirectHeld = Boolean(extInput?.isHeld);
    const isHeld = isDirectHeld || isDraggingChainRef.current;
    const activeDragDisp = isDirectHeld ? extInput!.pullDispWorld : dragDispRef.current;
    const activeSideX = isDirectHeld ? extInput!.sideNorm : dragSideXRef.current;
    const activeProg = isDirectHeld ? extInput!.progress : dragProgressRef.current;
    const activeArmed = isDirectHeld ? extInput!.armed : dragArmedRef.current;

    let totalDisp: number;
    let targetRotZ: number;
    let targetRotX: number;

    if (isHeld) {
      holdElapsedRef.current += dt;
      const ht = holdElapsedRef.current;
      const prog = activeProg;
      const armedBoost = activeArmed ? 1.25 : 1.0;

      pullDispRef.current = THREE.MathUtils.lerp(pullDispRef.current, 0, dt * 14);
      pullVelRef.current = 0;

      // Continuous organic hand-tension micro-motion while holding onto the brass chain
      // so the chain visibly breathes, sways, and trembles under spring load even while held still!
      const holdVerticalPulse =
        (Math.sin(ht * 6.4) * 0.015 + Math.sin(ht * 11.6) * 0.006) *
        (0.55 + 0.65 * prog) *
        armedBoost;
      totalDisp = THREE.MathUtils.clamp(
        activeDragDisp + holdVerticalPulse,
        -0.015,
        LAMP_MAX_PULL_WORLD + 0.04
      );

      const fingerSwayZ = THREE.MathUtils.clamp(activeSideX * 0.42, -0.34, 0.34);
      const liveHoldSwayZ =
        (Math.sin(ht * 4.5) * 0.032 + Math.cos(ht * 8.1) * 0.011) *
        (0.65 + 0.55 * prog) *
        armedBoost;
      targetRotZ = fingerSwayZ + liveHoldSwayZ;
      targetRotX =
        0.035 +
        prog * 0.055 +
        (Math.sin(ht * 5.3) * 0.02 + Math.cos(ht * 9.4) * 0.007) * armedBoost;
    } else {
      holdElapsedRef.current = 0;
      // Unhurried underdamped harmonic spring recoil when the brass chain is released
      const accel = -118 * pullDispRef.current - 8.8 * pullVelRef.current;
      pullVelRef.current += accel * dt;
      pullDispRef.current += pullVelRef.current * dt;
      if (Math.abs(pullDispRef.current) < 0.0003 && Math.abs(pullVelRef.current) < 0.001) {
        pullDispRef.current = 0;
        pullVelRef.current = 0;
      }
      totalDisp = THREE.MathUtils.clamp(pullDispRef.current, -0.08, LAMP_MAX_PULL_WORLD);

      const recoilSway = pullVelRef.current * 0.028;
      targetRotZ =
        (highlightPullChain ? Math.sin(t * 2.05) * 0.075 : 0) +
        THREE.MathUtils.clamp(recoilSway, -0.09, 0.09);
      targetRotX = highlightPullChain ? Math.cos(t * 1.65) * 0.018 : 0;
    }

    // Extend the beaded brass chain smoothly out of the top shade socket without detaching
    const cordLen = Math.max(0.38, LAMP_BASE_CORD_LEN + totalDisp);
    if (liveAcornOffsetYRef) {
      liveAcornOffsetYRef.current = cordLen;
    }
    if (cordMeshRef.current) {
      cordMeshRef.current.scale.y = cordLen / LAMP_BASE_CORD_LEN;
      cordMeshRef.current.position.y = -cordLen * 0.5;
    }
    for (let i = 0; i < LAMP_CHAIN_BEAD_FRACTIONS.length; i++) {
      const bead = beadMeshRefs.current[i];
      if (bead) {
        bead.position.y = -cordLen * LAMP_CHAIN_BEAD_FRACTIONS[i];
      }
    }
    if (acornGroupRef.current) {
      acornGroupRef.current.position.y = -cordLen;
      acornGroupRef.current.rotation.y = isHeld
        ? Math.sin(holdElapsedRef.current * 5.2) * 0.35
        : t * 0.45;
    }

    pullRef.current.rotation.z = THREE.MathUtils.lerp(
      pullRef.current.rotation.z,
      targetRotZ,
      dt * (isHeld ? 15 : 6.8)
    );
    pullRef.current.rotation.x = THREE.MathUtils.lerp(
      pullRef.current.rotation.x,
      targetRotX,
      dt * (isHeld ? 14 : 6.5)
    );

    // Sympathetic cantilevered brass lamp neck & shade flex under downward pull tension
    if (fixtureFlexGroupRef.current) {
      const tensionFrac = THREE.MathUtils.clamp(totalDisp / LAMP_MAX_PULL_WORLD, -0.15, 1.1);
      const holdMicroDip = isHeld ? Math.sin(holdElapsedRef.current * 6.4) * 0.006 : 0;
      const targetFlexRotX = tensionFrac * 0.062 + holdMicroDip;
      const targetFlexRotZ = -tensionFrac * 0.028;
      const targetFlexY = -Math.max(0, tensionFrac) * 0.022;

      fixtureFlexGroupRef.current.rotation.x = THREE.MathUtils.lerp(
        fixtureFlexGroupRef.current.rotation.x,
        targetFlexRotX,
        dt * 12
      );
      fixtureFlexGroupRef.current.rotation.z = THREE.MathUtils.lerp(
        fixtureFlexGroupRef.current.rotation.z,
        targetFlexRotZ,
        dt * 12
      );
      fixtureFlexGroupRef.current.position.y = THREE.MathUtils.lerp(
        fixtureFlexGroupRef.current.position.y,
        targetFlexY,
        dt * 12
      );
    }

    if (acornMatRef.current) {
      const targetEmissive = highlightPullChain
        ? isHeld
          ? activeArmed
            ? 2.15 + Math.sin(holdElapsedRef.current * 9.0) * 0.28
            : 1.48 + activeProg * 0.46
          : 1.28 + Math.sin(t * 2.6) * 0.22
        : 0;
      acornMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        acornMatRef.current.emissiveIntensity,
        targetEmissive,
        dt * 10
      );
    }

    if (haloMeshRef.current) {
      const targetOpacity = highlightPullChain
        ? isHeld
          ? activeArmed
            ? 0.98
            : 0.84 + activeProg * 0.14
          : 0.78 + Math.sin(t * 2.6) * 0.16
        : 0;
      const mat = haloMeshRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = THREE.MathUtils.lerp(mat.opacity, targetOpacity, dt * 8);
      haloMeshRef.current.visible = mat.opacity > 0.01;
      const pulseScale = isHeld
        ? activeArmed
          ? 1.42 + Math.sin(holdElapsedRef.current * 9.0) * 0.09
          : 1.2 + activeProg * 0.18
        : 1.08 + Math.sin(t * 2.6) * 0.15;
      haloMeshRef.current.scale.set(pulseScale, pulseScale, 1);
    }

    if (outerHaloMeshRef.current) {
      const targetOuterOpacity = highlightPullChain
        ? isHeld
          ? activeArmed
            ? 0.64 + Math.sin(holdElapsedRef.current * 9.0) * 0.08
            : 0.48 + activeProg * 0.14
          : 0.42 + Math.sin(t * 2.6) * 0.1
        : 0;
      const outerMat = outerHaloMeshRef.current.material as THREE.MeshBasicMaterial;
      outerMat.opacity = THREE.MathUtils.lerp(outerMat.opacity, targetOuterOpacity, dt * 8);
      outerHaloMeshRef.current.visible = outerMat.opacity > 0.008;
      const outerScale = isHeld
        ? activeArmed
          ? 1.32 + Math.sin(holdElapsedRef.current * 9.0) * 0.07
          : 1.12 + activeProg * 0.16
        : 1 + Math.sin(t * 2.6) * 0.12;
      outerHaloMeshRef.current.scale.set(outerScale, outerScale, 1);
    }

    if (pullHintMeshRef.current) {
      const showGuide = highlightPullChain && (!isHeld || !dragArmedRef.current);
      const cycle = (t * 0.48) % 1;
      const strokeAlpha = showGuide
        ? Math.sin(cycle * Math.PI) * (isHeld ? 0.34 : 0.48)
        : 0;
      const mat = pullHintMeshRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = THREE.MathUtils.lerp(mat.opacity, strokeAlpha, dt * 10);
      pullHintMeshRef.current.visible = mat.opacity > 0.01;
      pullHintMeshRef.current.position.y = -cordLen - 0.09 - cycle * 0.34;
    }
  });

  const triggerPull = (fromStretchDisp = 0.14) => {
    pullDispRef.current = fromStretchDisp;
    pullVelRef.current = fromStretchDisp > 0.1 ? -2.05 : 1.5;
    audioManager.playLampSwitch();
    onToggleLamp();
  };

  return (
    <group
      position={position}
      onPointerOver={(e) => {
        if (disableInteraction) return;
        e.stopPropagation();
        document.body.style.cursor = highlightPullChain ? 'grab' : 'pointer';
      }}
      onPointerOut={() => {
        if (!isDraggingChainRef.current) {
          document.body.style.cursor = 'default';
        }
      }}
      onPointerDown={(e) => {
        if (disableInteraction) return;
        e.stopPropagation();
        activeDragCleanupRef.current?.();

        const startX = e.nativeEvent?.clientX ?? e.clientX ?? 0;
        const startY = e.nativeEvent?.clientY ?? e.clientY ?? 0;
        let currentDy = 0;
        let hasTickedThird = false;
        let hasTickedTwoThirds = false;
        let hasLatchedFull = false;

        isDraggingChainRef.current = true;
        holdElapsedRef.current = 0;
        dragDispRef.current = 0.026;
        dragSideXRef.current = 0;
        dragProgressRef.current = 0.05;
        dragArmedRef.current = false;
        document.body.style.cursor = 'grabbing';

        if (highlightPullChain) {
          reportPhase('pulling');
          audioManager.playSpineTick();
        }

        const cleanup = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          activeDragCleanupRef.current = null;
          document.body.style.cursor = 'default';
        };

        const onMove = (ev: PointerEvent) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          currentDy = dy;

          // 2D finger tracking: horizontal sway + long cushioned vertical pull stroke
          dragSideXRef.current = THREE.MathUtils.clamp(dx / 150, -0.75, 0.75);
          const rawRatio = dy / LAMP_FULL_PULL_PX;
          const normProg = THREE.MathUtils.clamp(rawRatio, 0, 1);
          // Smooth cushioned elastic over-travel past 100% pull so the chain never freezes stiff
          const overPull =
            rawRatio > 1 ? Math.tanh((rawRatio - 1) * 1.15) * 0.11 : 0;
          dragProgressRef.current = normProg;
          dragDispRef.current = THREE.MathUtils.clamp(
            0.026 + normProg * (LAMP_MAX_PULL_WORLD - 0.09) + overPull,
            -0.015,
            LAMP_MAX_PULL_WORLD + 0.03
          );

          if (highlightPullChain) {
            if (normProg >= 0.34 && !hasTickedThird) {
              hasTickedThird = true;
              audioManager.playSpineTick();
            }
            if (normProg >= 0.68 && !hasTickedTwoThirds) {
              hasTickedTwoThirds = true;
              audioManager.playSpineTick();
            }
            // Engage internal switch latch ONLY at full pull, and NEVER turn the shelf on until release!
            if (dy >= LAMP_FULL_PULL_PX) {
              if (!hasLatchedFull) {
                hasLatchedFull = true;
                audioManager.playSpineTick();
              }
              dragArmedRef.current = true;
              reportPhase('armed');
            } else if (hasLatchedFull && dy < LAMP_RELEASE_LATCH_MIN_PX) {
              // Sliding back up before letting go un-arms the switch so full pull + release is honored
              dragArmedRef.current = false;
              reportPhase('pulling');
            } else if (!dragArmedRef.current) {
              reportPhase('pulling');
            }
          }
        };

        const onUp = () => {
          const stretched = dragDispRef.current;
          const wasArmedOnRelease =
            hasLatchedFull &&
            dragArmedRef.current &&
            currentDy >= LAMP_RELEASE_LATCH_MIN_PX;

          isDraggingChainRef.current = false;
          dragDispRef.current = 0;
          dragSideXRef.current = 0;
          dragProgressRef.current = 0;
          dragArmedRef.current = false;
          cleanup();

          if (!highlightPullChain) {
            // Post-onboarding normal study lamp toggle supports both quick tap and full pull-and-release
            triggerPull(Math.max(0.08, stretched));
            return;
          }

          reportPhase('idle');
          if (wasArmedOnRelease) {
            // Full pull completed AND user physically let go -> ignite the study!
            triggerPull(Math.max(0.32, stretched));
          } else {
            // Released before completing the full pull -> recoil chain upward without lighting the shelf
            pullDispRef.current = Math.max(0.04, stretched);
            pullVelRef.current = -1.65;
            audioManager.playSpineTick();
          }
        };

        window.addEventListener('pointermove', onMove, { passive: true });
        window.addEventListener('pointerup', onUp, { passive: true });
        window.addEventListener('pointercancel', onUp, { passive: true });
        activeDragCleanupRef.current = cleanup;
      }}
    >
      {/* Generous invisible hit-box centered around the hanging brass chain & pull runway for effortless touch */}
      <mesh
        position={[0.24, -0.22, 0.45]}
        visible={false}
        raycast={disableInteraction ? NOOP_CURTAIN_RAYCAST : undefined}
      >
        <boxGeometry args={[1.75, 2.05, 1.55]} />
        <meshBasicMaterial />
      </mesh>
      <mesh position={[0, 0, -0.45]} material={brassMaterial} raycast={NOOP_CURTAIN_RAYCAST}>
        <boxGeometry args={[0.2, 0.26, 0.12]} />
      </mesh>
      <group ref={fixtureFlexGroupRef}>
        <mesh position={[0, 0.18, -0.2]} material={brassMaterial} raycast={NOOP_CURTAIN_RAYCAST}>
          <cylinderGeometry args={[0.022, 0.022, 0.6, 12]} />
        </mesh>
        <mesh position={[0, 0.35, 0.16]} rotation={[Math.PI / 3.4, 0, 0]} material={brassMaterial} raycast={NOOP_CURTAIN_RAYCAST}>
          <cylinderGeometry args={[0.022, 0.022, 0.5, 12]} />
        </mesh>
        <mesh position={[0, 0.44, 0.45]} rotation={[0, 0, Math.PI / 2]} material={brassMaterial} raycast={NOOP_CURTAIN_RAYCAST}>
          <cylinderGeometry args={[0.105, 0.105, 0.95, 16, 1, false, 0, Math.PI]} />
        </mesh>
        <mesh position={[0, 0.422, 0.45]} rotation={[0, 0, Math.PI / 2]} material={bulbMaterial} raycast={NOOP_CURTAIN_RAYCAST}>
          <cylinderGeometry args={[0.022, 0.022, 0.78, 12]} />
        </mesh>
        {/* Tactile Beaded Brass Pull-Chain Acorn cantilevered cleanly in front of the crown & seasonal garland */}
        <group ref={pullRef} position={[0.24, 0.41, 0.45]}>
          <mesh
            ref={cordMeshRef}
            position={[0, -LAMP_BASE_CORD_LEN * 0.5, 0]}
            material={brassMaterial}
            raycast={NOOP_CURTAIN_RAYCAST}
          >
            <cylinderGeometry args={[0.0058, 0.0058, LAMP_BASE_CORD_LEN, 8]} />
          </mesh>
          {LAMP_CHAIN_BEAD_FRACTIONS.map((frac, idx) => (
            <mesh
              key={frac}
              ref={(el) => {
                beadMeshRefs.current[idx] = el;
              }}
              position={[0, -LAMP_BASE_CORD_LEN * frac, 0]}
              material={brassMaterial}
              raycast={NOOP_CURTAIN_RAYCAST}
            >
              <sphereGeometry args={[0.0115, 10, 10]} />
            </mesh>
          ))}
          <group ref={acornGroupRef} position={[0, -LAMP_BASE_CORD_LEN, 0]}>
            <mesh position={[0, 0.036, 0]} material={brassMaterial} raycast={NOOP_CURTAIN_RAYCAST}>
              <cylinderGeometry args={[0.016, 0.024, 0.022, 12]} />
            </mesh>
            <mesh raycast={NOOP_CURTAIN_RAYCAST}>
              <sphereGeometry args={[0.045, 18, 18]} />
              <meshStandardMaterial
                ref={acornMatRef}
                color="#f7e1b5"
                metalness={0.78}
                roughness={0.18}
                emissive="#ffd68a"
                emissiveIntensity={highlightPullChain ? 1.28 : 0}
              />
            </mesh>
            <mesh
              position={[0, -0.044, 0]}
              material={brassMaterial}
              raycast={NOOP_CURTAIN_RAYCAST}
            >
              <sphereGeometry args={[0.012, 10, 10]} />
            </mesh>
            <mesh
              ref={haloMeshRef}
              position={[0, 0, 0.032]}
              visible={false}
              raycast={NOOP_CURTAIN_RAYCAST}
              material={chainHaloMat}
            >
              <planeGeometry args={[0.82, 0.82]} />
            </mesh>
            <mesh
              ref={outerHaloMeshRef}
              position={[0, 0, 0.026]}
              visible={false}
              raycast={NOOP_CURTAIN_RAYCAST}
              material={outerChainHaloMat}
            >
              <planeGeometry args={[1.48, 1.48]} />
            </mesh>
          </group>
          {/* Downward golden pull-runway guide below the acorn */}
          <mesh
            ref={pullHintMeshRef}
            position={[0, -LAMP_BASE_CORD_LEN - 0.14, 0.03]}
            visible={false}
            raycast={NOOP_CURTAIN_RAYCAST}
            material={pullHintMat}
          >
            <planeGeometry args={[0.17, 0.38]} />
          </mesh>
        </group>
      </group>
    </group>
  );
});

const UnderShelfPuckVisual = React.memo(function UnderShelfPuckVisual({
  x,
  y,
  z,
  ringMat,
  lensMat,
  glowMat
}: {
  x: number;
  y: number;
  z: number;
  ringMat: THREE.MeshStandardMaterial;
  lensMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
}) {
  return (
    <group position={[x, y, z]}>
      <mesh rotation={[Math.PI / 2, 0, 0]} material={ringMat} raycast={NOOP_CURTAIN_RAYCAST}>
        <ringGeometry args={[0.05, 0.082, 20]} />
      </mesh>
      <mesh position={[0, -0.002, 0]} rotation={[Math.PI / 2, 0, 0]} material={lensMat} raycast={NOOP_CURTAIN_RAYCAST}>
        <circleGeometry args={[0.05, 20]} />
      </mesh>
      <mesh position={[0, -0.012, 0.08]} rotation={[Math.PI / 2, 0, 0]} material={glowMat} raycast={NOOP_CURTAIN_RAYCAST}>
        <planeGeometry args={[2.5, 1.9]} />
      </mesh>
    </group>
  );
});

// Interactive Sculpted Brass Bookend on populated shelves (click to toggle relaxed book lean vs upright!)
export const ShelfBookend = React.memo(function ShelfBookend({
  x,
  shelfRow,
  totalShelves,
  isRelaxedLean,
  isFestive = false,
  interactive = true,
  quality,
  onToggleLean
}: {
  x: number;
  shelfRow: number;
  totalShelves: number;
  isRelaxedLean: boolean;
  isFestive?: boolean;
  interactive?: boolean;
  quality?: QualityProfile;
  onToggleLean: (row: number) => void;
}) {
  const groupRef = useRef<THREE.Group>(null!);
  const nudgeRef = useRef(0);
  const useClearcoat = quality?.usePhysicalClearcoat ?? false;
  const shadowsEnabled = quality?.shadowsEnabled ?? true;

  const brassMat = useMemo(
    () =>
      useClearcoat
        ? new THREE.MeshPhysicalMaterial({
            color: '#b4946c',
            metalness: 0.86,
            roughness: 0.26,
            clearcoat: 0.22
          })
        : new THREE.MeshStandardMaterial({
            color: '#b4946c',
            metalness: 0.86,
            roughness: 0.24
          }),
    [useClearcoat]
  );

  const baseMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#1e1915',
        roughness: 0.55,
        metalness: 0.12
      }),
    []
  );

  useEffect(() => {
    return () => {
      brassMat.dispose();
      baseMat.dispose();
    };
  }, [brassMat, baseMat]);

  const shelfTopY = (shelfRow - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 + SHELF_THICKNESS / 2;

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    const dt = Math.min(delta, 0.05);
    nudgeRef.current = THREE.MathUtils.lerp(nudgeRef.current, 0, dt * 10);
    const targetX = x + (isRelaxedLean ? 0.13 : 0.05) + nudgeRef.current * 0.06;
    groupRef.current.position.x = THREE.MathUtils.lerp(groupRef.current.position.x, targetX, dt * 9);
    groupRef.current.position.y = shelfTopY;
  });

  return (
    <group
      ref={groupRef}
      userData={{ isSpotlightBg: true }}
      position={[x + 0.05, shelfTopY, 0.04]}
      onPointerOver={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        if (!interactive) return;
        document.body.style.cursor = 'default';
      }}
      onPointerDown={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        nudgeRef.current = 1.0;
        audioManager.playSpineTick();
        onToggleLean(shelfRow);
      }}
    >
      {isFestive ? (
        <BronzeChristmasTreeBookend
          baseMat={baseMat}
          useClearcoat={useClearcoat}
          shadowsEnabled={shadowsEnabled}
        />
      ) : (
        <>
          {/* Stone Base Plinth */}
          <mesh position={[0.14, 0.035, 0]} material={baseMat} castShadow={shadowsEnabled} receiveShadow={shadowsEnabled}>
            <boxGeometry args={[0.32, 0.07, 1.15]} />
          </mesh>
          {/* Vertical Brass Fin */}
          <mesh position={[0.015, 0.48, 0]} material={brassMat} castShadow={shadowsEnabled} receiveShadow={shadowsEnabled}>
            <boxGeometry args={[0.042, 0.92, 0.95]} />
          </mesh>
          {/* Decorative Brass Arch Sphere */}
          <mesh position={[0.17, 0.23, 0]} material={brassMat} castShadow={shadowsEnabled}>
            <sphereGeometry args={[0.16, 16, 16]} />
          </mesh>
        </>
      )}
    </group>
  );
});

export const NeutralLibraryLightingRig = React.memo(function NeutralLibraryLightingRig({
  totalShelves,
  isSelected,
  isPickingPosition = false,
  disableLampInteraction = false,
  isMobile,
  lampMood,
  studyDimmed = false,
  lampPullSignal = 0,
  directChainInputRef,
  quality,
  onLampPullPhaseChange,
  onToggleLampMood,
  themeProgressRef
}: {
  totalShelves: number;
  isSelected: boolean;
  isPickingPosition?: boolean;
  disableLampInteraction?: boolean;
  isMobile: boolean;
  lampMood: LampMood;
  studyDimmed?: boolean;
  lampPullSignal?: number;
  directChainInputRef?: React.MutableRefObject<DirectLampChainInput>;
  quality?: QualityProfile;
  onLampPullPhaseChange?: (phase: LampPullPhase) => void;
  onToggleLampMood: () => void;
  themeProgressRef: React.MutableRefObject<number>;
}) {
  const shadowsEnabled = quality?.shadowsEnabled ?? true;
  const shadowMapSize = quality?.shadowMapSize ?? (isMobile ? 1024 : 1536);
  const topCrownY = ((totalShelves - 1) / 2) * SHELF_HEIGHT_GAP + 1.65;
  const inspectionSpotRef = useRef<THREE.SpotLight>(null!);
  const ambientRef = useRef<THREE.AmbientLight>(null!);
  const hemiRef = useRef<THREE.HemisphereLight>(null!);
  const dirLightRef = useRef<THREE.DirectionalLight>(null!);
  const warmFillRef = useRef<THREE.DirectionalLight>(null!);
  const bounceRimRef = useRef<THREE.DirectionalLight>(null!);
  const centerLampPointRef = useRef<THREE.PointLight>(null!);
  const centerShadeHaloRef = useRef<THREE.Mesh>(null!);
  const liveAcornOffsetYRef = useRef<number>(LAMP_BASE_CORD_LEN);

  const brassMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#9c8468',
        metalness: 0.86,
        roughness: 0.26
      }),
    []
  );

  const puckRingMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#18130e',
        roughness: 0.45,
        metalness: 0.88,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      }),
    []
  );

  // Per-shelf-row puck materials so warm light cascades downward tier-by-tier during cinematic reveal
  const rowPuckBundles = useMemo(() => {
    const count = Math.max(1, totalShelves);
    const poolTex = getSharedLightPoolTexture();
    return Array.from({ length: count }, () => ({
      lensMat: new THREE.MeshBasicMaterial({
        color: '#fff7df',
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3
      }),
      glowMat: new THREE.MeshBasicMaterial({
        map: poolTex,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4
      })
    }));
  }, [totalShelves]);

  const centerLampBulbMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#fff6e3'
      }),
    []
  );

  const flankLampBulbMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#fff6e3'
      }),
    []
  );

  const centerShadeHaloMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: getSharedLightPoolTexture(),
        color: '#ffbe6a',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      }),
    []
  );

  const brassMatRef = useRef(brassMaterial);
  const rowPuckBundlesRef = useRef(rowPuckBundles);
  const centerBulbMatRef = useRef(centerLampBulbMaterial);
  const flankBulbMatRef = useRef(flankLampBulbMaterial);
  const centerShadeHaloMatRef = useRef(centerShadeHaloMaterial);

  useEffect(() => {
    rowPuckBundlesRef.current = rowPuckBundles;
    return () => {
      for (const b of rowPuckBundles) {
        b.lensMat.dispose();
        b.glowMat.dispose();
      }
    };
  }, [rowPuckBundles]);

  useEffect(() => {
    brassMatRef.current = brassMaterial;
    centerBulbMatRef.current = centerLampBulbMaterial;
    flankBulbMatRef.current = flankLampBulbMaterial;
    centerShadeHaloMatRef.current = centerShadeHaloMaterial;
    return () => {
      brassMaterial.dispose();
      puckRingMaterial.dispose();
      centerLampBulbMaterial.dispose();
      flankLampBulbMaterial.dispose();
      centerShadeHaloMaterial.dispose();
    };
  }, [
    brassMaterial,
    puckRingMaterial,
    centerLampBulbMaterial,
    flankLampBulbMaterial,
    centerShadeHaloMaterial
  ]);

  const inspectionTarget = useMemo(() => {
    const obj = new THREE.Object3D();
    obj.position.set(0, 0.45, 5.0);
    return obj;
  }, []);
  const inspectionTargetRef = useRef(inspectionTarget);
  const targetBulbScratch = useMemo(() => new THREE.Color(), []);
  const keyColorScratch = useMemo(() => new THREE.Color(), []);
  const wasStudyDimmedRef = useRef(studyDimmed);
  // 99 => steady-state normal study; 0..5 => 4-wave theatrical shelf illumination sequence!
  const cinemaElapsedRef = useRef(studyDimmed ? 0 : 99);
  const hasSnappedSteadyRigRef = useRef(false);

  useFrame(({ camera }, delta) => {
    const dt = Math.min(delta, 0.05);
    const p = themeProgressRef.current;

    if (studyDimmed) {
      cinemaElapsedRef.current = 0;
    } else {
      if (wasStudyDimmedRef.current) {
        cinemaElapsedRef.current = 0;
      }
      if (cinemaElapsedRef.current < 12) {
        cinemaElapsedRef.current += dt;
      }
    }
    wasStudyDimmedRef.current = studyDimmed;

    const ct = cinemaElapsedRef.current;
    const inCinema = studyDimmed || ct < 4.6;
    const snapFirstSteadyFrame = !inCinema && !hasSnappedSteadyRigRef.current;
    if (snapFirstSteadyFrame) {
      hasSnappedSteadyRigRef.current = true;
    }
    const lightLerpAlpha = snapFirstSteadyFrame
      ? 1
      : Math.min(1, dt * (studyDimmed ? 3.8 : inCinema ? 6.5 : 5.6));

    brassMatRef.current.color.lerpColors(DARK_BRASS, LIGHT_BRASS, p);

    const darkThemeFactor = Math.max(0, 1 - p * 1.35);
    // During close-up ignition, allow a warm tungsten flare even if replaying in Morning Oak mode
    const closeUpFlareAllowance =
      !studyDimmed && ct < 2.8
        ? Math.max(darkThemeFactor, 1 - smoothStepWindow(ct, 1.55, 1.25) * 0.92)
        : darkThemeFactor;

    // 4-Wave Cinematic Illumination Schedule:
    // Wave 1 (0.04s -> 1.22s): Hero center brass lamp filament warms ember -> amber -> tungsten + warm crown pool
    const wCenter = studyDimmed ? 0 : ct >= 4.6 ? 1 : smoothStepWindow(ct, 0.04, 1.18);
    // Wave 2 (0.82s -> 2.04s): Flanking left & right brass gallery lamps ignite
    const wFlank = studyDimmed ? 0 : ct >= 4.6 ? 1 : smoothStepWindow(ct, 0.82, 1.22);
    // Wave 4 (0.95s -> 3.75s): Architectural study key, fill & ambient golden swell from deep twilight (0.14 -> 1.0)
    const wRoom = studyDimmed ? 0 : ct >= 4.6 ? 1 : smoothStepWindow(ct, 0.95, 2.8);

    targetBulbScratch.set(
      lampMood === 'candle' ? '#ffcf87' : lampMood === 'bright' ? '#ffffff' : '#fff6e3'
    );

    setIncandescentFilamentColor(
      SCRATCH_COLOR,
      LAMP_OFF_COLOR,
      targetBulbScratch,
      wCenter * closeUpFlareAllowance
    );
    centerBulbMatRef.current.color.copy(SCRATCH_COLOR);

    setIncandescentFilamentColor(
      SCRATCH_COLOR,
      LAMP_OFF_COLOR,
      targetBulbScratch,
      wFlank * closeUpFlareAllowance
    );
    flankBulbMatRef.current.color.copy(SCRATCH_COLOR);

    // Warm volumetric halo & real 3D point-light pool under the hero center brass lamp shade
    if (centerShadeHaloRef.current) {
      const ignitionBloomBoost =
        !studyDimmed && ct < 2.5 ? Math.sin(Math.min(1, ct / 2.5) * Math.PI) * 0.34 : 0;
      const targetHaloOp =
        ((isSelected ? 0.06 : 0.28) + ignitionBloomBoost) * wCenter * closeUpFlareAllowance;
      centerShadeHaloMatRef.current.opacity = snapFirstSteadyFrame
        ? targetHaloOp
        : THREE.MathUtils.lerp(centerShadeHaloMatRef.current.opacity, targetHaloOp, dt * 7.5);
      centerShadeHaloRef.current.visible = centerShadeHaloMatRef.current.opacity > 0.006;
    }

    if (centerLampPointRef.current) {
      // IMPORTANT: Keep centerLampPointRef.visible ALWAYS true (intensity=0 when off) so Three.js
      // NEVER changes NUM_POINT_LIGHTS or recompiles PBR shaders on the main thread during pull/release!
      if (studyDimmed) {
        const isHeld = Boolean(directChainInputRef?.current.isHeld);
        const isArmed = Boolean(directChainInputRef?.current.armed);
        const prog = directChainInputRef?.current.progress ?? 0;
        const acornY = topCrownY + 0.59 - liveAcornOffsetYRef.current;
        centerLampPointRef.current.position.set(0.24, acornY, 2.33);
        centerLampPointRef.current.distance = 2.4;
        const targetAcornInt = isHeld ? (isArmed ? 1.25 : 0.85 + prog * 0.32) : 0.72;
        centerLampPointRef.current.intensity = THREE.MathUtils.lerp(
          centerLampPointRef.current.intensity,
          targetAcornInt,
          dt * 10
        );
      } else {
        centerLampPointRef.current.position.x = THREE.MathUtils.lerp(
          centerLampPointRef.current.position.x,
          0,
          dt * 8
        );
        centerLampPointRef.current.position.y = THREE.MathUtils.lerp(
          centerLampPointRef.current.position.y,
          topCrownY + 0.4,
          dt * 8
        );
        centerLampPointRef.current.position.z = THREE.MathUtils.lerp(
          centerLampPointRef.current.position.z,
          2.26,
          dt * 8
        );
        centerLampPointRef.current.distance = THREE.MathUtils.lerp(
          centerLampPointRef.current.distance,
          8.2,
          dt * 8
        );
        const closeUpPointBoost =
          ct < 3.4 ? (1 - smoothStepWindow(ct, 1.35, 2.05)) * 2.15 : 0;
        const targetPointInt =
          ((isSelected ? 0.12 : 0.52) + closeUpPointBoost) * wCenter * closeUpFlareAllowance;
        centerLampPointRef.current.intensity = snapFirstSteadyFrame
          ? targetPointInt
          : THREE.MathUtils.lerp(centerLampPointRef.current.intensity, targetPointInt, dt * 7.5);
      }
    }

    // Wave 3 (1.18s -> 3.25s): Under-shelf puck lights cascade downward row-by-row from top bay to bottom bay
    const moodGlowMult = lampMood === 'candle' ? 1.35 : lampMood === 'bright' ? 0.55 : 1.0;
    const baseMaxGlow = isSelected ? 0.12 : 0.38 * moodGlowMult;
    const bundles = rowPuckBundlesRef.current;
    const numRows = bundles.length;
    for (let rowIdx = 0; rowIdx < numRows; rowIdx++) {
      const fromTopIdx = numRows - 1 - rowIdx;
      const rowStart = 1.18 + fromTopIdx * 0.45;
      const wRow = studyDimmed ? 0 : ct >= 4.6 ? 1 : smoothStepWindow(ct, rowStart, 1.06);
      const rowFactor = wRow * darkThemeFactor;
      const bundle = bundles[rowIdx];

      setIncandescentFilamentColor(SCRATCH_COLOR, PUCK_OFF_COLOR, PUCK_ON_COLOR, rowFactor);
      bundle.lensMat.color.copy(SCRATCH_COLOR);

      const targetRowOp = baseMaxGlow * rowFactor;
      bundle.glowMat.opacity =
        inCinema || snapFirstSteadyFrame
          ? targetRowOp
          : THREE.MathUtils.lerp(bundle.glowMat.opacity, targetRowOp, lightLerpAlpha);
      bundle.glowMat.visible = bundle.glowMat.opacity > 0.004;
    }

    const dimMult = THREE.MathUtils.lerp(0.14, 1.0, wRoom);
    const moodAmbMult = lampMood === 'bright' ? 1.32 : lampMood === 'candle' ? 0.78 : 1.0;

    if (ambientRef.current) {
      ambientRef.current.color.lerpColors(DARK_AMB, LIGHT_AMB, p);
      const darkAmbInt = (isSelected ? 0.86 : 1.42) * moodAmbMult;
      const lightAmbInt = isSelected ? 1.18 : 1.38;
      const targetAmb = THREE.MathUtils.lerp(darkAmbInt, lightAmbInt, p) * dimMult;
      ambientRef.current.intensity = THREE.MathUtils.lerp(
        ambientRef.current.intensity,
        targetAmb,
        lightLerpAlpha
      );
    }

    if (hemiRef.current) {
      const targetHemi =
        THREE.MathUtils.lerp(
          (isSelected ? 0.56 : 1.05) * moodAmbMult,
          isSelected ? 0.66 : 0.96,
          p
        ) * dimMult;
      hemiRef.current.intensity = THREE.MathUtils.lerp(
        hemiRef.current.intensity,
        targetHemi,
        lightLerpAlpha
      );
    }

    if (dirLightRef.current) {
      const baseDarkColor = lampMood === 'candle' ? CANDLE_DIR : DARK_DIR;
      keyColorScratch.lerpColors(baseDarkColor, LIGHT_DIR, p);
      if (!studyDimmed && ct < 3.8) {
        // Warm golden candlelight wash during the reveal before settling to balanced gallery key light
        const warmWash = (1 - smoothStepWindow(ct, 1.3, 2.4)) * 0.72;
        keyColorScratch.lerp(CANDLE_DIR, warmWash);
      }
      dirLightRef.current.color.copy(keyColorScratch);

      const darkDirInt = isSelected
        ? 0.92
        : lampMood === 'bright'
        ? 2.85
        : lampMood === 'candle'
        ? 1.65
        : 2.35;
      // Bright warm directional sunlight hitting the front-left of the bookcase in Light Mode!
      const lightDirInt = isSelected ? 1.62 : 3.45;
      const targetDirInt = THREE.MathUtils.lerp(darkDirInt, lightDirInt, p) * dimMult;
      dirLightRef.current.intensity = THREE.MathUtils.lerp(
        dirLightRef.current.intensity,
        targetDirInt,
        lightLerpAlpha
      );
    }

    if (warmFillRef.current) {
      const fillMult = lampMood === 'candle' ? 1.45 : lampMood === 'bright' ? 1.15 : 1.0;
      const darkFill = (isSelected ? 0.45 : 1.35 * fillMult) * wRoom;
      // Warm sunlit daylight bounce from front-right so the right cabinet side wall & bookends glow cleanly in isometric view!
      const lightFill = (isSelected ? 0.42 : 0.96) * dimMult;
      const targetFill = THREE.MathUtils.lerp(darkFill, lightFill, p);
      warmFillRef.current.intensity = THREE.MathUtils.lerp(
        warmFillRef.current.intensity,
        targetFill,
        lightLerpAlpha
      );
    }

    if (bounceRimRef.current) {
      const targetRim = THREE.MathUtils.lerp(0.34, 0.52, p) * dimMult;
      bounceRimRef.current.intensity = THREE.MathUtils.lerp(
        bounceRimRef.current.intensity,
        targetRim,
        lightLerpAlpha
      );
    }

    if (inspectionSpotRef.current) {
      // Off-axis 38° museum gallery angle + soft low intensity so zero specular glare washes out book cover titles!
      inspectionTargetRef.current.position.set(0, 0.45, 5.0);
      inspectionTargetRef.current.updateMatrixWorld();

      inspectionSpotRef.current.position.set(
        camera.position.x - 2.6,
        camera.position.y + 2.4,
        camera.position.z - 0.6
      );

      inspectionSpotRef.current.color.lerpColors(INSP_DARK, INSP_LIGHT, p);
      const targetInt = isSelected ? THREE.MathUtils.lerp(2.1, 1.25, p) : 0.0;
      inspectionSpotRef.current.intensity = THREE.MathUtils.lerp(
        inspectionSpotRef.current.intensity,
        targetInt,
        dt * 8.0
      );
      if (inspectionSpotRef.current.intensity < 0.002 && !isSelected) {
        inspectionSpotRef.current.intensity = 0;
      }
    }
  });

  return (
    <>
      <primitive object={inspectionTarget} />

      <ambientLight ref={ambientRef} intensity={1.15} color="#b09c86" />
      <hemisphereLight ref={hemiRef} args={['#fff4dc', '#332217', 0.95]} />

      <BookcaseLamp
        position={[-4.2, topCrownY + 0.18, 1.82]}
        brassMaterial={brassMaterial}
        bulbMaterial={flankLampBulbMaterial}
        disableInteraction={isPickingPosition || studyDimmed || disableLampInteraction}
        onToggleLamp={onToggleLampMood}
      />
      <BookcaseLamp
        position={[0, topCrownY + 0.18, 1.82]}
        brassMaterial={brassMaterial}
        bulbMaterial={centerLampBulbMaterial}
        highlightPullChain={studyDimmed}
        disableInteraction={isPickingPosition || studyDimmed || disableLampInteraction}
        pullSignal={lampPullSignal}
        directChainInputRef={directChainInputRef}
        liveAcornOffsetYRef={liveAcornOffsetYRef}
        onPullPhaseChange={onLampPullPhaseChange}
        onToggleLamp={onToggleLampMood}
      />
      <BookcaseLamp
        position={[4.2, topCrownY + 0.18, 1.82]}
        brassMaterial={brassMaterial}
        bulbMaterial={flankLampBulbMaterial}
        disableInteraction={isPickingPosition || studyDimmed || disableLampInteraction}
        onToggleLamp={onToggleLampMood}
      />

      {/* Single Permanently-Visible Hero Lamp / Acorn Warm Point Light (zero NUM_POINT_LIGHTS shader recompiles!) */}
      <pointLight
        ref={centerLampPointRef}
        position={[0.24, topCrownY + 0.03, 2.33]}
        color="#ffc878"
        intensity={0}
        distance={8.2}
        decay={1.55}
      />
      <mesh
        ref={centerShadeHaloRef}
        position={[0, topCrownY + 0.48, 2.25]}
        raycast={NOOP_CURTAIN_RAYCAST}
        material={centerShadeHaloMaterial}
      >
        <planeGeometry args={[2.35, 1.35]} />
      </mesh>

      {/* Primary Key / Bright Warm Directional Sunlight hitting the shelf from the front, slightly to the left! */}
      <directionalLight
        ref={dirLightRef}
        position={[-3.8, 5.6, 11.4]}
        intensity={2.35}
        color="#fff8ed"
        castShadow={shadowsEnabled}
        shadow-mapSize-width={shadowMapSize}
        shadow-mapSize-height={shadowMapSize}
        shadow-camera-near={1.0}
        shadow-camera-far={44}
        shadow-camera-left={-11.5}
        shadow-camera-right={11.5}
        shadow-camera-top={10.5}
        shadow-camera-bottom={-11.0}
        shadow-bias={-0.00025}
        shadow-normalBias={0.015}
      />

      <directionalLight
        ref={warmFillRef}
        position={[5.4, 4.4, 7.6]}
        intensity={1.22}
        color="#ffebd0"
      />

      {/* Subtle architectural bounce rim from below-front so wood mouldings & spine edges separate crisply */}
      <directionalLight
        ref={bounceRimRef}
        position={[0, -3.5, 6.5]}
        intensity={0.34}
        color="#f5e1c8"
      />

      {Array.from({ length: totalShelves }).map((_, i) => {
        const sourceShelfY =
          i === totalShelves - 1
            ? topCrownY
            : (i + 1 - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25;
        const lampY = sourceShelfY - SHELF_THICKNESS / 2 - 0.008;
        const lampZ = 0.05;
        const rowBundle = rowPuckBundles[Math.min(i, rowPuckBundles.length - 1)];

        return (
          <group key={`shelf-pucks-${i}`}>
            <UnderShelfPuckVisual x={-4.4} y={lampY} z={lampZ} ringMat={puckRingMaterial} lensMat={rowBundle.lensMat} glowMat={rowBundle.glowMat} />
            <UnderShelfPuckVisual x={-1.5} y={lampY} z={lampZ} ringMat={puckRingMaterial} lensMat={rowBundle.lensMat} glowMat={rowBundle.glowMat} />
            <UnderShelfPuckVisual x={1.5} y={lampY} z={lampZ} ringMat={puckRingMaterial} lensMat={rowBundle.lensMat} glowMat={rowBundle.glowMat} />
            <UnderShelfPuckVisual x={4.4} y={lampY} z={lampZ} ringMat={puckRingMaterial} lensMat={rowBundle.lensMat} glowMat={rowBundle.glowMat} />
          </group>
        );
      })}

      <spotLight
        ref={inspectionSpotRef}
        target={inspectionTarget}
        intensity={0}
        angle={Math.PI / 2.4}
        penumbra={0.9}
        distance={20}
        decay={1.1}
        color="#fffaf0"
      />
    </>
  );
});

function renderBrassNameplateTexture(labelText: string): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 96;
  const ctx = cv.getContext('2d')!;

  // Warm brushed brass metallic gradient face
  const grad = ctx.createLinearGradient(0, 0, 512, 96);
  grad.addColorStop(0, '#c8a777');
  grad.addColorStop(0.35, '#dfc396');
  grad.addColorStop(0.55, '#b89462');
  grad.addColorStop(0.85, '#d7b889');
  grad.addColorStop(1, '#a98553');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 96);

  // Subtle horizontal hairline brush grain
  ctx.strokeStyle = 'rgba(255, 246, 224, 0.12)';
  ctx.lineWidth = 1;
  for (let y = 6; y < 90; y += 4) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Engraved inner chamfer border
  ctx.strokeStyle = 'rgba(54, 38, 20, 0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 10, 492, 76);
  ctx.strokeStyle = 'rgba(255, 245, 218, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(13, 13, 486, 70);

  // Brass corner mounting rivets
  const rivets: Array<[number, number]> = [
    [28, 48],
    [484, 48]
  ];
  for (const [rx, ry] of rivets) {
    ctx.beginPath();
    ctx.arc(rx, ry, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = '#7d5f37';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(rx - 1.2, ry - 1.2, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ecd3a8';
    ctx.fill();
  }

  const clean = (labelText || 'MAIN SHELF').trim().toUpperCase().slice(0, 24);
  const fontSize = clean.length > 17 ? 24 : clean.length > 13 ? 27 : 30;
  ctx.font = `700 ${fontSize}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Specular bottom-edge foil highlight + deep engraved bronze fill
  ctx.fillStyle = 'rgba(255, 248, 226, 0.62)';
  ctx.fillText(clean, 256, 50.5, 412);
  ctx.fillStyle = '#2d1e0f';
  ctx.fillText(clean, 256, 48.5, 412);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const ShelfBrassNameplate = React.memo(function ShelfBrassNameplate({
  y,
  z,
  title,
  highlighted = false
}: {
  y: number;
  z: number;
  title: string;
  highlighted?: boolean;
}) {
  const plateTex = useMemo(() => renderBrassNameplateTexture(title), [title]);
  const shimmerRef = useRef(0);
  const matRef = useRef<THREE.MeshStandardMaterial>(null!);

  useEffect(() => {
    shimmerRef.current = 1.0;
    return () => {
      plateTex.dispose();
    };
  }, [plateTex]);

  useFrame((state, delta) => {
    if (!matRef.current) return;
    const dt = Math.min(delta, 0.05);
    shimmerRef.current = THREE.MathUtils.lerp(shimmerRef.current, 0, dt * 4.5);
    const idlePulse = highlighted ? 0.16 + Math.sin(state.clock.elapsedTime * 3.0) * 0.08 : 0;
    matRef.current.emissiveIntensity = shimmerRef.current * 0.42 + idlePulse;
  });

  return (
    <mesh position={[0, y, z]} raycast={NOOP_CURTAIN_RAYCAST}>
      <boxGeometry args={[0.98, 0.16, 0.016]} />
      <meshStandardMaterial
        ref={matRef}
        map={plateTex}
        metalness={0.72}
        roughness={0.28}
        emissive="#ffd699"
        emissiveIntensity={0}
      />
    </mesh>
  );
});

const OnboardingShelfTargetAura = React.memo(function OnboardingShelfTargetAura({
  y
}: {
  y: number;
}) {
  const meshRef = useRef<THREE.Mesh>(null!);
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: getSharedLightPoolTexture(),
        color: '#ffd596',
        transparent: true,
        opacity: 0.35,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      }),
    []
  );

  useEffect(() => {
    return () => mat.dispose();
  }, [mat]);

  useFrame((state) => {
    if (!meshRef.current) return;
    const t = state.clock.elapsedTime;
    const m = meshRef.current.material as THREE.MeshBasicMaterial;
    m.opacity = 0.28 + Math.sin(t * 2.8) * 0.12;
    const s = 1 + Math.sin(t * 2.8) * 0.06;
    meshRef.current.scale.set(s, s, 1);
  });

  return (
    <mesh
      ref={meshRef}
      position={[0, y + 0.012, 0.18]}
      rotation={[-Math.PI / 2, 0, 0]}
      raycast={NOOP_CURTAIN_RAYCAST}
      material={mat}
    >
      <planeGeometry args={[2.1, 1.5]} />
    </mesh>
  );
});

export const ArchitecturalBookcase = React.memo(function ArchitecturalBookcase({
  shelfCount,
  shelfTitle = 'Main Shelf',
  onboardingStage = null,
  quality,
  themeProgressRef,
  envPaletteRef
}: {
  shelfCount: number;
  shelfTitle?: string;
  onboardingStage?: OnboardingCameraStage;
  quality?: QualityProfile;
  themeProgressRef: React.MutableRefObject<number>;
  envPaletteRef?: React.MutableRefObject<LiveEnvironmentPalette>;
}) {
  const assets = useMemo(() => getSharedWoodAssets(), []);
  const floorAssets = useMemo(() => getSharedFloorAssets(), []);
  const useClearcoat = quality?.usePhysicalClearcoat ?? false;
  const shadowsEnabled = quality?.shadowsEnabled ?? true;

  const woodMaterial = useMemo(() => {
    if (useClearcoat) {
      return new THREE.MeshPhysicalMaterial({
        color: DARK_WOOD_TINT.clone(),
        map: assets.woodMap,
        bumpMap: assets.woodBump,
        bumpScale: 0.028,
        roughnessMap: assets.woodRoughness,
        roughness: 0.39,
        metalness: 0.02,
        clearcoat: 0.16,
        clearcoatRoughness: 0.44
      });
    }
    return new THREE.MeshStandardMaterial({
      color: DARK_WOOD_TINT.clone(),
      map: assets.woodMap,
      bumpMap: assets.woodBump,
      bumpScale: 0.026,
      roughnessMap: assets.woodRoughness,
      roughness: 0.39,
      metalness: 0.03
    });
  }, [assets, useClearcoat]);

  const sideWoodMaterial = useMemo(() => {
    if (useClearcoat) {
      return new THREE.MeshPhysicalMaterial({
        color: DARK_WOOD_TINT.clone(),
        map: assets.sideWoodMap,
        bumpMap: assets.sideWoodBump,
        bumpScale: 0.028,
        roughnessMap: assets.sideWoodRoughness,
        roughness: 0.41,
        metalness: 0.02,
        clearcoat: 0.15,
        clearcoatRoughness: 0.45
      });
    }
    return new THREE.MeshStandardMaterial({
      color: DARK_WOOD_TINT.clone(),
      map: assets.sideWoodMap,
      bumpMap: assets.sideWoodBump,
      bumpScale: 0.026,
      roughnessMap: assets.sideWoodRoughness,
      roughness: 0.41,
      metalness: 0.03
    });
  }, [assets, useClearcoat]);

  const backMaterial = useMemo(() => {
    return new THREE.MeshStandardMaterial({
      color: DARK_BACK_TINT.clone(),
      map: assets.backMap,
      bumpMap: assets.backBump,
      bumpScale: 0.030,
      roughness: 0.64,
      metalness: 0.01
    });
  }, [assets]);

  const trimMaterial = useMemo(() => {
    if (useClearcoat) {
      return new THREE.MeshPhysicalMaterial({
        color: DARK_TRIM_ACCENT.clone(),
        map: assets.woodMap,
        bumpMap: assets.woodBump,
        bumpScale: 0.018,
        roughness: 0.32,
        metalness: 0.08,
        clearcoat: 0.22,
        clearcoatRoughness: 0.36
      });
    }
    return new THREE.MeshStandardMaterial({
      color: DARK_TRIM_ACCENT.clone(),
      map: assets.woodMap,
      bumpMap: assets.woodBump,
      bumpScale: 0.018,
      roughness: 0.30,
      metalness: 0.08
    });
  }, [assets, useClearcoat]);

  const bayAoMaterial = useMemo(() => {
    return new THREE.MeshBasicMaterial({
      map: assets.bayAoShadowMap,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
  }, [assets]);

  const floorMaterial = useMemo(() => {
    return new THREE.MeshStandardMaterial({
      map: floorAssets.floorMap,
      bumpMap: floorAssets.floorBump,
      bumpScale: 0.024,
      roughnessMap: floorAssets.floorRoughness,
      alphaMap: floorAssets.floorAlphaMask,
      transparent: true,
      roughness: 0.48,
      metalness: 0.02
    });
  }, [floorAssets]);

  const plinthShadowMaterial = useMemo(() => {
    return new THREE.MeshBasicMaterial({
      map: floorAssets.rectContactShadow,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
  }, [floorAssets]);

  const woodMatRef = useRef(woodMaterial);
  const sideWoodMatRef = useRef(sideWoodMaterial);
  const backMatRef = useRef(backMaterial);
  const trimMatRef = useRef(trimMaterial);
  const bayAoMatRef = useRef(bayAoMaterial);
  const floorMatRef = useRef(floorMaterial);
  const plinthShadowMatRef = useRef(plinthShadowMaterial);

  const lastAppliedThemeRef = useRef(-1);
  const lastAppliedPaletteVerRef = useRef(-1);

  const syncWoodThemeColors = useCallback(
    (p: number) => {
      const pal = envPaletteRef?.current;
      lastAppliedThemeRef.current = p;
      lastAppliedPaletteVerRef.current = pal ? pal.version : 0;
      woodMatRef.current.color.lerpColors(
        pal ? pal.darkWood : DARK_WOOD_TINT,
        pal ? pal.lightWood : LIGHT_WOOD_TINT,
        p
      );
      woodMatRef.current.roughness = THREE.MathUtils.lerp(0.39, 0.46, p);
      sideWoodMatRef.current.color.lerpColors(
        pal ? pal.darkWood : DARK_WOOD_TINT,
        pal ? pal.lightWood : LIGHT_WOOD_TINT,
        p
      );
      sideWoodMatRef.current.roughness = THREE.MathUtils.lerp(0.41, 0.48, p);
      backMatRef.current.color.lerpColors(
        pal ? pal.darkBack : DARK_BACK_TINT,
        pal ? pal.lightBack : LIGHT_BACK_TINT,
        p
      );
      trimMatRef.current.color.lerpColors(
        pal ? pal.darkTrim : DARK_TRIM_ACCENT,
        pal ? pal.lightTrim : LIGHT_TRIM_ACCENT,
        p
      );
      bayAoMatRef.current.opacity = THREE.MathUtils.lerp(0.74, 0.44, p);
      floorMatRef.current.color.lerpColors(DARK_FLOOR_TINT, LIGHT_FLOOR_TINT, p);
      plinthShadowMatRef.current.opacity = THREE.MathUtils.lerp(0.68, 0.34, p);
    },
    [envPaletteRef]
  );

  useLayoutEffect(() => {
    woodMatRef.current = woodMaterial;
    sideWoodMatRef.current = sideWoodMaterial;
    backMatRef.current = backMaterial;
    trimMatRef.current = trimMaterial;
    bayAoMatRef.current = bayAoMaterial;
    floorMatRef.current = floorMaterial;
    plinthShadowMatRef.current = plinthShadowMaterial;
    // Synchronously apply exact dark/light wood tint BEFORE the next WebGL frame renders whenever materials swap!
    syncWoodThemeColors(themeProgressRef.current);
    return () => {
      woodMaterial.dispose();
      sideWoodMaterial.dispose();
      backMaterial.dispose();
      trimMaterial.dispose();
      bayAoMaterial.dispose();
      floorMaterial.dispose();
      plinthShadowMaterial.dispose();
    };
  }, [
    woodMaterial,
    sideWoodMaterial,
    backMaterial,
    trimMaterial,
    bayAoMaterial,
    floorMaterial,
    plinthShadowMaterial,
    themeProgressRef,
    syncWoodThemeColors
  ]);

  useFrame(() => {
    const p = themeProgressRef.current;
    const palVer = envPaletteRef?.current.version ?? 0;
    if (
      Math.abs(p - lastAppliedThemeRef.current) < 0.0005 &&
      palVer === lastAppliedPaletteVerRef.current
    ) {
      return;
    }
    syncWoodThemeColors(p);
  });

  const topY = ((shelfCount - 1) / 2) * SHELF_HEIGHT_GAP + 1.65;
  const bottomY = -((shelfCount - 1) / 2) * SHELF_HEIGHT_GAP - 1.45;
  const midCaseY = (topY + bottomY) / 2;
  const exactCaseSpan = topY - bottomY;
  const floorY = bottomY - 0.22;

  return (
    <group userData={{ isSpotlightBg: true }}>
      {/* Compact Feathered Wide-Plank Hardwood Floor Halo cradling the bookcase base */}
      <mesh
        userData={{ isLibraryFloor: true }}
        position={[0, floorY, 0.36]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={floorMaterial}
        receiveShadow={shadowsEnabled}
        raycast={NOOP_CURTAIN_RAYCAST}
      >
        <planeGeometry args={[21.6, 8.8]} />
      </mesh>

      {/* Soft Ambient-Occlusion Contact Shadow anchoring the bookcase base plinth onto the floor */}
      <mesh
        position={[0, floorY + 0.014, 0.08]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={plinthShadowMaterial}
        raycast={NOOP_CURTAIN_RAYCAST}
      >
        <planeGeometry args={[SHELF_WIDTH + 1.6, SHELF_DEPTH + 1.3]} />
      </mesh>

      {Array.from({ length: shelfCount }).map((_, i) => {
        const y = (i - (shelfCount - 1) / 2) * SHELF_HEIGHT_GAP - 1.25;
        const ceilingY =
          i === shelfCount - 1
            ? topY - (SHELF_THICKNESS + 0.08) / 2
            : (i + 1 - (shelfCount - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 - SHELF_THICKNESS / 2;
        const floorBayY = y + SHELF_THICKNESS / 2;
        const bayH = Math.max(0.4, ceilingY - floorBayY);
        const bayMidY = (ceilingY + floorBayY) / 2;

        return (
          <React.Fragment key={i}>
            <group position={[0, y, 0]}>
              <mesh
                position={[0, 0, 0.0725]}
                material={woodMaterial}
                receiveShadow
                castShadow
                raycast={NOOP_CURTAIN_RAYCAST}
              >
                <boxGeometry args={[SHELF_WIDTH - 0.01, SHELF_THICKNESS, SHELF_DEPTH - 0.145]} />
              </mesh>
              <mesh
                position={[0, 0, SHELF_DEPTH / 2]}
                rotation={[0, 0, Math.PI / 2]}
                material={trimMaterial}
                castShadow
                receiveShadow
                raycast={NOOP_CURTAIN_RAYCAST}
              >
                <cylinderGeometry args={[SHELF_THICKNESS / 2, SHELF_THICKNESS / 2, SHELF_WIDTH - 0.01, 24]} />
              </mesh>
              <mesh
                position={[0, -SHELF_THICKNESS / 2 - 0.035, SHELF_DEPTH / 2 - 0.06]}
                material={trimMaterial}
                castShadow
                receiveShadow
                raycast={NOOP_CURTAIN_RAYCAST}
              >
                <boxGeometry args={[SHELF_WIDTH - 0.01, 0.07, 0.10]} />
              </mesh>
            </group>

            {/* Soft Recessed Ambient Occlusion inside each bookcase bay for natural cabinet depth */}
            <mesh
              position={[0, bayMidY, -SHELF_DEPTH / 2 + 0.162]}
              material={bayAoMaterial}
              raycast={NOOP_CURTAIN_RAYCAST}
            >
              <planeGeometry args={[SHELF_WIDTH - 0.02, bayH - 0.01]} />
            </mesh>
          </React.Fragment>
        );
      })}

      <group position={[0, topY, 0]}>
        <mesh position={[0, 0, 0]} material={woodMaterial} castShadow receiveShadow raycast={NOOP_CURTAIN_RAYCAST}>
          <boxGeometry args={[SHELF_WIDTH + 0.38, SHELF_THICKNESS + 0.08, SHELF_DEPTH + 0.14]} />
        </mesh>
        <mesh position={[0, 0.15, 0.04]} material={woodMaterial} castShadow receiveShadow raycast={NOOP_CURTAIN_RAYCAST}>
          <boxGeometry args={[SHELF_WIDTH + 0.52, 0.12, SHELF_DEPTH + 0.22]} />
        </mesh>
        <mesh position={[0, 0.24, 0.07]} material={woodMaterial} castShadow receiveShadow raycast={NOOP_CURTAIN_RAYCAST}>
          <boxGeometry args={[SHELF_WIDTH + 0.62, 0.08, SHELF_DEPTH + 0.28]} />
        </mesh>
      </group>

      <group position={[0, bottomY, 0]}>
        <mesh position={[0, 0, 0]} material={woodMaterial} receiveShadow castShadow raycast={NOOP_CURTAIN_RAYCAST}>
          <boxGeometry args={[SHELF_WIDTH + 0.36, 0.28, SHELF_DEPTH + 0.12]} />
        </mesh>
        <mesh position={[0, -0.16, 0.04]} material={woodMaterial} receiveShadow castShadow raycast={NOOP_CURTAIN_RAYCAST}>
          <boxGeometry args={[SHELF_WIDTH + 0.48, 0.12, SHELF_DEPTH + 0.2]} />
        </mesh>
      </group>

      {/* Self-contained left & right side walls with vertical wood grain trimmed cleanly between base plinth and top crown */}
      {[-1, 1].map((side) => {
        const xPos = side * (SHELF_WIDTH / 2 + SHELF_THICKNESS / 2);
        return (
          <group key={side} position={[xPos, midCaseY, 0]}>
            <mesh material={sideWoodMaterial} castShadow receiveShadow raycast={NOOP_CURTAIN_RAYCAST}>
              <boxGeometry args={[SHELF_THICKNESS, exactCaseSpan - 0.28, SHELF_DEPTH]} />
            </mesh>
            <mesh position={[0, 0, SHELF_DEPTH / 2 + 0.03]} material={trimMaterial} castShadow receiveShadow raycast={NOOP_CURTAIN_RAYCAST}>
              <boxGeometry args={[SHELF_THICKNESS + 0.08, exactCaseSpan - 0.26, 0.06]} />
            </mesh>
          </group>
        );
      })}

      {/* Interior backpanel covering ONLY the backside of the bookshelf (shaded smoothly via bayAoMaterial) */}
      <mesh position={[0, midCaseY, -SHELF_DEPTH / 2 + 0.07]} material={backMaterial} castShadow raycast={NOOP_CURTAIN_RAYCAST}>
        <boxGeometry args={[SHELF_WIDTH - 0.01, exactCaseSpan - 0.28, 0.14]} />
      </mesh>

      {/* Sculpted Brushed-Brass Engraved Shelf Nameplate on the Center Wooden Shelf Bullnose */}
      {(() => {
        const centerRow = Math.floor(shelfCount / 2);
        const centerShelfY = (centerRow - (shelfCount - 1) / 2) * SHELF_HEIGHT_GAP - 1.25;
        const centerFloorTopY = centerShelfY + SHELF_THICKNESS / 2;
        return (
          <>
            <ShelfBrassNameplate
              y={centerShelfY}
              z={SHELF_DEPTH / 2 + SHELF_THICKNESS / 2 + 0.012}
              title={shelfTitle}
              highlighted={onboardingStage === 'shelf-name'}
            />
            {(onboardingStage === 'first-book' || onboardingStage === 'second-book') && (
              <OnboardingShelfTargetAura y={centerFloorTopY} />
            )}
          </>
        );
      })()}
    </group>
  );
});

export function GlidedPlacementPlane({
  totalShelves,
  books,
  editingBook,
  isMobile,
  hoveredPlacement,
  onHoverSlot,
  onConfirmPlacement,
  onStartDrag,
  onEndDrag
}: {
  totalShelves: number;
  books: SavedBook[];
  editingBook: SavedBook;
  isMobile: boolean;
  hoveredPlacement: { row: number; slot: number } | null;
  onHoverSlot: (slot: { row: number; slot: number }) => void;
  onConfirmPlacement: (row: number, slot: number) => void;
  onStartDrag: () => void;
  onEndDrag: () => void;
}) {
  const isPointerDown = useRef(false);
  const latestSlotRef = useRef<{ row: number; slot: number } | null>(hoveredPlacement);
  const windowCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    latestSlotRef.current = hoveredPlacement;
  }, [hoveredPlacement]);

  useEffect(() => {
    return () => {
      windowCleanupRef.current?.();
    };
  }, []);

  const calculatePlacement = (point: THREE.Vector3) => {
    let closestRow = 0;
    let minRowDist = Infinity;
    for (let r = 0; r < totalShelves; r++) {
      const shelfTopY = (r - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 + SHELF_THICKNESS / 2;
      const dist = Math.abs(point.y - (shelfTopY + 1.15));
      if (dist < minRowDist) {
        minRowDist = dist;
        closestRow = r;
      }
    }

    const rowBooks = books
      .filter(b => (b.shelfRow ?? 0) === closestRow && b.id !== editingBook.id)
      .sort((a, b) => (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0));

    const thicknesses = rowBooks.map(b => getBookDimensions(b).thickness);
    const N = rowBooks.length;

    if (N === 0) {
      return { row: closestRow, slot: 0 };
    }

    const existingTotalW = thicknesses.reduce((s, t) => s + t, 0) + Math.max(0, N - 1) * BOOK_GAP;
    let curX = -existingTotalW / 2;
    let slot = N;
    for (let i = 0; i < N; i++) {
      const bookCenter = curX + thicknesses[i] / 2;
      if (point.x < bookCenter) {
        slot = i;
        break;
      }
      curX += thicknesses[i] + BOOK_GAP;
    }

    return { row: closestRow, slot };
  };

  return (
    <mesh
      position={[0, 0, 1.65]}
      onPointerDown={(e) => {
        e.stopPropagation();
        windowCleanupRef.current?.();
        isPointerDown.current = true;
        onStartDrag();
        if (e.point) {
          const res = calculatePlacement(e.point);
          latestSlotRef.current = res;
          onHoverSlot(res);
          if (!isMobile) {
            isPointerDown.current = false;
            onEndDrag();
            onConfirmPlacement(res.row, res.slot);
            return;
          }
        }

        // Guarantee touch release places the book cleanly even if the user lifts their finger near the
        // screen edge, over the held 3D book, or where iOS Safari dispatches pointercancel!
        const finishTouchDrag = (ev: PointerEvent) => {
          windowCleanupRef.current?.();
          if (!isPointerDown.current) return;
          isPointerDown.current = false;
          onEndDrag();

          // Ignore release if the user explicitly tapped a bottom placement dock button (mode switch or ✕ cancel)
          const targetEl = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
          if (targetEl?.closest?.('button')) {
            return;
          }

          const finalSlot = latestSlotRef.current;
          if (finalSlot) {
            onConfirmPlacement(finalSlot.row, finalSlot.slot);
          }
        };

        const cleanup = () => {
          window.removeEventListener('pointerup', finishTouchDrag);
          window.removeEventListener('pointercancel', finishTouchDrag);
          windowCleanupRef.current = null;
        };
        window.addEventListener('pointerup', finishTouchDrag, { passive: true });
        window.addEventListener('pointercancel', finishTouchDrag, { passive: true });
        windowCleanupRef.current = cleanup;
      }}
      onPointerMove={(e) => {
        if (e.point) {
          if (!isMobile || isPointerDown.current) {
            e.stopPropagation();
            const res = calculatePlacement(e.point);
            latestSlotRef.current = res;
            onHoverSlot(res);
          }
        }
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        windowCleanupRef.current?.();
        if (isMobile && isPointerDown.current) {
          isPointerDown.current = false;
          onEndDrag();
          const finalSlot = latestSlotRef.current ?? hoveredPlacement;
          if (finalSlot) {
            onConfirmPlacement(finalSlot.row, finalSlot.slot);
          }
          return;
        }
        isPointerDown.current = false;
        onEndDrag();
      }}
    >
      <planeGeometry args={[SHELF_WIDTH + 12, totalShelves * SHELF_HEIGHT_GAP + 12]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

export function GhostBookPreview({
  totalShelves,
  books,
  editingBook,
  hoveredPlacement
}: {
  totalShelves: number;
  books: SavedBook[];
  editingBook: SavedBook | null;
  hoveredPlacement: { row: number; slot: number } | null;
}) {
  const row = hoveredPlacement?.row ?? 0;
  const slot = hoveredPlacement?.slot ?? 0;

  const rowBooks = books
    .filter(b => (b.shelfRow ?? 0) === row && b.id !== editingBook?.id)
    .sort((a, b) => (a.shelfIndex ?? 0) - (b.shelfIndex ?? 0));

  const previewDim = editingBook
    ? getBookDimensions(editingBook)
    : { thickness: 0.35, height: 2.15, depth: 1.55 };

  const thicknesses = rowBooks.map(b => getBookDimensions(b).thickness);
  const totalW =
    thicknesses.reduce((sum, t) => sum + t, 0) +
    Math.max(0, rowBooks.length - 1) * BOOK_GAP +
    previewDim.thickness +
    (rowBooks.length > 0 ? BOOK_GAP : 0);

  let runX = -totalW / 2;
  let ghostX = 0;
  for (let i = 0; i <= rowBooks.length; i++) {
    if (i === slot) {
      ghostX = runX + previewDim.thickness / 2;
      break;
    }
    runX += thicknesses[i] + BOOK_GAP;
  }

  const shelfTopY = (row - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25 + SHELF_THICKNESS / 2;
  const ghostY = shelfTopY + previewDim.height / 2;

  return (
    <group position={[ghostX, ghostY, 0]}>
      <mesh>
        <boxGeometry args={[previewDim.thickness, previewDim.height, previewDim.depth]} />
        <meshBasicMaterial color="#f5efe6" transparent opacity={0.48} />
      </mesh>
    </group>
  );
}
