/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import wails from '@wailsio/runtime/plugins/vite';
import { defineConfig } from 'vite';
import { licenseNotices } from './scripts/license-notices.mjs';

const notices = licenseNotices();

export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: Number(process.env.WAILS_VITE_PORT) || 9245,
    strictPort: true,
  },
  build: {
    chunkSizeWarningLimit: 4000,
  },
  plugins: [react(), tailwindcss(), wails('./bindings'), notices.main],
  worker: { plugins: () => [notices.worker()] },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
