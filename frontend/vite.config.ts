import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The FastAPI backend runs on port 8000. The dev and preview servers proxy
// /api/* to it so the browser never needs CORS. Override with VITE_API_URL.
const backend = process.env.FEM_BACKEND ?? 'http://127.0.0.1:8000';
const proxy = {
  '/api': { target: backend, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/api/, '') },
};

export default defineConfig({
  // GitHub Pages serves the site from /<repo-name>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), tailwindcss()],
  // the in-browser solver runs in a module worker (src/api/pyodide.worker.ts)
  worker: { format: 'es' },
  // the in-browser solver build (VITE_SOLVER=browser) bundles ../fem_studio/app/*.py
  server: { port: 5173, proxy, fs: { allow: ['..'] } },
  preview: { port: 4173, proxy },
  build: {
    chunkSizeWarningLimit: 6000,
    rollupOptions: {
      output: {
        // heavy libraries in their own cacheable chunks
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('plotly.js-dist-min')) return 'plotly';
          if (/[\\/](three|@react-three)[\\/]/.test(id)) return 'three';
          if (/[\\/](jspdf|jspdf-autotable|html2canvas|canvg|dompurify)[\\/]/.test(id)) return 'pdf';
          return undefined;
        },
      },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
