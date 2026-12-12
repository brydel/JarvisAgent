import { defineConfig } from '@playwright/test';

const port = Number(process.env.ROSELINE_TEST_PORT || 4175);
const baseURL = 'http://127.0.0.1:' + port;
const combined = process.env.ROSELINE_BUILD === '1';

export default defineConfig({
  testDir: './tests',
  testMatch: combined ? 'build.spec.js' : 'landing.spec.js',
  fullyParallel: true,
  workers: 2,
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.JARVIS_TEST_BROWSER_EXECUTABLE },
    locale: 'fr-CA',
    viewport: { width: 1440, height: 900 }
  },
  webServer: {
    command: 'python3 -m http.server ' + port + ' --bind 127.0.0.1 --directory ' + (combined ? 'dist' : 'public'),
    url: baseURL,
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'ignore'
  }
});
