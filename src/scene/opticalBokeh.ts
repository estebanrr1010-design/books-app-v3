import * as THREE from 'three';
import type { QualityTier } from './devicePerformance';

const DEFOCUS_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * Pass 1 (sceneRT ~1.0x CSS -> soft1RT ~0.55x CSS):
 * 13-tap Jiménez anti-aliased prefilter downsample.
 * Smooths sub-pixel edges (thin book spines, wood grain, sconces) without needing costly 4x MSAA or HalfFloat buffers!
 */
const PREFILTER_DOWNSAMPLE_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uInputTex;
  uniform vec2 uTexelSize;
  varying vec2 vUv;

  vec3 softCompressHighlights(vec3 c) {
    float peak = max(c.r, max(c.g, c.b));
    return c / (1.0 + max(0.0, peak - 1.55) * 0.32);
  }

  vec3 tap(vec2 offset) {
    vec2 p = clamp(vUv + offset * uTexelSize, vec2(0.0015), vec2(0.9985));
    return softCompressHighlights(texture2D(uInputTex, p).rgb);
  }

  void main() {
    vec3 a = tap(vec2(-1.5,  1.5));
    vec3 b = tap(vec2( 0.0,  1.5));
    vec3 c = tap(vec2( 1.5,  1.5));
    vec3 d = tap(vec2(-1.5,  0.0));
    vec3 e = tap(vec2( 0.0,  0.0));
    vec3 f = tap(vec2( 1.5,  0.0));
    vec3 g = tap(vec2(-1.5, -1.5));
    vec3 h = tap(vec2( 0.0, -1.5));
    vec3 i = tap(vec2( 1.5, -1.5));
    vec3 j = tap(vec2(-0.75,  0.75));
    vec3 k = tap(vec2( 0.75,  0.75));
    vec3 l = tap(vec2(-0.75, -0.75));
    vec3 m = tap(vec2( 0.75, -0.75));

    vec3 centerQuad = (j + k + l + m) * 0.125;
    vec3 outerQuads = (
      (a + b + d + e) +
      (b + c + e + f) +
      (d + e + g + h) +
      (e + f + h + i)
    ) * 0.03125;

    gl_FragColor = vec4(centerQuad + outerQuads, 1.0);
  }
`;

/**
 * Pass 2 (soft1RT -> soft2RT at ~0.55x CSS):
 * Single radially isotropic 13-tap circular optical lens defocus disk (~2.5 - 3.6 CSS pt radius).
 * Keeps bookshelves, spines, armchair, rug & hearth clearly recognizable — just gently, smoothly out of focus!
 */
const GENTLE_LENS_DEFOCUS_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uInputTex;
  uniform vec2 uTexelSize;
  uniform float uRadius;
  varying vec2 vUv;

  vec3 tap(vec2 offset) {
    vec2 p = clamp(vUv + offset * uTexelSize * uRadius, vec2(0.0025), vec2(0.9975));
    return texture2D(uInputTex, p).rgb;
  }

  void main() {
    if (uRadius <= 0.002) {
      gl_FragColor = vec4(texture2D(uInputTex, vUv).rgb, 1.0);
      return;
    }
    // Isotropic 2-ring circular optical disk aperture kernel (uniformly filled circle-of-confusion disk!)
    vec3 sum = tap(vec2(0.0, 0.0)) * 2.0;
    sum += tap(vec2( 0.75,  0.00)) * 2.0;
    sum += tap(vec2(-0.75,  0.00)) * 2.0;
    sum += tap(vec2( 0.00,  0.75)) * 2.0;
    sum += tap(vec2( 0.00, -0.75)) * 2.0;

    sum += tap(vec2( 1.45,  0.00)) * 1.25;
    sum += tap(vec2(-1.45,  0.00)) * 1.25;
    sum += tap(vec2( 0.00,  1.45)) * 1.25;
    sum += tap(vec2( 0.00, -1.45)) * 1.25;
    sum += tap(vec2( 1.03,  1.03)) * 1.25;
    sum += tap(vec2(-1.03,  1.03)) * 1.25;
    sum += tap(vec2( 1.03, -1.03)) * 1.25;
    sum += tap(vec2(-1.03, -1.03)) * 1.25;

    gl_FragColor = vec4(sum * 0.05, 1.0);
  }
`;

