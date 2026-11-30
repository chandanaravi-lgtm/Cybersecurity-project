import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * Fills the service worker's precache list and version after a production build. The list holds the
 * app shell only (HTML, scripts, styles, icons); the version is a hash of those files, so any change
 * produces a new worker and the in-app update prompt.
 */
function psaiServiceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'psai-service-worker',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else files.push('/' + relative(outDir, full).split(sep).join('/'));
        }
      };
      walk(outDir);
      const shell = files.filter((f) => f !== '/sw.js' && /^\/(index\.html|offline\.html|manifest\.webmanifest|favicon\.svg|icons\/.+|assets\/.+)$/.test(f)).sort();
      const hash = createHash('sha256');
      for (const f of shell) hash.update(f).update(readFileSync(join(outDir, f)));
      const swPath = join(outDir, 'sw.js');
      const sw = readFileSync(swPath, 'utf8');
      if (!sw.includes('__PSAI_PRECACHE__')) throw new Error('sw.js placeholders missing');
      writeFileSync(swPath, sw.replace("'__PSAI_VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12))).replace('__PSAI_PRECACHE__', JSON.stringify(shell)));
    },
  };
}

// Dev server proxies /api to the FastAPI backend so the browser sees a single origin
// (session cookie is SameSite=Strict, Path=/api).
export default defineConfig({
  plugins: [react(), psaiServiceWorker()],
  server: {
    port: 5173,
    host: true,
    // Local development only (production is served by Caddy): accept the sandbox preview proxy's Host header.
    allowedHosts: true,
    proxy: { '/api': { target: process.env.VITE_API_PROXY ?? 'http://127.0.0.1:8000', changeOrigin: false } },
  },
  preview: { port: 4173, host: true, allowedHosts: true, proxy: { '/api': { target: process.env.VITE_API_PROXY ?? 'http://127.0.0.1:8000' } } },
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        // Rarely-changing libraries in their own long-cacheable chunks; each screen is its own chunk (see App.tsx).
        manualChunks: { react: ['react', 'react-dom', 'react-router-dom'], icons: ['lucide-react'], http: ['axios'] },
      },
    },
  },
  test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'], globals: true, css: false },
});
