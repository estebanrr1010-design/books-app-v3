import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Injects <link rel="modulepreload"> for deferred app chunks so the browser downloads
 * and background-compiles the 3D bundle off-main-thread while the splash logo animates,
 * without executing module code until the splash tilt settles.
 */
function preloadDeferredAppChunks(): Plugin {
  return {
    name: 'preload-deferred-app-chunks',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (!ctx.bundle) return html;
        const tags: {
          tag: string;
          attrs: Record<string, string | boolean>;
          injectTo: 'head';
        }[] = [];
        for (const [fileName, chunk] of Object.entries(ctx.bundle)) {
          if (chunk.type !== 'chunk' || !fileName.endsWith('.js')) continue;
          if (fileName.includes('/src-')) continue;
          const href = `./${fileName}`;
          if (html.includes(href)) continue;
          tags.push({
            tag: 'link',
            attrs: { rel: 'modulepreload', crossorigin: true, href },
            injectTo: 'head'
          });
        }
        return tags;
      }
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), preloadDeferredAppChunks()],
  build: {
    cssTarget: 'safari15'
  },
  server: {
    host: true, // Listens on all local IP addresses
    port: 5173
  }
});