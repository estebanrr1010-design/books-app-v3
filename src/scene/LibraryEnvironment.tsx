import React, { useRef, useEffect, useLayoutEffect, useMemo } from 'react';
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

export type LampMood = 'warm' | 'bright' | 'candle';
export type OnboardingCameraStage =
  | 'homescreen'
  | 'lamp-unlit'
  | 'lamp-lit'
  | 'shelf-name'
  | 'first-book'
  | 'second-book'
  | 'browse-tour'
  | 'ready'
  | null;

// Warm obsidian / espresso dark palette (zero blue hues!) & warm oatmeal/limestone light palette (less stark white!)
const DARK_BG = new THREE.Color('#0e0b09');
const LIGHT_BG = new THREE.Color('#e3d8c7');
const SCRATCH_COLOR = new THREE.Color();

const DARK_CURTAIN = new THREE.Color('#0e0b09');
const LIGHT_CURTAIN = new THREE.Color('#dcd0be');

const DARK_BRASS = new THREE.Color('#a68b6b');
const LIGHT_BRASS = new THREE.Color('#9e8260');

const DARK_AMB = new THREE.Color('#b09c86');
const LIGHT_AMB = new THREE.Color('#f7ebd9');

const DARK_DIR = new THREE.Color('#fff8ed');
const LIGHT_DIR = new THREE.Color('#fff1da');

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

const LAMP_OFF_COLOR = new THREE.Color('#473d34');
const PUCK_OFF_COLOR = new THREE.Color('#2c241d');
const PUCK_ON_COLOR = new THREE.Color('#fff7df');

const VEC_ZERO = new THREE.Vector3(0, 0, 0);
const SCRATCH_VEC_A = new THREE.Vector3();
const SCRATCH_VEC_B = new THREE.Vector3();
const SCRATCH_VEC_C = new THREE.Vector3();
const SCRATCH_VEC_D = new THREE.Vector3();

