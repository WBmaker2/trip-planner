import { PACK_BADGE_TEXT, placePack } from '../data/place-pack';
import type { RouteName } from '../app/router';
import { escapeHtml } from './dom';
import { icon } from './icons';

export type ShellOptions = {
  route: RouteName;
  content: string;
  mainClass?: string;
};

/** 모든 화면 공통 껍데기: 건너뛰기 링크(정적 HTML) → 헤더 → 장소 데이터 배지 → 본문 → 푸터. */
export function renderShell({ route, content, mainClass = '' }: ShellOptions): string {
  const isSample = placePack.isSample;
  const settingsCurrent = route === 'settings' ? ' aria-current="page"' : '';
  const bannerIcon = isSample ? 'alert-triangle' : 'shield';
  const mainCls = ['app-main', mainClass].filter(Boolean).join(' ');

  return `
    <header class="app-header no-print">
      <div class="app-header-inner">
        <a class="brand" href="#/home" aria-label="모둠 여행 플래너 홈">
          <span class="brand-mark" aria-hidden="true">${icon('compass')}</span>
          <span class="brand-text">
            <strong>모둠 여행 플래너</strong>
            <span>학생 모둠 사전 조사용</span>
          </span>
        </a>
        <nav class="app-nav" aria-label="주요 메뉴">
          <button type="button" class="nav-btn" data-shell-action="data-info" aria-label="데이터 안내">
            ${icon('info')}<span>데이터 안내</span>
          </button>
          <a class="nav-btn${route === 'settings' ? ' is-active' : ''}" href="#/settings" aria-label="설정"${settingsCurrent}>
            ${icon('settings')}<span>설정</span>
          </a>
        </nav>
      </div>
      <div class="pack-banner${isSample ? ' pack-banner--sample' : ''}" role="note">
        <span class="pack-banner-label">
          ${icon(bannerIcon)} ${escapeHtml(PACK_BADGE_TEXT)}
        </span>
        <span class="pack-banner-meta">기준일 ${escapeHtml(placePack.publishedAt)} · 장소 ${placePack.places.length}곳</span>
      </div>
    </header>
    <main id="main-content" class="${mainCls}" tabindex="-1">
      ${content}
    </main>
    <footer class="app-footer no-print">
      <div class="app-footer-inner">
        <div class="footer-brand">
          <strong>모둠 여행 플래너</strong>
          <p>학생 모둠이 직접 짜는 사전 조사 도구 · 공식 현장체험학습 기안서가 아닙니다.</p>
        </div>
        <div class="footer-actions">
          <button type="button" class="footer-link" data-shell-action="update-log">
            ${icon('history')}<span>업데이트 내역</span>
          </button>
          <button type="button" class="footer-link" data-shell-action="shortcuts">
            ${icon('keyboard')}<span>단축키</span>
          </button>
          <button type="button" class="footer-link" data-shell-action="data-info">
            ${icon('info')}<span>장소 데이터 안내</span>
          </button>
        </div>
      </div>
      <p class="footer-fine">
        예상 요금·이동 시간·운영 정보는 참고용 예상치예요. 방문 전 공식 안내를 확인하고 학교 규정과 교사 승인을 받으세요.
        ${isSample ? ' 지금 보고 있는 장소는 모두 예시 데이터입니다.' : ''}
      </p>
    </footer>
  `;
}