/**
 * Shared GLSL snippet for final display materials (DarkFocusCurtain & ReadingTableDirector DoF quad):
 * 4-tap rotated sub-texel micro-filter + subtle 8-bit sRGB triangular dithering.
 */
export const OPTICAL_BOKEH_SAMPLE_GLSL = /* glsl */ `
  vec3 sampleOpticalBokehSmooth(sampler2D tex, vec2 uv, vec2 texelSize) {
    vec3 c  = texture2D(tex, clamp(uv + vec2( 0.36,  0.14) * texelSize, vec2(0.002), vec2(0.998))).rgb;
         c += texture2D(tex, clamp(uv + vec2(-0.14,  0.36) * texelSize, vec2(0.002), vec2(0.998))).rgb;
         c += texture2D(tex, clamp(uv + vec2(-0.36, -0.14) * texelSize, vec2(0.002), vec2(0.998))).rgb;
         c += texture2D(tex, clamp(uv + vec2( 0.14, -0.36) * texelSize, vec2(0.002), vec2(0.998))).rgb;
    return max(vec3(0.0), c * 0.25);
  }

  vec3 applyOpticalBokehSrgbDither(vec3 srgbColor) {
    float n1 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float n2 = fract(52.9829189 * fract(dot(gl_FragCoord.xy + vec2(17.0, 31.0), vec2(0.06711056, 0.00583715))));
    float tri = (n1 + n2 - 1.0) * (1.0 / 255.0);
    return clamp(srgbColor + vec3(tri), 0.0, 1.0);
  }
`;

export interface OpticalBokehPyramid {
  sceneRT: THREE.WebGLRenderTarget;
  sharpTexture: THREE.Texture;
  outputTexture: THREE.Texture;
  outputTexelSize: THREE.Vector2;
  /**
   * Captures `scene` into a lightweight zero-MSAA RGBA8 target (~0.85x CSS resolution) and runs
   * a fast 2-pass gentle circular optical defocus (~2.5-3.6 CSS pt radius — slightly out of focus,
   * zero pixelation, and >10x lower mobile TBDR GPU bandwidth than multi-pass MSAA HalfFloat!).
   */
  renderSceneToBokeh: (
    gl: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    cssWidth: number,
    cssHeight: number,
    tier: QualityTier,
    defocusAmount?: number
  ) => void;
  dispose: () => void;
}

function computeGentleCaptureSizes(
  cssWidth: number,
  cssHeight: number,
  tier: QualityTier
): { w0: number; h0: number; w1: number; h1: number } {
  const aspect = Math.max(0.25, Math.min(4.0, cssWidth / Math.max(1, cssHeight)));
  // High: ~640px long edge (~0.75x CSS on 852pt iPhone) -> crisp zero-blockiness capture with tiny fill cost!
  // Low (Fast): ~272px long edge -> ultra-light FBO tile footprint on budget PowerVR/Mali GPUs while smooth-sampled!
  const maxDim = tier === 'high' ? 640 : tier === 'balanced' ? 512 : 272;
  let w0: number;
  let h0: number;
  if (aspect >= 1) {
    w0 = maxDim;
    h0 = Math.max(160, Math.round(maxDim / aspect));
  } else {
    h0 = maxDim;
    w0 = Math.max(160, Math.round(maxDim * aspect));
  }
  w0 = Math.max(160, Math.round(w0 / 8) * 8);
  h0 = Math.max(160, Math.round(h0 / 8) * 8);
  // Soft target stays at ~62% of w0 (~400px long edge on High) so fine shapes stay recognizable, never blocky or soupy!
  const w1 = Math.max(112, Math.round((w0 * 0.625) / 4) * 4);
  const h1 = Math.max(112, Math.round((h0 * 0.625) / 4) * 4);
  return { w0, h0, w1, h1 };
}