export const SceneThemeController = React.memo(function SceneThemeController({
  theme,
  themeProgressRef,
  shadowActivityKey,
  shadowsEnabled = true
}: {
  theme: 'dark' | 'light';
  themeProgressRef: React.MutableRefObject<number>;
  shadowActivityKey?: string;
  shadowsEnabled?: boolean;
}) {
  const { gl } = useThree();
  const envTex = useMemo(() => getLibraryPMREMEnvironment(gl), [gl]);
  const shadowWarmFramesRef = useRef(8);
  const prevActivityKeyRef = useRef<string | undefined>(undefined);
  const prevShadowsEnabledRef = useRef<boolean | undefined>(undefined);

  useFrame((state, delta) => {
    if (state.scene.environment !== envTex) {
      state.scene.environment = envTex;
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
    const prevThemeP = themeProgressRef.current;
    themeProgressRef.current = THREE.MathUtils.damp(themeProgressRef.current, target, 4.5, dt);

    if (shadowsEnabled && Math.abs(themeProgressRef.current - prevThemeP) > 0.004) {
      shadowWarmFramesRef.current = Math.max(shadowWarmFramesRef.current, 2);
    }

    if (shadowsEnabled && shadowWarmFramesRef.current > 0) {
      shadowWarmFramesRef.current -= 1;
      state.gl.shadowMap.needsUpdate = true;
    }

    SCRATCH_COLOR.lerpColors(DARK_BG, LIGHT_BG, themeProgressRef.current);
    state.gl.setClearColor(SCRATCH_COLOR);
    state.scene.environmentIntensity = THREE.MathUtils.lerp(0.76, 0.78, themeProgressRef.current);
  });

  return null;
});

const DEFINITIVE_SCROLLER_SCALE = 1.08;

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
    if (Math.abs(perspCam.fov - 45) > 0.04) {
      perspCam.fov = 45;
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
      if (!wasOnboardingRef.current) {
        wasOnboardingRef.current = true;
        onboardingCamVelRef.current.set(0, 0, 0);
        onboardingLookVelRef.current.set(0, 0, 0);
        if (controlsRef.current) {
          onboardingLookTargetRef.current.copy(controlsRef.current.target);
        } else {
          onboardingLookTargetRef.current.set(0, 0, 0);
        }
      }
      onboardingElapsedRef.current += dt;
      const t = onboardingElapsedRef.current;

      const topCrownY = ((totalShelves - 1) / 2) * SHELF_HEIGHT_GAP + 1.65;
      const centerRow = Math.floor(totalShelves / 2);
      const centerShelfY = (centerRow - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25;

      let camX = 0;
      let camY = 0.15;
      let camZ = 9.8;
      let lookX = 0;
      let lookY = 0;
      let lookZ = 0;
      let omega = 1.75;

      if (onboardingStage === 'homescreen') {
        camX = -1.65 + Math.sin(t * 0.28) * 0.24;
        camY = -0.22 + Math.cos(t * 0.22) * 0.08;
        camZ = isMobile ? 9.8 : 9.1;
        lookX = 0.16;
        lookY = 0.26;
        lookZ = 0;
        omega = 1.6;
      } else if (onboardingStage === 'lamp-unlit') {
        // Intimate unhurried close-up framing the overhanging 3D brass lamp & swaying acorn chain with pulling room below
        camX = 0.28 + Math.sin(t * 0.34) * 0.035;
        camY = topCrownY + (isMobile ? 0.06 : 0.16);
        camZ = isMobile ? 4.48 : 3.92;
        lookX = 0.22;
        lookY = topCrownY - (isMobile ? 0.04 : -0.06);
        lookZ = 1.43;
        omega = 1.82;
      } else if (onboardingStage === 'lamp-lit') {
        // Slow, cinematic crane pullback revealing the warm illuminated bookcase
        camX = Math.sin(t * 0.26) * 0.22;
        camY = -0.08;
        camZ = isMobile ? 10.35 : 9.4;
        lookX = 0;
        lookY = 0.16;
        lookZ = 0;
        omega = 1.52;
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
  themeProgressRef
}: {
  active: boolean;
  fastDismiss?: boolean;
  softDim?: boolean;
  quality?: QualityProfile;
  themeProgressRef: React.MutableRefObject<number>;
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
      CURTAIN_TINT_SCRATCH.lerpColors(DARK_CURTAIN, LIGHT_CURTAIN, tp);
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
    const camMoved =
      state.camera.position.distanceToSquared(lastCapturedCamPos.current) > 0.000015;
    const themeMoved = Math.abs(tp - lastCapturedTheme.current) > 0.003;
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
    CURTAIN_TINT_SCRATCH.lerpColors(DARK_CURTAIN, LIGHT_CURTAIN, tp);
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

// Interactive Brass Bookcase Lamp with 1:1 Physical Pull-Down Brass Acorn Chain
const BookcaseLamp = React.memo(function BookcaseLamp({
  position,
  brassMaterial,
  bulbMaterial,
  highlightPullChain = false,
  disableInteraction = false,
  pullSignal = 0,
  onToggleLamp
}: {
  position: [number, number, number];
  brassMaterial: THREE.MeshStandardMaterial;
  bulbMaterial: THREE.MeshBasicMaterial;
  highlightPullChain?: boolean;
  disableInteraction?: boolean;
  pullSignal?: number;
  onToggleLamp: () => void;
}) {
  const pullRef = useRef<THREE.Group>(null!);
  const cordMeshRef = useRef<THREE.Mesh>(null!);
  const acornGroupRef = useRef<THREE.Group>(null!);
  const haloMeshRef = useRef<THREE.Mesh>(null!);
  const pullHintMeshRef = useRef<THREE.Mesh>(null!);
  const pullDispRef = useRef(0);
  const pullVelRef = useRef(0);
  const dragDispRef = useRef(0);
  const isDraggingChainRef = useRef(false);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const lastSignalRef = useRef(pullSignal);

  const chainHaloMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: getSharedLightPoolTexture(),
        color: '#ffd18b',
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
      pullHintMat.dispose();
    };
  }, [chainHaloMat, pullHintMat]);

  useEffect(() => {
    if (pullSignal !== lastSignalRef.current) {
      lastSignalRef.current = pullSignal;
      pullDispRef.current = 0.08;
      pullVelRef.current = 1.45;
    }
  }, [pullSignal]);

  useFrame((state, delta) => {
    if (!pullRef.current) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;

    let totalDisp = 0;
    if (isDraggingChainRef.current) {
      pullDispRef.current = THREE.MathUtils.lerp(pullDispRef.current, 0, dt * 12);
      pullVelRef.current = 0;
      totalDisp = THREE.MathUtils.clamp(dragDispRef.current, -0.02, 0.26);
    } else {
      // Unhurried underdamped harmonic spring rebound on the brass acorn chain yank
      const accel = -132 * pullDispRef.current - 10.2 * pullVelRef.current;
      pullVelRef.current += accel * dt;
      pullDispRef.current += pullVelRef.current * dt;
      if (Math.abs(pullDispRef.current) < 0.0003 && Math.abs(pullVelRef.current) < 0.001) {
        pullDispRef.current = 0;
        pullVelRef.current = 0;
      }
      totalDisp = THREE.MathUtils.clamp(pullDispRef.current, -0.04, 0.24);
    }

    // Extend the brass chain smoothly out of the top shade socket without detaching!
    const cordLen = Math.max(0.32, 0.4 + totalDisp);
    if (cordMeshRef.current) {
      cordMeshRef.current.scale.y = cordLen / 0.4;
      cordMeshRef.current.position.y = -cordLen * 0.5;
    }
    if (acornGroupRef.current) {
      acornGroupRef.current.position.y = -cordLen;
    }

    // Gentle inviting pendulum sway while awaiting the user's pull (straightens taut when grabbed)
    const targetSway =
      highlightPullChain && !isDraggingChainRef.current ? Math.sin(t * 2.1) * 0.072 : 0;
    pullRef.current.rotation.z = THREE.MathUtils.lerp(
      pullRef.current.rotation.z,
      targetSway,
      dt * (isDraggingChainRef.current ? 16 : 6.5)
    );

    if (haloMeshRef.current) {
      const targetOpacity = highlightPullChain
        ? isDraggingChainRef.current
          ? 0.68
          : 0.44 + Math.sin(t * 2.6) * 0.16
        : 0;
      const mat = haloMeshRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = THREE.MathUtils.lerp(mat.opacity, targetOpacity, dt * 7);
      haloMeshRef.current.visible = mat.opacity > 0.01;
      const pulseScale = isDraggingChainRef.current ? 1.18 : 1 + Math.sin(t * 2.6) * 0.14;
      haloMeshRef.current.scale.set(pulseScale, pulseScale, 1);
    }

    if (pullHintMeshRef.current) {
      const showGuide = highlightPullChain && !isDraggingChainRef.current;
      const cycle = (t * 0.52) % 1;
      const strokeAlpha = showGuide ? Math.sin(cycle * Math.PI) * 0.46 : 0;
      const mat = pullHintMeshRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = THREE.MathUtils.lerp(mat.opacity, strokeAlpha, dt * 10);
      pullHintMeshRef.current.visible = mat.opacity > 0.01;
      pullHintMeshRef.current.position.y = -cordLen - 0.07 - cycle * 0.2;
    }
  });

  const triggerPull = (fromStretchDisp = 0.08) => {
    pullDispRef.current = fromStretchDisp;
    pullVelRef.current = fromStretchDisp > 0.1 ? -1.35 : 1.5;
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

        const startY = e.nativeEvent?.clientY ?? e.clientY ?? 0;
        let hasTripped = false;
        let hasHalfTicked = false;
        isDraggingChainRef.current = true;
        dragDispRef.current = 0.014;
        document.body.style.cursor = 'grabbing';

        if (highlightPullChain) {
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
          if (hasTripped) return;
          const dy = ev.clientY - startY;
          dragDispRef.current = THREE.MathUtils.clamp(dy / 160, -0.015, 0.25);

          if (dy >= 16 && !hasHalfTicked) {
            hasHalfTicked = true;
            audioManager.playSpineTick();
          }

          if (dy >= 32) {
            hasTripped = true;
            const stretched = Math.max(0.14, dragDispRef.current);
            isDraggingChainRef.current = false;
            dragDispRef.current = 0;
            cleanup();
            triggerPull(stretched);
          }
        };

        const onUp = () => {
          const stretched = dragDispRef.current;
          isDraggingChainRef.current = false;
          dragDispRef.current = 0;
          cleanup();
          if (hasTripped) return;

          if (!highlightPullChain) {
            // Normal post-onboarding study lamp toggle supports both quick tap and pull
            triggerPull(Math.max(0.06, stretched));
          } else {
            // During Act II onboarding, require a genuine downward pull — spring back playfully on a brief tap!
            pullDispRef.current = Math.max(0.04, stretched);
            pullVelRef.current = 0.65;
            audioManager.playSpineTick();
          }
        };

        window.addEventListener('pointermove', onMove, { passive: true });
        window.addEventListener('pointerup', onUp, { passive: true });
        window.addEventListener('pointercancel', onUp, { passive: true });
        activeDragCleanupRef.current = cleanup;
      }}
    >
      {/* Invisible generous hit-box centered around the brass shade & hanging acorn chain for effortless phone touch */}
      <mesh
        position={[0.24, -0.02, 0.34]}
        visible={false}
        raycast={disableInteraction ? NOOP_CURTAIN_RAYCAST : undefined}
      >
        <boxGeometry args={[1.55, 1.55, 1.45]} />
        <meshBasicMaterial />
      </mesh>
      <mesh position={[0, 0, -0.45]} material={brassMaterial}>
        <boxGeometry args={[0.2, 0.26, 0.12]} />
      </mesh>
      <mesh position={[0, 0.18, -0.2]} material={brassMaterial}>
        <cylinderGeometry args={[0.022, 0.022, 0.6, 12]} />
      </mesh>
      <mesh position={[0, 0.35, 0.16]} rotation={[Math.PI / 3.4, 0, 0]} material={brassMaterial}>
        <cylinderGeometry args={[0.022, 0.022, 0.5, 12]} />
      </mesh>
      <mesh position={[0, 0.44, 0.45]} rotation={[0, 0, Math.PI / 2]} material={brassMaterial}>
        <cylinderGeometry args={[0.105, 0.105, 0.95, 16, 1, false, 0, Math.PI]} />
      </mesh>
      <mesh position={[0, 0.38, 0.45]} material={bulbMaterial}>
        <boxGeometry args={[0.8, 0.04, 0.04]} />
      </mesh>
      {/* Tactile Brass Pull-Chain Acorn pivoted directly from the brass shade socket (z=0.45 -> world z=1.43, in front of cornice) */}
      <group ref={pullRef} position={[0.34, 0.41, 0.45]}>
        <mesh ref={cordMeshRef} position={[0, -0.2, 0]} material={brassMaterial}>
          <cylinderGeometry args={[0.006, 0.006, 0.4, 8]} />
        </mesh>
        <group ref={acornGroupRef} position={[0, -0.4, 0]}>
          <mesh>
            <sphereGeometry args={[0.041, 16, 16]} />
            <meshStandardMaterial
              color="#e5c48e"
              metalness={0.82}
              roughness={0.22}
              emissive="#ffcf86"
              emissiveIntensity={highlightPullChain ? 0.52 : 0}
            />
          </mesh>
          <mesh
            ref={haloMeshRef}
            position={[0, 0, 0.03]}
            visible={false}
            raycast={NOOP_CURTAIN_RAYCAST}
            material={chainHaloMat}
          >
            <planeGeometry args={[0.64, 0.64]} />
          </mesh>
        </group>
        {/* Subtle downward golden pull-stroke aura below the acorn while awaiting physical pull */}
        <mesh
          ref={pullHintMeshRef}
          position={[0, -0.54, 0.03]}
          visible={false}
          raycast={NOOP_CURTAIN_RAYCAST}
          material={pullHintMat}
        >
          <planeGeometry args={[0.16, 0.32]} />
        </mesh>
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
      <mesh rotation={[Math.PI / 2, 0, 0]} material={ringMat}>
        <ringGeometry args={[0.05, 0.082, 20]} />
      </mesh>
      <mesh position={[0, -0.002, 0]} rotation={[Math.PI / 2, 0, 0]} material={lensMat}>
        <circleGeometry args={[0.05, 20]} />
      </mesh>
      <mesh position={[0, -0.012, 0.08]} rotation={[Math.PI / 2, 0, 0]} material={glowMat}>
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
  isMobile,
  lampMood,
  studyDimmed = false,
  lampPullSignal = 0,
  quality,
  onToggleLampMood,
  themeProgressRef
}: {
  totalShelves: number;
  isSelected: boolean;
  isPickingPosition?: boolean;
  isMobile: boolean;
  lampMood: LampMood;
  studyDimmed?: boolean;
  lampPullSignal?: number;
  quality?: QualityProfile;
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
        side: THREE.DoubleSide
      }),
    []
  );

  const puckGlowMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: getSharedLightPoolTexture(),
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      }),
    []
  );

  const puckLensMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#fff7df'
      }),
    []
  );

  const lampBulbMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#fff6e3'
      }),
    []
  );

  const brassMatRef = useRef(brassMaterial);
  const puckGlowMatRef = useRef(puckGlowMaterial);
  const puckLensMatRef = useRef(puckLensMaterial);
  const lampBulbMatRef = useRef(lampBulbMaterial);

  useEffect(() => {
    brassMatRef.current = brassMaterial;
    puckGlowMatRef.current = puckGlowMaterial;
    puckLensMatRef.current = puckLensMaterial;
    lampBulbMatRef.current = lampBulbMaterial;
    return () => {
      brassMaterial.dispose();
      puckRingMaterial.dispose();
      puckGlowMaterial.dispose();
      puckLensMaterial.dispose();
      lampBulbMaterial.dispose();
    };
  }, [brassMaterial, puckRingMaterial, puckGlowMaterial, puckLensMaterial, lampBulbMaterial]);

  const inspectionTarget = useMemo(() => {
    const obj = new THREE.Object3D();
    obj.position.set(0, 0.45, 5.0);
    return obj;
  }, []);
  const inspectionTargetRef = useRef(inspectionTarget);
  const wasStudyDimmedRef = useRef(studyDimmed);
  const lampIgnitionBloomRef = useRef(0);

  useFrame(({ camera }, delta) => {
    const dt = Math.min(delta, 0.05);
    const p = themeProgressRef.current;

    if (wasStudyDimmedRef.current && !studyDimmed) {
      lampIgnitionBloomRef.current = 2.4;
    }
    wasStudyDimmedRef.current = studyDimmed;
    if (lampIgnitionBloomRef.current > 0) {
      lampIgnitionBloomRef.current = Math.max(0, lampIgnitionBloomRef.current - dt);
    }
    const lightLerpSpeed = studyDimmed ? 3.2 : lampIgnitionBloomRef.current > 0 ? 1.85 : 5.6;

    brassMatRef.current.color.lerpColors(DARK_BRASS, LIGHT_BRASS, p);

    // Turn ALL top shelf lamps & under-shelf puck lights completely OFF in Light Theme (p -> 1)
    // or while the first-launch onboarding study awaits the user's lamp switch (studyDimmed)!
    const dimMult = studyDimmed ? 0.24 : 1.0;
    const darkOnFactor = studyDimmed ? 0.0 : Math.max(0, 1 - p * 1.35);
    const moodGlowMult = lampMood === 'candle' ? 1.35 : lampMood === 'bright' ? 0.55 : 1.0;
    const targetGlowOpacity = (isSelected ? 0.12 : 0.38 * moodGlowMult) * darkOnFactor;
    puckGlowMatRef.current.opacity = THREE.MathUtils.lerp(
      puckGlowMatRef.current.opacity,
      targetGlowOpacity,
      dt * lightLerpSpeed
    );
    puckGlowMatRef.current.visible = puckGlowMatRef.current.opacity > 0.004;

    puckLensMatRef.current.color.lerpColors(PUCK_OFF_COLOR, PUCK_ON_COLOR, darkOnFactor);

    SCRATCH_COLOR.set(
      lampMood === 'candle' ? '#ffcf87' : lampMood === 'bright' ? '#ffffff' : '#fff6e3'
    );
    lampBulbMatRef.current.color.lerpColors(LAMP_OFF_COLOR, SCRATCH_COLOR, darkOnFactor);

    const moodAmbMult = lampMood === 'bright' ? 1.32 : lampMood === 'candle' ? 0.78 : 1.0;
    if (ambientRef.current) {
      ambientRef.current.color.lerpColors(DARK_AMB, LIGHT_AMB, p);
      const darkAmbInt = (isSelected ? 0.86 : 1.42) * moodAmbMult;
      const lightAmbInt = isSelected ? 1.15 : 1.24;
      const targetAmb = THREE.MathUtils.lerp(darkAmbInt, lightAmbInt, p) * dimMult;
      ambientRef.current.intensity = THREE.MathUtils.lerp(
        ambientRef.current.intensity,
        targetAmb,
        dt * lightLerpSpeed
      );
    }

    if (hemiRef.current) {
      const targetHemi =
        THREE.MathUtils.lerp(
          (isSelected ? 0.56 : 1.05) * moodAmbMult,
          isSelected ? 0.58 : 0.78,
          p
        ) * dimMult;
      hemiRef.current.intensity = THREE.MathUtils.lerp(
        hemiRef.current.intensity,
        targetHemi,
        dt * lightLerpSpeed
      );
    }

    if (dirLightRef.current) {
      const darkTargetColor = lampMood === 'candle' ? CANDLE_DIR : DARK_DIR;
      dirLightRef.current.color.lerpColors(darkTargetColor, LIGHT_DIR, p);
      const darkDirInt = isSelected
        ? 0.92
        : lampMood === 'bright'
        ? 2.85
        : lampMood === 'candle'
        ? 1.65
        : 2.35;
      const lightDirInt = isSelected ? 1.35 : 1.72;
      const targetDirInt = THREE.MathUtils.lerp(darkDirInt, lightDirInt, p) * dimMult;
      dirLightRef.current.intensity = THREE.MathUtils.lerp(
        dirLightRef.current.intensity,
        targetDirInt,
        dt * lightLerpSpeed
      );
    }

    if (warmFillRef.current) {
      const fillMult = lampMood === 'candle' ? 1.45 : lampMood === 'bright' ? 1.15 : 1.0;
      const targetFill = (isSelected ? 0.45 : 1.35 * fillMult) * darkOnFactor;
      warmFillRef.current.intensity = THREE.MathUtils.lerp(
        warmFillRef.current.intensity,
        targetFill,
        dt * lightLerpSpeed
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
      inspectionSpotRef.current.visible = inspectionSpotRef.current.intensity > 0.03;
    }
  });

  return (
    <>
      <primitive object={inspectionTarget} />

      <ambientLight ref={ambientRef} intensity={1.15} color="#b09c86" />
      <hemisphereLight ref={hemiRef} args={['#fff4dc', '#332217', 0.95]} />

      <BookcaseLamp
        position={[-4.2, topCrownY + 0.14, 0.98]}
        brassMaterial={brassMaterial}
        bulbMaterial={lampBulbMaterial}
        disableInteraction={isPickingPosition}
        onToggleLamp={onToggleLampMood}
      />
      <BookcaseLamp
        position={[0, topCrownY + 0.14, 0.98]}
        brassMaterial={brassMaterial}
        bulbMaterial={lampBulbMaterial}
        highlightPullChain={studyDimmed}
        disableInteraction={isPickingPosition}
        pullSignal={lampPullSignal}
        onToggleLamp={onToggleLampMood}
      />
      <BookcaseLamp
        position={[4.2, topCrownY + 0.14, 0.98]}
        brassMaterial={brassMaterial}
        bulbMaterial={lampBulbMaterial}
        disableInteraction={isPickingPosition}
        onToggleLamp={onToggleLampMood}
      />

      <directionalLight
        ref={dirLightRef}
        position={[3.4, 6.8, 8.2]}
        intensity={2.25}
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
        position={[-2.8, 4.6, 5.4]}
        intensity={1.22}
        color="#ffe3ba"
      />

      {/* Subtle architectural bounce rim from below-front so wood mouldings & spine edges separate crisply */}
      <directionalLight position={[0, -3.5, 6.5]} intensity={0.34} color="#f5e1c8" />

      {Array.from({ length: totalShelves }).map((_, i) => {
        const sourceShelfY =
          i === totalShelves - 1
            ? topCrownY
            : (i + 1 - (totalShelves - 1) / 2) * SHELF_HEIGHT_GAP - 1.25;
        const lampY = sourceShelfY - SHELF_THICKNESS / 2;
        const lampZ = 0.05;

        return (
          <group key={`shelf-pucks-${i}`}>
            <UnderShelfPuckVisual x={-4.4} y={lampY} z={lampZ} ringMat={puckRingMaterial} lensMat={puckLensMaterial} glowMat={puckGlowMaterial} />
            <UnderShelfPuckVisual x={-1.5} y={lampY} z={lampZ} ringMat={puckRingMaterial} lensMat={puckLensMaterial} glowMat={puckGlowMaterial} />
            <UnderShelfPuckVisual x={1.5} y={lampY} z={lampZ} ringMat={puckRingMaterial} lensMat={puckLensMaterial} glowMat={puckGlowMaterial} />
            <UnderShelfPuckVisual x={4.4} y={lampY} z={lampZ} ringMat={puckRingMaterial} lensMat={puckLensMaterial} glowMat={puckGlowMaterial} />
          </group>
        );
      })}

      <spotLight
        ref={inspectionSpotRef}
        target={inspectionTarget}
        intensity={0}
        visible={false}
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
    mat.opacity = 0.28 + Math.sin(t * 2.8) * 0.12;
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
  themeProgressRef
}: {
  shelfCount: number;
  shelfTitle?: string;
  onboardingStage?: OnboardingCameraStage;
  quality?: QualityProfile;
  themeProgressRef: React.MutableRefObject<number>;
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
      depthWrite: false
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
      depthWrite: false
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

  const syncWoodThemeColors = (p: number) => {
    lastAppliedThemeRef.current = p;
    woodMatRef.current.color.lerpColors(DARK_WOOD_TINT, LIGHT_WOOD_TINT, p);
    woodMatRef.current.roughness = THREE.MathUtils.lerp(0.39, 0.46, p);
    sideWoodMatRef.current.color.lerpColors(DARK_WOOD_TINT, LIGHT_WOOD_TINT, p);
    sideWoodMatRef.current.roughness = THREE.MathUtils.lerp(0.41, 0.48, p);
    backMatRef.current.color.lerpColors(DARK_BACK_TINT, LIGHT_BACK_TINT, p);
    trimMatRef.current.color.lerpColors(DARK_TRIM_ACCENT, LIGHT_TRIM_ACCENT, p);
    bayAoMatRef.current.opacity = THREE.MathUtils.lerp(0.74, 0.44, p);
    floorMatRef.current.color.lerpColors(DARK_FLOOR_TINT, LIGHT_FLOOR_TINT, p);
    plinthShadowMatRef.current.opacity = THREE.MathUtils.lerp(0.68, 0.34, p);
  };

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
    themeProgressRef
  ]);

  useFrame(() => {
    const p = themeProgressRef.current;
    if (Math.abs(p - lastAppliedThemeRef.current) < 0.0005) return;
    syncWoodThemeColors(p);
  });

  const topY = ((shelfCount - 1) / 2) * SHELF_HEIGHT_GAP + 1.65;
  const bottomY = -((shelfCount - 1) / 2) * SHELF_HEIGHT_GAP - 1.45;
  const midCaseY = (topY + bottomY) / 2;
  const exactCaseSpan = topY - bottomY;
  const floorY = bottomY - 0.22;

  return (
    <group userData={{ isSpotlightBg: true }}>
      {/* Single Grounded Wide-Plank Hardwood Floor spanning Bookcase, Reading Table, and Far Study Wall */}
      <mesh
        userData={{ isLibraryFloor: true }}
        position={[0, floorY, 11.4]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={floorMaterial}
        receiveShadow={shadowsEnabled}
      >
        <planeGeometry args={[64, 58]} />
      </mesh>

      {/* Soft Ambient-Occlusion Contact Shadow anchoring the bookcase base plinth onto the floor */}
      <mesh
        position={[0, floorY + 0.005, 0.12]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={plinthShadowMaterial}
      >
        <planeGeometry args={[SHELF_WIDTH + 2.2, SHELF_DEPTH + 1.6]} />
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
              <mesh material={woodMaterial} receiveShadow castShadow>
                <boxGeometry args={[SHELF_WIDTH, SHELF_THICKNESS, SHELF_DEPTH]} />
              </mesh>
              <mesh
                position={[0, 0, SHELF_DEPTH / 2]}
                rotation={[0, 0, Math.PI / 2]}
                material={trimMaterial}
                castShadow
                receiveShadow
              >
                <cylinderGeometry args={[SHELF_THICKNESS / 2, SHELF_THICKNESS / 2, SHELF_WIDTH, 24]} />
              </mesh>
              <mesh
                position={[0, -SHELF_THICKNESS / 2 - 0.035, SHELF_DEPTH / 2 - 0.06]}
                material={trimMaterial}
                castShadow
                receiveShadow
              >
                <boxGeometry args={[SHELF_WIDTH, 0.07, 0.10]} />
              </mesh>
            </group>

            {/* Soft Recessed Ambient Occlusion inside each bookcase bay for natural cabinet depth */}
            <mesh
              position={[0, bayMidY, -SHELF_DEPTH / 2 + 0.145]}
              material={bayAoMaterial}
            >
              <planeGeometry args={[SHELF_WIDTH, bayH]} />
            </mesh>
          </React.Fragment>
        );
      })}

      <group position={[0, topY, 0]}>
        <mesh position={[0, 0, 0]} material={woodMaterial} castShadow receiveShadow>
          <boxGeometry args={[SHELF_WIDTH + 0.38, SHELF_THICKNESS + 0.08, SHELF_DEPTH + 0.14]} />
        </mesh>
        <mesh position={[0, 0.15, 0.04]} material={woodMaterial} castShadow receiveShadow>
          <boxGeometry args={[SHELF_WIDTH + 0.52, 0.12, SHELF_DEPTH + 0.22]} />
        </mesh>
        <mesh position={[0, 0.24, 0.07]} material={woodMaterial} castShadow receiveShadow>
          <boxGeometry args={[SHELF_WIDTH + 0.62, 0.08, SHELF_DEPTH + 0.28]} />
        </mesh>
      </group>

      <group position={[0, bottomY, 0]}>
        <mesh position={[0, 0, 0]} material={woodMaterial} receiveShadow castShadow>
          <boxGeometry args={[SHELF_WIDTH + 0.36, 0.28, SHELF_DEPTH + 0.12]} />
        </mesh>
        <mesh position={[0, -0.16, 0.04]} material={woodMaterial} receiveShadow castShadow>
          <boxGeometry args={[SHELF_WIDTH + 0.48, 0.12, SHELF_DEPTH + 0.2]} />
        </mesh>
      </group>

      {/* Self-contained left & right side walls with vertical wood grain trimmed cleanly between base plinth and top crown */}
      {[-1, 1].map((side) => {
        const xPos = side * (SHELF_WIDTH / 2 + SHELF_THICKNESS / 2);
        return (
          <group key={side} position={[xPos, midCaseY, 0]}>
            <mesh material={sideWoodMaterial} castShadow receiveShadow>
              <boxGeometry args={[SHELF_THICKNESS, exactCaseSpan + 0.14, SHELF_DEPTH]} />
            </mesh>
            <mesh position={[0, 0, SHELF_DEPTH / 2 + 0.03]} material={trimMaterial} castShadow receiveShadow>
              <boxGeometry args={[SHELF_THICKNESS + 0.08, exactCaseSpan + 0.16, 0.06]} />
            </mesh>
          </group>
        );
      })}

      {/* Interior backpanel covering ONLY the backside of the bookshelf (shaded smoothly via bayAoMaterial) */}
      <mesh position={[0, midCaseY, -SHELF_DEPTH / 2 + 0.07]} material={backMaterial} castShadow>
        <boxGeometry args={[SHELF_WIDTH + 0.16, exactCaseSpan, 0.14]} />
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
              z={SHELF_DEPTH / 2 + SHELF_THICKNESS / 2 + 0.005}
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
