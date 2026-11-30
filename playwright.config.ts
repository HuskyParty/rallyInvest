// End-to-end tests against a production build served locally: the PRD demo script and screenshot import.
// `npm run test:e2e` builds, serves the build on port 4173 and runs the specs in e2e/ in Chromium.
import { defineConfig } from '@playwright/test'

const PORT = 4173

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  // Print each step of the demo script, so a run shows which steps pass.
  reporter: [['list', { printSteps: true }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    // Screenshot import is hidden in the demo build; e2e/screenshot.spec.ts needs it on.
    env: { VITE_SHOW_SCREENSHOT_UPLOAD: 'true' },
    timeout: 180_000,
  },
})