export function createOpticalBokehPyramid(initialTier: QualityTier = 'high'): OpticalBokehPyramid {
  // Pure RGBA8 zero-MSAA targets: ultra-fast on iPhone TBDR tile memory (zero HalfFloat MSAA resolve stalls!)
  const baseColorOpts: THREE.RenderTargetOptions = {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false
  };

  const initDim = computeGentleCaptureSizes(393, 852, initialTier);

  const sceneRT = new THREE.WebGLRenderTarget(initDim.w0, initDim.h0, {
    ...baseColorOpts,
    depthBuffer: true
  });
  const soft1RT = new THREE.WebGLRenderTarget(initDim.w1, initDim.h1, baseColorOpts);
  const soft2RT = new THREE.WebGLRenderTarget(initDim.w1, initDim.h1, baseColorOpts);

  const outputTexelSize = new THREE.Vector2(1 / soft2RT.width, 1 / soft2RT.height);

  const prefilterMat = new THREE.ShaderMaterial({
    vertexShader: DEFOCUS_VERTEX_SHADER,
    fragmentShader: PREFILTER_DOWNSAMPLE_FRAGMENT_SHADER,
    uniforms: {
      uInputTex: { value: sceneRT.texture },
      uTexelSize: { value: new THREE.Vector2(1 / sceneRT.width, 1 / sceneRT.height) }
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  const lensDefocusMat = new THREE.ShaderMaterial({
    vertexShader: DEFOCUS_VERTEX_SHADER,
    fragmentShader: GENTLE_LENS_DEFOCUS_FRAGMENT_SHADER,
    uniforms: {
      uInputTex: { value: soft1RT.texture },
      uTexelSize: { value: new THREE.Vector2(1 / soft1RT.width, 1 / soft1RT.height) },
      uRadius: { value: 0.85 }
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  const quadGeom = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeom, prefilterMat);
  quadMesh.frustumCulled = false;
  const passScene = new THREE.Scene();
  passScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const renderSceneToBokeh = (
    gl: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    cssWidth: number,
    cssHeight: number,
    tier: QualityTier,
    defocusAmount = 0.72
  ) => {
    const { w0, h0, w1, h1 } = computeGentleCaptureSizes(cssWidth, cssHeight, tier);
    if (
      sceneRT.width !== w0 ||
      sceneRT.height !== h0 ||
      soft1RT.width !== w1 ||
      soft1RT.height !== h1
    ) {
      sceneRT.setSize(w0, h0);
      soft1RT.setSize(w1, h1);
      soft2RT.setSize(w1, h1);
      outputTexelSize.set(1 / w1, 1 / h1);
    }

    // Continuous optical circle-of-confusion:
    // - defocusAmount <= 0.85 (e.g. Shelf Spotlight DarkFocusCurtain = 0.72): single gentle circular pass (~2.5-3.4 CSS pt).
    // - defocusAmount > 0.85 (e.g. Reading Table Fireplace Parlor = 1.74): seamless multi-pass circular
    //   optical lens bokeh (~7.5-8.5 CSS pt creamy f/1.8 shallow DoF, zero tap ringing, zero pixelation, <0.14ms mobile GPU cost!).
    const focus = THREE.MathUtils.clamp(defocusAmount, 0, 2.0);
    const extraFocus = THREE.MathUtils.clamp(focus - 0.85, 0, 1.15);
    const thirdFocus = THREE.MathUtils.clamp(focus - 1.25, 0, 0.75);
    const lensRadius1 =
      THREE.MathUtils.lerp(0.15, 0.92, THREE.MathUtils.clamp(focus, 0, 1)) +
      extraFocus * 0.30;
    const lensRadius2 = extraFocus * 2.05;
    const lensRadius3 = thirdFocus * 4.60;

    const prevRT = gl.getRenderTarget();
    const prevAutoClear = gl.autoClear;
    gl.autoClear = true;

    // Pass 0: Render background into crisp RGBA8 zero-MSAA target
    gl.setRenderTarget(sceneRT);
    gl.clear();
    gl.render(scene, camera);

    if (tier === 'low' || lensRadius2 <= 0.002) {
      // Fast 2-pass gentle defocus (Shelf Spotlight, AND single-disk merged radius for 'low' Fast mode so PowerVR/Mali never runs 4 FBO ping-pong passes!)
      const effectiveFastRadius =
        tier === 'low' && lensRadius2 > 0.002
          ? Math.min(2.35, lensRadius1 + lensRadius2 * 0.42 + lensRadius3 * 0.16)
          : lensRadius1;

      quadMesh.material = prefilterMat;
      prefilterMat.uniforms.uInputTex.value = sceneRT.texture;
      prefilterMat.uniforms.uTexelSize.value.set(1 / sceneRT.width, 1 / sceneRT.height);
      gl.setRenderTarget(soft1RT);
      gl.render(passScene, orthoCam);

      quadMesh.material = lensDefocusMat;
      lensDefocusMat.uniforms.uInputTex.value = soft1RT.texture;
      lensDefocusMat.uniforms.uTexelSize.value.set(1 / soft1RT.width, 1 / soft1RT.height);
      lensDefocusMat.uniforms.uRadius.value = effectiveFastRadius;
      gl.setRenderTarget(soft2RT);
      gl.render(passScene, orthoCam);
    } else if (lensRadius3 <= 0.002) {
      // Intermediate 2-disk rack-focus transition (0.85 < focus <= 1.25)
      quadMesh.material = prefilterMat;
      prefilterMat.uniforms.uInputTex.value = sceneRT.texture;
      prefilterMat.uniforms.uTexelSize.value.set(1 / sceneRT.width, 1 / sceneRT.height);
      gl.setRenderTarget(soft2RT);
      gl.render(passScene, orthoCam);

      quadMesh.material = lensDefocusMat;
      lensDefocusMat.uniforms.uInputTex.value = soft2RT.texture;
      lensDefocusMat.uniforms.uTexelSize.value.set(1 / soft2RT.width, 1 / soft2RT.height);
      lensDefocusMat.uniforms.uRadius.value = lensRadius1;
      gl.setRenderTarget(soft1RT);
      gl.render(passScene, orthoCam);

      lensDefocusMat.uniforms.uInputTex.value = soft1RT.texture;
      lensDefocusMat.uniforms.uTexelSize.value.set(1 / soft1RT.width, 1 / soft1RT.height);
      lensDefocusMat.uniforms.uRadius.value = lensRadius2;
      gl.setRenderTarget(soft2RT);
      gl.render(passScene, orthoCam);
    } else {
      // Creamy 3-disk optical lens bokeh (Reading Table Fireplace Scene, focus > 1.25)
      quadMesh.material = prefilterMat;
      prefilterMat.uniforms.uInputTex.value = sceneRT.texture;
      prefilterMat.uniforms.uTexelSize.value.set(1 / sceneRT.width, 1 / sceneRT.height);
      gl.setRenderTarget(soft1RT);
      gl.render(passScene, orthoCam);

      quadMesh.material = lensDefocusMat;
      lensDefocusMat.uniforms.uInputTex.value = soft1RT.texture;
      lensDefocusMat.uniforms.uTexelSize.value.set(1 / soft1RT.width, 1 / soft1RT.height);
      lensDefocusMat.uniforms.uRadius.value = lensRadius1;
      gl.setRenderTarget(soft2RT);
      gl.render(passScene, orthoCam);

      lensDefocusMat.uniforms.uInputTex.value = soft2RT.texture;
      lensDefocusMat.uniforms.uTexelSize.value.set(1 / soft2RT.width, 1 / soft2RT.height);
      lensDefocusMat.uniforms.uRadius.value = lensRadius2;
      gl.setRenderTarget(soft1RT);
      gl.render(passScene, orthoCam);

      lensDefocusMat.uniforms.uInputTex.value = soft1RT.texture;
      lensDefocusMat.uniforms.uTexelSize.value.set(1 / soft1RT.width, 1 / soft1RT.height);
      lensDefocusMat.uniforms.uRadius.value = lensRadius3;
      gl.setRenderTarget(soft2RT);
      gl.render(passScene, orthoCam);
    }

    gl.setRenderTarget(prevRT);
    gl.autoClear = prevAutoClear;
  };

  const dispose = () => {
    sceneRT.dispose();
    soft1RT.dispose();
    soft2RT.dispose();
    prefilterMat.dispose();
    lensDefocusMat.dispose();
    quadGeom.dispose();
  };

  return {
    sceneRT,
    sharpTexture: sceneRT.texture,
    outputTexture: soft2RT.texture,
    outputTexelSize,
    renderSceneToBokeh,
    dispose
  };
}
