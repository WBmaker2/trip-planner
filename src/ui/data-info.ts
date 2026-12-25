import { PACK_BADGE_TEXT, placePack } from '../data/place-pack';
import { REGIONS, type Region } from '../domain/types';
import { escapeHtml } from './dom';
import { overlayRoot } from './dialogs';
import { icon } from './icons';

/** 장소 데이터 안내 모달. 예시/검증 데이터 구분, 출처, 기준일, 읽는 법을 보여 준다. */
export function openDataInfoDialog(): void {
  const existing = document.querySelector<HTMLDialogElement>('dialog[data-dialog="data-info"]');
  if (existing) {
    existing.focus();
    return;
  }

  const isSample = placePack.isSample;
  const regionCounts = REGIONS.map((region) => ({
    region,
    count: placePack.places.filter((p) => p.region === region).length,
  }));
  const sampleRegions = regionCounts.filter((r) => r.count > 0);
  const emptyRegions = regionCounts.filter((r) => r.count === 0).map((r) => r.region);
  const tagsCount = new Set(placePack.places.flatMap((p) => p.tags)).size;

  const regionList = sampleRegions
    .map((r) => `<li><strong>${escapeHtml(r.region)}</strong> ${r.count}곳</li>`)
    .join('');
  const sourceList = placePack.sources
    .map(
      (s) => `
        <li class="source-item">
          <strong>${escapeHtml(s.title)}</strong>
          <span>${escapeHtml(s.publisher)} · 조회일 ${escapeHtml(s.retrievedAt)}</span>
          ${
            s.url.startsWith('https://')
              ? `<a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">원문 보기</a>`
              : '<span class="fine">예시 데이터라 원문 링크가 없어요.</span>'
          }
        </li>`,
    )
    .join('');

  const dialog = document.createElement('dialog');
  dialog.className = 'modal data-info-dialog';
  dialog.dataset.dialog = 'data-info';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'data-info-title');

  dialog.innerHTML = `
    <div class="modal-card modal-card--wide">
      <header class="modal-head">
        <div>
          <p class="eyebrow">장소 데이터</p>
          <h2 id="data-info-title">장소 데이터 안내</h2>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="데이터 안내 닫기">${icon('x')}</button>
      </header>
      <div class="modal-scroll">
        <div class="data-badge-row">
          <span class="pack-badge${isSample ? ' pack-badge--sample' : ''}">${icon(isSample ? 'alert-triangle' : 'shield')} ${escapeHtml(PACK_BADGE_TEXT)}</span>
          <span class="pill">${escapeHtml(placePack.title)}</span>
        </div>
        ${
          isSample
            ? `<div class="notice notice--warning">${icon('alert-triangle')}<div><strong>예시 데이터입니다.</strong><p>모든 장소 이름에 "예시"가 붙어 있으며 실제 장소·요금·운영시간·좌표가 아니에요. 화면과 기능을 확인하는 용도로만 써 주세요.</p></div></div>`
            : `<div class="notice notice--info">${icon('shield')}<div><strong>검증된 장소 데이터입니다.</strong><p>출처와 조회일을 기록하고 2인 검수를 거친 팩이에요. 그래도 방문 전에는 공식 안내를 다시 확인하세요.</p></div></div>`
        }

        <dl class="info-grid">
          <div><dt>팩 버전</dt><dd>v${placePack.version} · ${escapeHtml(placePack.packId)}</dd></div>
          <div><dt>기준일</dt><dd>${escapeHtml(placePack.publishedAt)}</dd></div>
          <div><dt>수록 장소</dt><dd>${placePack.places.length}곳 · 태그 ${tagsCount}종</dd></div>
          <div><dt>수록 권역</dt><dd>${sampleRegions.map((r) => escapeHtml(r.region)).join(', ') || '없음'}</dd></div>
        </dl>

        <section class="info-section" aria-labelledby="data-info-regions">
          <h3 id="data-info-regions">권역별 장소 수</h3>
          <ul class="info-list info-list--inline">${regionList}</ul>
          ${emptyRegions.length > 0 ? `<p class="fine">아직 장소가 없는 권역: ${emptyRegions.map(escapeHtml).join(', ')}. 출발 권역에 장소가 없으면 인접 권역 장소를 살펴보고, 제주처럼 인접 권역이 없으면 "장소가 부족해요" 안내가 나와요.</p>` : ''}
        </section>

        <section class="info-section" aria-labelledby="data-info-sources">
          <h3 id="data-info-sources">출처와 조회일</h3>
          <ul class="source-list">${sourceList}</ul>
        </section>

        <section class="info-section" aria-labelledby="data-info-read">
          <h3 id="data-info-read">이 숫자를 읽는 법</h3>
          <ul class="info-list">
            <li><strong>예상 요금·체류 시간</strong>은 장소 팩에 적힌 참고값이에요. 실제 요금·운영시간·휴관일은 방문 전 공식 안내를 확인해야 해요.</li>
            <li><strong>이동 시간</strong>은 두 좌표의 직선거리와 이동 수단별 평균 속도로 계산한 어림치예요. 실제 도로·환승·배차·교통 상황과 달라요.</li>
            <li><strong>예상 경비</strong>는 입장·체험비, 식비 가정, 지역 내 교통비, 숙박비, 예비비를 더한 값이며 왕복 교통비는 기본적으로 포함하지 않아요.</li>
            <li><strong>운영 시간·휴관일·예약 필요</strong>는 장소 팩에 적힌 참고값이에요. 날짜가 바뀌거나 임시 휴관할 수 있으므로 방문 전 공식 안내를 꼭 확인하세요.</li>
            <li><strong>AI 조정</strong>은 선택 기능이며, AI는 이 팩에 있는 장소 ID 안에서만 순서를 바꾸거나 빼요. 요금·시간·경고는 항상 앱이 다시 계산해요.</li>
          </ul>
        </section>

        <section class="info-section" aria-labelledby="data-info-disclaimer">
          <h3 id="data-info-disclaimer">면책 안내</h3>
          <p class="disclaimer-text">${escapeHtml(placePack.disclaimer)}</p>
          <p class="fine">이 앱은 학생 모둠의 사전 조사용 도구이며 공식 현장체험학습 기안서가 아닙니다. 학교 규정 확인과 교사 승인은 학교 양식과 절차로 진행해 주세요.</p>
        </section>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" data-close>확인했어요</button>
      </div>
    </div>
  `;

  const close = () => {
    if (dialog.open) dialog.close();
  };
  dialog.querySelectorAll<HTMLElement>('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener('close', () => dialog.remove());

  overlayRoot().appendChild(dialog);
  dialog.showModal();
}

/** 현재 팩에 장소가 있는 권역 목록(다른 화면의 안내 문구용). */
export function regionsWithPlaces(): Region[] {
  return REGIONS.filter((region) => placePack.places.some((p) => p.region === region));
}
