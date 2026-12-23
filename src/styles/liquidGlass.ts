/**
 * Liquid Glass interaction engine (WWDC25 "Meet Liquid Glass").
 *
 * - Specular highlights: device tilt (gyro) or pointer position drives
 *   --lg-tilt-x / --lg-tilt-y, which the glass rim shadows read.
 * - Touch illumination: pressing any control lights the glass from within at
 *   the contact point (--lg-px / --lg-py) and flexes it with a spring. Glass
 *   controls (own backdrop-filter) grow like gel; nested controls press in.
 * - Accessibility: mirrors Reduce Transparency / Increase Contrast / Reduce
 *   Motion into :root data attributes consumed by index.css.
 */

let installed = false;

function findGlassAncestorDepth(el: HTMLElement): number {
  let node: HTMLElement | null = el;
  for (let depth = 0; depth < 4 && node; depth++) {
    const cs = getComputedStyle(node);
    const bf =
      cs.backdropFilter ||
      (cs as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter ||
      'none';
    if (bf && bf !== 'none') return depth;
    node = node.parentElement;
  }
  return -1;
}

export function installLiquidGlassEngine(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const root = document.documentElement;

  // --- Accessibility preference mirroring -----------------------------------
  const bindMedia = (query: string, attr: string) => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const apply = () => {
      if (mq.matches) root.setAttribute(attr, '1');
      else root.removeAttribute(attr);
    };
    apply();
    mq.addEventListener?.('change', apply);
  };
  bindMedia('(prefers-reduced-transparency: reduce)', 'data-lg-reduce-transparency');
  bindMedia('(prefers-contrast: more)', 'data-lg-contrast');
  const reduceMotionMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const motionAllowed = () => !reduceMotionMq?.matches;

  // --- Specular highlight tilt (pointer + gyro), smoothed & rAF-throttled ----
  let targetX = 0;
  let targetY = 0;
  let curX = 0;
  let curY = 0;
  let rafId = 0;

  const tick = () => {
    rafId = 0;
    curX += (targetX - curX) * 0.18;
    curY += (targetY - curY) * 0.18;
    root.style.setProperty('--lg-tilt-x', curX.toFixed(3));
    root.style.setProperty('--lg-tilt-y', curY.toFixed(3));
    if (Math.abs(targetX - curX) > 0.004 || Math.abs(targetY - curY) > 0.004) {
      rafId = window.requestAnimationFrame(tick);
    }
  };
  const schedule = () => {
    if (!rafId && motionAllowed() && !document.hidden) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') return;
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = Math.max(-1, Math.min(1, (e.clientX / w) * 2 - 1));
      targetY = Math.max(-1, Math.min(1, (e.clientY / h) * 2 - 1));
      schedule();
    },
    { passive: true }
  );

  window.addEventListener(
    'deviceorientation',
    (e) => {
      if (e.gamma === null || e.beta === null) return;
      // gamma: left/right tilt (-90..90), beta: front/back (-180..180, ~45 when held)
      targetX = Math.max(-1, Math.min(1, (e.gamma ?? 0) / 30));
      targetY = Math.max(-1, Math.min(1, ((e.beta ?? 45) - 45) / 30));
      schedule();
    },
    { passive: true }
  );

  // --- Touch illumination & gel flex -----------------------------------------
  let activeEl: HTMLElement | null = null;

  const release = () => {
    const el = activeEl;
    activeEl = null;
    if (!el) return;
    el.classList.remove('lg-touch');
    if (!motionAllowed()) {
      el.classList.remove('lg-touch-self');
      return;
    }
    el.classList.add('lg-release');
    window.setTimeout(() => {
      el.classList.remove('lg-release', 'lg-touch-self');
    }, 640);
  };

  window.addEventListener(
    'pointerdown',
    (e) => {
      const target = e.target as HTMLElement | null;
      const el = target?.closest?.('button, [role="button"], [role="switch"], [role="tab"]') as
        | HTMLElement
        | null;
      if (!el || (el as HTMLButtonElement).disabled) return;
      // Skip WebGL canvas & range inputs
      if (el.tagName === 'CANVAS') return;

      const depth = findGlassAncestorDepth(el);
      if (depth < 0) return; // content-layer control → keep standard press feedback

      release();
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--lg-px', `${e.clientX - rect.left}px`);
      el.style.setProperty('--lg-py', `${e.clientY - rect.top}px`);
      el.classList.remove('lg-release');
      if (depth === 0) el.classList.add('lg-touch-self');
      el.classList.add('lg-touch');
      activeEl = el;
    },
    { passive: true, capture: true }
  );

  window.addEventListener('pointerup', release, { passive: true, capture: true });
  window.addEventListener('pointercancel', release, { passive: true, capture: true });
  window.addEventListener('blur', release);
}
