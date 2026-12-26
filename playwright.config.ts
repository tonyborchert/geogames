import { defineConfig } from '@playwright/test';

export const SITE = 'http://127.0.0.1:5220/geogames/';
export const SERVER = 'http://127.0.0.1:5221';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 6,
  retries: process.env.CI ? 1 : 0,
  timeout: 150_000,
  expect: { timeout: 15_000 }, // software rendering, often beside other work
  reporter: 'list',
  use: {
    baseURL: SITE, channel: 'chrome', viewport: { width: 1280, height: 800 },
    screenshot: 'only-on-failure', trace: 'retain-on-failure',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: [
    {
      // A build of its own without a Maps key, so that results do not depend on this machine.
      command: 'npx vite build --outDir .cache/e2e-dist --emptyOutDir && npx tsx e2e/pages.ts .cache/e2e-dist 5220',
      url: SITE, env: { VITE_GOOGLE_MAPS_KEY: '', VITE_DISCORD_CLIENT_ID: '' }, timeout: 120_000,
    },
    { command: 'npx tsx server/index.ts', url: `${SERVER}/health`, env: { PORT: '5221', HOST: '127.0.0.1', GOOGLE_MAPS_API_KEY: '' }, timeout: 60_000 },
  ],
});
