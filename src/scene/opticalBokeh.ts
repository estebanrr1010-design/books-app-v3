import * as THREE from 'three';
import type { QualityTier } from './devicePerformance';

const PYRAMID_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * Pass 1 (sceneRT -> down1RT):
 * 13-tap Jiménez anti-flicker downsample (5 overlapping 2x2 bilinear quads = 36 source texels).
 * Eliminates sub-pixel temporal crawl/shimmer on thin book spines, wood joints & fairy lights.
 */
const DOWNSAMPLE_PREFILTER_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uInputTex;
  uniform vec2 uTexelSize;
  varying vec2 vUv;

  vec3 softCompressHighlights(vec3 c) {
    float peak = max(c.r, max(c.g, c.b));
    return c / (1.0 + max(0.0, peak - 1.45) * 0.38);
  }

  vec3 tap(vec2 offset) {
    vec2 p = clamp(vUv + offset * uTexelSize, vec2(0.0015), vec2(0.9985));
    return softCompressHighlights(texture2D(uInputTex, p).rgb);
  }

  void main() {
    vec3 a = tap(vec2(-2.0,  2.0));
    vec3 b = tap(vec2( 0.0,  2.0));
    vec3 c = tap(vec2( 2.0,  2.0));
    vec3 d = tap(vec2(-2.0,  0.0));
    vec3 e = tap(vec2( 0.0,  0.0));
    vec3 f = tap(vec2( 2.0,  0.0));
    vec3 g = tap(vec2(-2.0, -2.0));
    vec3 h = tap(vec2( 0.0, -2.0));
    vec3 i = tap(vec2( 2.0, -2.0));
    vec3 j = tap(vec2(-1.0,  1.0));
    vec3 k = tap(vec2( 1.0,  1.0));
    vec3 l = tap(vec2(-1.0, -1.0));
    vec3 m = tap(vec2( 1.0, -1.0));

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
 * Passes 2, 3 & 4 (down1RT -> down2RT -> down3RT -> down4RT):
 * Radially isotropic 9-tap Gaussian-Kawase downsample (center*4 + 4 diagonals*2 + 4 cardinals*1) / 16
 * so point highlights bloom into round optical circles rather than boxy diamonds.
 */
const ISOTROPIC_KAWASE_DOWN_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uInputTex;
  uniform vec2 uTexelSize;
  uniform float uSpread;
  varying vec2 vUv;

  vec3 tap(vec2 offset) {
    vec2 p = clamp(vUv + offset * uTexelSize * uSpread, vec2(0.004), vec2(0.996));
    return texture2D(uInputTex, p).rgb;
  }

  void main() {
    vec3 sum = tap(vec2(0.0, 0.0)) * 4.0;
    sum += tap(vec2(-1.0, -1.0)) * 2.0;
    sum += tap(vec2( 1.0, -1.0)) * 2.0;
    sum += tap(vec2(-1.0,  1.0)) * 2.0;
    sum += tap(vec2( 1.0,  1.0)) * 2.0;
    sum += tap(vec2(-1.45,  0.0));
    sum += tap(vec2( 1.45,  0.0));
    sum += tap(vec2( 0.0, -1.45));
    sum += tap(vec2( 0.0,  1.45));
    gl_FragColor = vec4(sum * 0.0625, 1.0);
  }
`;

/**
 * Passes 5, 6 & 7 (Progressive Rack-Focus 3x3 Tent Upsample Cascade: down4 -> up3 -> up2 -> up1):
 * Three cascaded 9-tap 3x3 Tent Filters ([1,2,1; 2,4,2; 1,2,1] / 16) with progressive mip blending
 * continuously widen the true optical circle of confusion (0 -> ~30 CSS pt) with zero sharp-over-blur
 * haloing and zero piecewise-linear bilinear Mach bands or pixelation!
 */
const TENT_UPSAMPLE_BLEND_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uCoarseTex;
  uniform sampler2D uFineTex;
  uniform vec2 uCoarseTexelSize;
  uniform float uRadius;
  uniform float uCoarseWeight;
  varying vec2 vUv;

  vec3 tapCoarse(vec2 offset) {
    vec2 p = clamp(vUv + offset * uCoarseTexelSize * uRadius, vec2(0.004), vec2(0.996));
    return texture2D(uCoarseTex, p).rgb;
  }

  void main() {
    vec3 s = tapCoarse(vec2(0.0, 0.0)) * 4.0;
    s += tapCoarse(vec2(-1.0,  0.0)) * 2.0;
    s += tapCoarse(vec2( 1.0,  0.0)) * 2.0;
    s += tapCoarse(vec2( 0.0, -1.0)) * 2.0;
    s += tapCoarse(vec2( 0.0,  1.0)) * 2.0;
    s += tapCoarse(vec2(-1.0, -1.0));
    s += tapCoarse(vec2( 1.0, -1.0));
    s += tapCoarse(vec2(-1.0,  1.0));
    s += tapCoarse(vec2( 1.0,  1.0));
    vec3 upsampled = s * 0.0625;

    if (uCoarseWeight >= 0.999) {
      gl_FragColor = vec4(upsampled, 1.0);
    } else {
      vec3 fine = texture2D(uFineTex, vUv).rgb;
      gl_FragColor = vec4(mix(fine, upsampled, uCoarseWeight), 1.0);
    }
  }
`;

/**
 * Shared GLSL snippet for final display materials (DarkFocusCurtain & ReadingTableDirector DoF quad):
 * 4-tap rotated sub-texel micro-filter + 1/255 interleaved gradient noise dithering for zero OLED banding.
 */
export const OPTICAL_BOKEH_SAMPLE_GLSL = /* glsl */ `
  vec3 sampleOpticalBokehSmooth(sampler2D tex, vec2 uv, vec2 texelSize) {
    vec3 c  = texture2D(tex, clamp(uv + vec2( 0.38,  0.15) * texelSize, vec2(0.002), vec2(0.998))).rgb;
         c += texture2D(tex, clamp(uv + vec2(-0.15,  0.38) * texelSize, vec2(0.002), vec2(0.998))).rgb;
         c += texture2D(tex, clamp(uv + vec2(-0.38, -0.15) * texelSize, vec2(0.002), vec2(0.998))).rgb;
         c += texture2D(tex, clamp(uv + vec2( 0.15, -0.38) * texelSize, vec2(0.002), vec2(0.998))).rgb;
    return max(vec3(0.0), c * 0.25);
  }

  vec3 applyOpticalBokehSrgbDither(vec3 srgbColor) {
    float n1 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float n2 = fract(52.9829189 * fract(dot(gl_FragCoord.xy + vec2(17.0, 31.0), vec2(0.06711056, 0.00583715))));
    float tri = (n1 + n2 - 1.0) * (1.15 / 255.0);
    return clamp(srgbColor + vec3(tri), 0.0, 1.0);
  }
`;

export interface OpticalBokehPyramid {
  sceneRT: THREE.WebGLRenderTarget;
  sharpTexture: THREE.Texture;
  outputTexture: THREE.Texture;
  outputTexelSize: THREE.Vector2;
  /**
   * Captures `scene` into an anti-aliased half-res target and runs the 4-level downsample +
   * 3-level 3x3 Tent upsample pyramid.
   * @param defocusAmount 0..1 continuous optical circle-of-confusion radius (1.0 = deep creamy bokeh)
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

function smoothBand(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function computeAlignedCaptureSize(
  cssWidth: number,
  cssHeight: number,
  tier: QualityTier
): { w0: number; h0: number; samples: number } {
  const aspect = Math.max(0.25, Math.min(4.0, cssWidth / Math.max(1, cssHeight)));
  const maxDim = tier === 'high' ? 640 : tier === 'balanced' ? 512 : 384;
  let w0: number;
  let h0: number;
  if (aspect >= 1) {
    w0 = maxDim;
    h0 = Math.max(160, Math.round(maxDim / aspect));
  } else {
    h0 = maxDim;
    w0 = Math.max(160, Math.round(maxDim * aspect));
  }
  // Exact multiples of 16 so /2, /4, /8, /16 mip pyramid levels divide cleanly into exact integers!
  w0 = Math.max(160, Math.round(w0 / 16) * 16);
  h0 = Math.max(160, Math.round(h0 / 16) * 16);
  const samples = tier === 'high' ? 4 : tier === 'balanced' ? 2 : 0;
  return { w0, h0, samples };
}

export function createOpticalBokehPyramid(initialTier: QualityTier = 'high'): OpticalBokehPyramid {
  // Use 16-bit HalfFloatType across the linear HDR blur pyramid to eliminate 8-bit linear shadow banding
  // in deep espresso/burgundy gradients while preserving soft HDR specular bokeh highlights!
  let currentBufferType: THREE.TextureDataType = THREE.HalfFloatType;
  const baseColorOpts: THREE.RenderTargetOptions = {
    type: currentBufferType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false
  };

  const initDim = computeAlignedCaptureSize(393, 852, initialTier);

  const sceneRT = new THREE.WebGLRenderTarget(initDim.w0, initDim.h0, {
    ...baseColorOpts,
    depthBuffer: true,
    samples: initDim.samples
  });
  let currentSamples = initDim.samples;

  const down1RT = new THREE.WebGLRenderTarget(initDim.w0 / 2, initDim.h0 / 2, baseColorOpts);
  const down2RT = new THREE.WebGLRenderTarget(initDim.w0 / 4, initDim.h0 / 4, baseColorOpts);
  const down3RT = new THREE.WebGLRenderTarget(initDim.w0 / 8, initDim.h0 / 8, baseColorOpts);
  const down4RT = new THREE.WebGLRenderTarget(initDim.w0 / 16, initDim.h0 / 16, baseColorOpts);

  const up3RT = new THREE.WebGLRenderTarget(initDim.w0 / 8, initDim.h0 / 8, baseColorOpts);
  const up2RT = new THREE.WebGLRenderTarget(initDim.w0 / 4, initDim.h0 / 4, baseColorOpts);
  const up1RT = new THREE.WebGLRenderTarget(initDim.w0 / 2, initDim.h0 / 2, baseColorOpts);

  const outputTexelSize = new THREE.Vector2(1 / up1RT.width, 1 / up1RT.height);

  const prefilterMat = new THREE.ShaderMaterial({
    vertexShader: PYRAMID_VERTEX_SHADER,
    fragmentShader: DOWNSAMPLE_PREFILTER_FRAGMENT_SHADER,
    uniforms: {
      uInputTex: { value: sceneRT.texture },
      uTexelSize: { value: new THREE.Vector2(1 / sceneRT.width, 1 / sceneRT.height) }
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  const kawaseDownMat = new THREE.ShaderMaterial({
    vertexShader: PYRAMID_VERTEX_SHADER,
    fragmentShader: ISOTROPIC_KAWASE_DOWN_FRAGMENT_SHADER,
    uniforms: {
      uInputTex: { value: down1RT.texture },
      uTexelSize: { value: new THREE.Vector2(1 / down1RT.width, 1 / down1RT.height) },
      uSpread: { value: 1.2 }
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  const tentUpMat = new THREE.ShaderMaterial({
    vertexShader: PYRAMID_VERTEX_SHADER,
    fragmentShader: TENT_UPSAMPLE_BLEND_FRAGMENT_SHADER,
    uniforms: {
      uCoarseTex: { value: down4RT.texture },
      uFineTex: { value: down3RT.texture },
      uCoarseTexelSize: { value: new THREE.Vector2(1 / down4RT.width, 1 / down4RT.height) },
      uRadius: { value: 1.35 },
      uCoarseWeight: { value: 1.0 }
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
    defocusAmount = 1.0
  ) => {
    const { w0, h0, samples } = computeAlignedCaptureSize(cssWidth, cssHeight, tier);
    const maxSupportedSamples = gl.capabilities.isWebGL2 ? gl.capabilities.maxSamples : 0;
    const targetSamples = Math.min(samples, maxSupportedSamples);
    const supportsHalfFloatRT =
      gl.capabilities.isWebGL2 &&
      Boolean(
        gl.extensions.get('EXT_color_buffer_float') ||
          gl.extensions.get('EXT_color_buffer_half_float')
      );
    const targetType: THREE.TextureDataType = supportsHalfFloatRT
      ? THREE.HalfFloatType
      : THREE.UnsignedByteType;

    if (currentBufferType !== targetType) {
      currentBufferType = targetType;
      for (const rt of [sceneRT, down1RT, down2RT, down3RT, down4RT, up3RT, up2RT, up1RT]) {
        rt.texture.type = targetType;
        rt.dispose();
      }
    }

    if (sceneRT.width !== w0 || sceneRT.height !== h0 || currentSamples !== targetSamples) {
      currentSamples = targetSamples;
      sceneRT.samples = targetSamples;
      sceneRT.setSize(w0, h0);
      down1RT.setSize(w0 / 2, h0 / 2);
      down2RT.setSize(w0 / 4, h0 / 4);
      down3RT.setSize(w0 / 8, h0 / 8);
      down4RT.setSize(w0 / 16, h0 / 16);
      up3RT.setSize(w0 / 8, h0 / 8);
      up2RT.setSize(w0 / 4, h0 / 4);
      up1RT.setSize(w0 / 2, h0 / 2);
      outputTexelSize.set(1 / up1RT.width, 1 / up1RT.height);
    }

    const focus = THREE.MathUtils.clamp(defocusAmount, 0, 1.35);
    const focus01 = THREE.MathUtils.clamp(focus, 0, 1);
    const spreadBoost = THREE.MathUtils.lerp(0.92, 1.28, THREE.MathUtils.clamp(focus / 1.15, 0, 1));

    // Progressive mip weights so circle-of-confusion radius expands smoothly from 2pt -> 6pt -> 14pt -> 30pt!
    const wLevel4 = smoothBand(0.45, 0.92, focus01);
    const wLevel3 = smoothBand(0.22, 0.68, focus01);
    const wLevel2 = smoothBand(0.05, 0.40, focus01);

    const prevRT = gl.getRenderTarget();
    const prevAutoClear = gl.autoClear;
    gl.autoClear = true;

    // Pass 0: Render 3D background into anti-aliased half-res sceneRT (4x MSAA on WebGL2)
    gl.setRenderTarget(sceneRT);
    gl.clear();
    gl.render(scene, camera);

    // Pass 1: 13-tap anti-flicker prefilter downsample -> down1RT (1/2)
    quadMesh.material = prefilterMat;
    prefilterMat.uniforms.uInputTex.value = sceneRT.texture;
    prefilterMat.uniforms.uTexelSize.value.set(1 / sceneRT.width, 1 / sceneRT.height);
    gl.setRenderTarget(down1RT);
    gl.render(passScene, orthoCam);

    // Pass 2: Isotropic Kawase downsample -> down2RT (1/4)
    quadMesh.material = kawaseDownMat;
    kawaseDownMat.uniforms.uInputTex.value = down1RT.texture;
    kawaseDownMat.uniforms.uTexelSize.value.set(1 / down1RT.width, 1 / down1RT.height);
    kawaseDownMat.uniforms.uSpread.value = 1.15 * spreadBoost;
    gl.setRenderTarget(down2RT);
    gl.render(passScene, orthoCam);

    // Pass 3: Isotropic Kawase downsample -> down3RT (1/8)
    kawaseDownMat.uniforms.uInputTex.value = down2RT.texture;
    kawaseDownMat.uniforms.uTexelSize.value.set(1 / down2RT.width, 1 / down2RT.height);
    kawaseDownMat.uniforms.uSpread.value = 1.22 * spreadBoost;
    gl.setRenderTarget(down3RT);
    gl.render(passScene, orthoCam);

    // Pass 4: Isotropic Kawase downsample -> down4RT (1/16 — deep wide optical bokeh core!)
    kawaseDownMat.uniforms.uInputTex.value = down3RT.texture;
    kawaseDownMat.uniforms.uTexelSize.value.set(1 / down3RT.width, 1 / down3RT.height);
    kawaseDownMat.uniforms.uSpread.value = 1.26 * spreadBoost;
    gl.setRenderTarget(down4RT);
    gl.render(passScene, orthoCam);

    // Pass 5: Tent upsample 1 (down4RT + down3RT -> up3RT, 1/8)
    quadMesh.material = tentUpMat;
    tentUpMat.uniforms.uCoarseTex.value = down4RT.texture;
    tentUpMat.uniforms.uFineTex.value = down3RT.texture;
    tentUpMat.uniforms.uCoarseTexelSize.value.set(1 / down4RT.width, 1 / down4RT.height);
    tentUpMat.uniforms.uRadius.value = 1.36 * spreadBoost;
    tentUpMat.uniforms.uCoarseWeight.value = wLevel4;
    gl.setRenderTarget(up3RT);
    gl.render(passScene, orthoCam);

    // Pass 6: Tent upsample 2 (up3RT + down2RT -> up2RT, 1/4)
    tentUpMat.uniforms.uCoarseTex.value = up3RT.texture;
    tentUpMat.uniforms.uFineTex.value = down2RT.texture;
    tentUpMat.uniforms.uCoarseTexelSize.value.set(1 / up3RT.width, 1 / up3RT.height);
    tentUpMat.uniforms.uRadius.value = 1.32 * spreadBoost;
    tentUpMat.uniforms.uCoarseWeight.value = wLevel3;
    gl.setRenderTarget(up2RT);
    gl.render(passScene, orthoCam);

    // Pass 7: Tent upsample 3 (up2RT + down1RT -> up1RT, 1/2 — C2 cubic-smooth optical bokeh!)
    tentUpMat.uniforms.uCoarseTex.value = up2RT.texture;
    tentUpMat.uniforms.uFineTex.value = down1RT.texture;
    tentUpMat.uniforms.uCoarseTexelSize.value.set(1 / up2RT.width, 1 / up2RT.height);
    tentUpMat.uniforms.uRadius.value = 1.26 * spreadBoost;
    tentUpMat.uniforms.uCoarseWeight.value = wLevel2;
    gl.setRenderTarget(up1RT);
    gl.render(passScene, orthoCam);

    gl.setRenderTarget(prevRT);
    gl.autoClear = prevAutoClear;
  };

  const dispose = () => {
    sceneRT.dispose();
    down1RT.dispose();
    down2RT.dispose();
    down3RT.dispose();
    down4RT.dispose();
    up3RT.dispose();
    up2RT.dispose();
    up1RT.dispose();
    prefilterMat.dispose();
    kawaseDownMat.dispose();
    tentUpMat.dispose();
    quadGeom.dispose();
  };

  return {
    sceneRT,
    sharpTexture: sceneRT.texture,
    outputTexture: up1RT.texture,
    outputTexelSize,
    renderSceneToBokeh,
    dispose
  };
}
