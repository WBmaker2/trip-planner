import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright E2E 설정.
 * 먼저 `npx playwright install chromium`으로 브라우저를 설치한 뒤 `npm run test:e2e`를 실행한다.
 * 이미 4173 포트에 미리보기 서버가 떠 있으면 그 서버를 재사용한다.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 6_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    locale: 'ko-KR',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
