import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Relative base: the same build works on GitHub Pages (/geogames/), at a server root, and inside Discord's proxy.
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'], testTimeout: 30000, env: { VITE_GOOGLE_MAPS_KEY: '', VITE_DISCORD_CLIENT_ID: '' } /* the same result on every machine, whatever .env.local holds */ },
});
