import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';
import type { Plugin } from 'vite';

/**
 * Content-Security-Policy for production builds (design doc §7.7).
 * Injected only into built HTML so Vite's dev-time HMR can still work.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org",
  "connect-src 'self' https://tile.openstreetmap.org https://generativelanguage.googleapis.com",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function cspPlugin(): Plugin {
  return {
    name: 'trip-planner-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        // CSP는 첫 리소스(스크립트·스타일)보다 먼저 와야 그 요청까지 보호한다.
        const meta = `\n    <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`;
        return html.replace(/<head(\s[^>]*)?>/i, (match) => `${match}${meta}`);
      },
    },
  };
}

export default defineConfig({
  // GitHub Pages 프로젝트 사이트(https://<user>.github.io/trip-planner/)로 배포할 때는
  // GITHUB_PAGES=true로 빌드해 하위 경로를 기준으로 자산 경로를 만든다.
  base: process.env.GITHUB_PAGES === 'true' ? '/trip-planner/' : '/',
  plugins: [
    cspPlugin(),
    VitePWA({
      // 새 버전은 사용자에게 안내하고 "새로고침"을 눌렀을 때만 적용한다(수업 중 자동 새로고침 방지).
      registerType: 'prompt',
      injectRegister: null,
      manifest: false,
      includeAssets: ['icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico,webmanifest,json}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        // OpenStreetMap tile requests are cross-origin and intentionally NOT cached here.
        runtimeCaching: [],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
  },
});
