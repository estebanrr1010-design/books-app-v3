import './index.css'
import './audio/SoundSystem'
import { installLiquidGlassEngine } from './styles/liquidGlass'

installLiquidGlassEngine()

function getRemainingSplashMotionMs(): number {
  if (typeof window === 'undefined') return 0
  const prefersReduced =
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  const boot = (
    window as Window & {
      __SHELF_SPLASH_START__?: number
      __SHELF_SPLASH_BOOT__?: { gateActive?: boolean }
    }
  ).__SHELF_SPLASH_BOOT__
  // When waiting for a tap on iOS/strict-autoplay browsers, pre-mount the 3D scene right after
  // the 3 books finish rising (820ms) so the 3D library is 100% compiled before the user taps!
  const targetMs = prefersReduced ? 160 : boot?.gateActive ? 820 : 2120
  const startMs =
    (window as Window & { __SHELF_SPLASH_START__?: number }).__SHELF_SPLASH_START__ ?? 0
  const elapsed = Math.max(0, performance.now() - startMs)
  return Math.max(0, Math.round(targetMs - elapsed))
}

async function bootApp(): Promise<void> {
  const [{ StrictMode, createElement }, { createRoot }, { default: App }] = await Promise.all([
    import('react'),
    import('react-dom/client'),
    import('./App.tsx'),
  ])

  createRoot(document.getElementById('root')!).render(
    createElement(StrictMode, null, createElement(App)),
  )
}

// Wait for the GPU-composited splash tilt animation to finish before evaluating & mounting
// the 3D React/Three bundle (which <link rel="modulepreload"> has already downloaded & parsed
// on background browser threads during the animation).
const waitMs = getRemainingSplashMotionMs()
if (waitMs <= 0) {
  void bootApp()
} else {
  window.setTimeout(() => {
    void bootApp()
  }, waitMs)
}

if (import.meta.env.PROD && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    window.setTimeout(() => {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          reg.update().catch(() => {})
        })
        .catch(() => {})
    }, 2400)
  })
}
