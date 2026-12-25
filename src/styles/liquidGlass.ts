/**
 * Liquid Glass accessibility & material preference bridge.
 *
 * Mirrors OS accessibility media queries (Reduce Transparency / Increase Contrast)
 * onto :root data attributes consumed by index.css.
 *
 * Performance note:
 * Interactive press states, specular rims, and spring transitions run 100% natively
 * on the GPU compositor thread via CSS (:active `scale` + Core Animation `cubic-bezier`
 * curves) with zero main-thread layout reads (`getComputedStyle` / `getBoundingClientRect`)
 * and zero per-frame `:root` CSS variable mutations.
 */

let installed = false;

export function installLiquidGlassEngine(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const root = document.documentElement;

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
}
