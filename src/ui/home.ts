import * as store from '../app/store';
import { navigateTo } from '../app/router';
import { placePack } from '../data/place-pack';
import { computeCost } from '../domain/costs';
import { DAYS_SHORT_LABELS, formatDate, formatWon, TRANSPORT_SHORT_LABELS } from '../domain/format';
import type { TripPlan } from '../domain/types';
import { computeWarnings } from '../domain/warnings';
import { confirmDialog, promptDialog } from './dialogs';
import { downloadText, escapeHtml, focusSelector, qs, showToast } from './dom';
import { icon } from './icons';
import { openImportShareDialog } from './share-dialog';
import { renderShell } from './shell';

function planTitle(plan: TripPlan): string {
  return plan.input.groupAlias || '이름 없는 모둠';
}

function heroArt(): string {
  return `
    <svg class="hero-illustration" viewBox="0 0 520 460" role="presentation" aria-hidden="true" focusable="false">
      <circle cx="430" cy="84" r="58" fill="#d4b895" opacity=".45"/>
      <circle cx="92" cy="388" r="96" fill="#b08b6e" opacity=".28"/>
      <path d="M46 362c46-78 126-44 168-112" fill="none" stroke="#8b9d83" stroke-width="3" stroke-linecap="round" stroke-dasharray="3 12"/>
      <g transform="rotate(-3 260 230)">
        <rect x="70" y="72" width="396" height="330" rx="32" fill="#162018" opacity=".28"/>
        <rect x="58" y="58" width="396" height="330" rx="32" fill="#e8dcc7"/>
        <rect x="58" y="58" width="396" height="72" rx="32" fill="#d9c9ae"/>
        <rect x="58" y="104" width="396" height="26" fill="#d9c9ae"/>
        <circle cx="98" cy="94" r="10" fill="#c66b3d"/>
        <rect x="120" y="83" width="120" height="10" rx="5" fill="#2f3d2f" opacity=".72"/>
        <rect x="120" y="99" width="72" height="7" rx="3.5" fill="#2f3d2f" opacity=".36"/>
        <path d="M312 86h92" stroke="#2f3d2f" stroke-width="2" stroke-dasharray="2 8" stroke-linecap="round" opacity=".45"/>
        <path d="M112 316 C 168 250, 206 310, 262 232 S 360 198, 396 136" fill="none" stroke="#4f6b4a" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 16"/>
        <path d="M88 344c60-22 96 10 148-8s92-46 146-28" fill="none" stroke="#b08b6e" stroke-width="2" stroke-linecap="round" opacity=".55"/>
        <g transform="translate(112 320)">
          <path d="M0 8C0-24 44-24 44 8c0 24-22 42-22 42S0 32 0 8Z" fill="#b4532a"/>
          <circle cx="22" cy="8" r="13" fill="#e8dcc7"/>
          <text x="22" y="13" text-anchor="middle" font-size="15" font-weight="700" fill="#2f3d2f" font-family="system-ui, sans-serif">1</text>
        </g>
        <g transform="translate(260 228)">
          <path d="M0 8C0-24 44-24 44 8c0 24-22 42-22 42S0 32 0 8Z" fill="#3f5b49"/>
          <circle cx="22" cy="8" r="13" fill="#e8dcc7"/>
          <text x="22" y="13" text-anchor="middle" font-size="15" font-weight="700" fill="#2f3d2f" font-family="system-ui, sans-serif">2</text>
        </g>
        <g transform="translate(376 150)">
          <path d="M0 8C0-24 44-24 44 8c0 24-22 42-22 42S0 32 0 8Z" fill="#b27c2e"/>
          <circle cx="22" cy="8" r="13" fill="#e8dcc7"/>
          <text x="22" y="13" text-anchor="middle" font-size="15" font-weight="700" fill="#2f3d2f" font-family="system-ui, sans-serif">3</text>
        </g>
        <path d="M100 352h76" stroke="#2f3d2f" stroke-width="2" stroke-linecap="round" opacity=".3"/>
        <path d="M100 366h46" stroke="#2f3d2f" stroke-width="2" stroke-linecap="round" opacity=".2"/>
        <g transform="translate(330 312) rotate(6)">
          <rect x="0" y="0" width="98" height="52" rx="14" fill="#2f3d2f"/>
          <circle cx="24" cy="26" r="10" fill="none" stroke="#e8dcc7" stroke-width="2"/>
          <path d="M24 20v6l5 4" fill="none" stroke="#e8dcc7" stroke-width="2" stroke-linecap="round"/>
          <rect x="44" y="18" width="38" height="6" rx="3" fill="#e8dcc7" opacity=".85"/>
          <rect x="44" y="30" width="24" height="6" rx="3" fill="#e8dcc7" opacity=".45"/>
        </g>
      </g>
      <g transform="translate(36 58) rotate(-8)">
        <rect x="0" y="0" width="92" height="58" rx="14" fill="#c66b3d"/>
        <path d="M22 38c10-14 22-14 32-26" fill="none" stroke="#f4ede1" stroke-width="3" stroke-linecap="round" stroke-dasharray="2 7"/>
        <circle cx="22" cy="38" r="5" fill="#f4ede1"/>
        <circle cx="56" cy="10" r="5" fill="#f4ede1"/>
      </g>
      <path d="M452 356c22 4 34 22 22 40-22 2-44-10-48-30 10-4 18-8 26-10Z" fill="#74866c" opacity=".85"/>
      <path d="M404 58l4 12 12 4-12 4-4 12-4-12-12-4 12-4 4-12Z" fill="#e0b15e"/>
    </svg>`;
}

function planCard(plan: TripPlan, currentPlanId: string | null): string {
  const id = escapeHtml(plan.id);
  const title = escapeHtml(planTitle(plan));
  const input = plan.input;
  const isCurrent = plan.id === currentPlanId;
  const isExample = plan.id === 'example-plan';
  const selected = plan.selected;

  let summary = '아직 코스를 고르지 않았어요. 후보 3개를 비교해 보세요.';
  if (selected) {
    const cost = computeCost(selected, input, plan.assumptions);
    const warnings = computeWarnings(selected, input, cost, plan.assumptions, placePack);
    summary = `${selected.label} · 1인 예상 ${formatWon(cost.totalPerPerson)} · ${selected.placeCount}곳 · 경고 ${warnings.length}개`;
  }

  const tags = input.styles.length > 0 ? input.styles.map((s) => `<span class="tag-chip tag-chip--sm">${escapeHtml(s)}</span>`).join('') : '<span class="tag-chip tag-chip--sm tag-chip--muted">스타일 자유</span>';

  return `
    <li class="plan-card${isCurrent ? ' is-current' : ''}" data-plan-card="${id}">
      <div class="plan-card-main">
        <div class="plan-card-title-row">
          <h3>${title}</h3>
          ${isExample ? '<span class="badge badge--example">예시</span>' : ''}
          ${plan.saved ? '' : '<span class="badge badge--draft">작성 중</span>'}
          ${isCurrent ? '<span class="badge badge--current">지금 보는 중</span>' : ''}
        </div>
        <p class="plan-card-meta">
          <span>${escapeHtml(DAYS_SHORT_LABELS[input.days])}</span>
          <span>${escapeHtml(input.departureRegion)} 출발</span>
          <span>${input.people}명</span>
          <span>${escapeHtml(TRANSPORT_SHORT_LABELS[input.transport])}</span>
          <span>수정 ${escapeHtml(formatDate(plan.updatedAt))}</span>
        </p>
        <p class="plan-card-summary">${escapeHtml(summary)}</p>
        <div class="plan-card-tags">${tags}</div>
      </div>
      <div class="plan-card-side">
        <button type="button" class="btn btn-primary btn-sm" data-action="open-plan" data-plan-id="${id}">
          ${selected ? '계획 열기' : '후보 보기'}${icon('arrow-right')}
        </button>
        <div class="plan-card-tools" role="group" aria-label="${title} 계획 관리">
          <button type="button" class="tool-btn" data-action="rename-plan" data-plan-id="${id}">${icon('pencil')}<span>이름 변경</span></button>
          <button type="button" class="tool-btn" data-action="duplicate-plan" data-plan-id="${id}">${icon('copy')}<span>복제</span></button>
          <button type="button" class="tool-btn" data-action="export-plan" data-plan-id="${id}">${icon('download')}<span>내보내기</span></button>
          <button type="button" class="tool-btn tool-btn--danger" data-action="delete-plan" data-plan-id="${id}">${icon('trash')}<span>삭제</span></button>
        </div>
      </div>
    </li>`;
}

function exportFilename(plan: TripPlan): string {
  const base = (plan.input.groupAlias || 'trip-plan')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return `${base || 'trip-plan'}-${plan.id === 'example-plan' ? 'example' : plan.id.slice(0, 8)}.json`;
}

export function renderHome(root: HTMLElement): void {
  const state = store.getState();
  const plans = state.plans;
  const count = plans.length;
  const limit = store.getPlanLimit();
  const displayLimit = Math.max(limit, count);
  const lastBackup = store.getLastBackupAt();
  const reminder = store.needsBackupReminder();

  const listHtml =
    plans.length === 0
      ? `
        <div class="empty-panel">
          <span class="empty-panel-icon">${icon('ticket')}</span>
          <div>
            <h3>아직 저장된 계획이 없어요</h3>
            <p>조건을 고르고 우리 모둠 첫 여행 계획을 만들어 볼까요? 계획은 이 기기에 최대 ${limit}개까지 저장돼요.</p>
          </div>
          <button type="button" class="btn btn-ghost" data-action="new-plan">첫 계획 만들기${icon('arrow-right')}</button>
        </div>`
      : `<ul class="plan-list">${plans.map((plan) => planCard(plan, state.currentPlanId)).join('')}</ul>`;

  const backupReminder = reminder
    ? `
      <div class="backup-reminder no-print" role="note">
        <span class="backup-reminder-icon" aria-hidden="true">${icon('download')}</span>
        <div class="backup-reminder-text">
          <strong>계획을 파일로 백업해 두세요.</strong>
          <p>브라우저 데이터를 지우면 이 기기의 계획이 사라져요. ${
            lastBackup ? `마지막 백업: ${escapeHtml(formatDate(lastBackup))}` : '아직 전체 백업을 한 적이 없어요.'
          }</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="export-all">${icon('download')}전체 내보내기</button>
      </div>`
    : '';

  const content = `
    <div class="page home-page">
      <section class="hero" aria-labelledby="hero-title">
        <div class="hero-copy">
          <p class="hero-eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span> 학생 모둠 사전 조사용 · 공식 기안서 아님</p>
          <h1 id="hero-title">우리 모둠만의 하루를<br />직접 짜 볼까요?</h1>
          <p class="hero-lead">
            기간·인원·예산·이동 수단·관심사를 고르면 국내 장소로 <strong>후보 코스 3개</strong>를 만들어 줘요.
            마음에 드는 코스를 고르고, 장소를 바꾸거나 빼면서 예상 경비와 이동 시간을 바로 확인해 보세요.
          </p>
          <ul class="hero-points" aria-label="이 앱에서 할 수 있는 일">
            <li>${icon('route')}<span>알찬 핵심 · 여유 감성 · 알뜰 도보, 성격이 다른 <strong>후보 3개</strong> 비교</span></li>
            <li>${icon('wallet')}<span>장소를 바꾸면 <strong>예상 경비·경고</strong>가 즉시 다시 계산</span></li>
            <li>${icon('printer')}<span>안전 체크리스트와 <strong>A4 계획서·요약본·비교표·역할 카드</strong>까지 인쇄</span></li>
          </ul>
          <div class="hero-actions">
            <button type="button" class="btn btn-hero btn-pulse" data-action="new-plan">
              새 여행 계획 만들기${icon('arrow-right')}
            </button>
            <button type="button" class="btn btn-hero-ghost" data-action="load-example">
              ${icon('ticket')}예시 계획 불러오기
            </button>
          </div>
          <p class="hero-note">${icon('shield')}<span>예상 요금·이동 시간은 참고용 예상치예요. 실제 운영·요금·날씨는 방문 전 공식 안내를 확인하세요.</span></p>
        </div>
        <div class="hero-art">
          ${heroArt()}
        </div>
      </section>

      <section class="home-section saved-plans" aria-labelledby="saved-title">
        <div class="section-head">
          <div>
            <p class="eyebrow">내 계획${state.settings.classroomMode ? ' · 교실 모드' : ''}</p>
            <h2 id="saved-title">저장된 계획 <span class="count-badge">${count}/${displayLimit}</span></h2>
          </div>
          <div class="section-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-action="export-all" ${count === 0 ? 'disabled' : ''}>${icon('download')}전체 내보내기</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="import-plan">${icon('upload')}계획 가져오기</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="import-share">${icon('share')}공유 코드</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="print-compare" ${count === 0 ? 'disabled' : ''}>${icon('printer')}비교표 인쇄</button>
            <input type="file" id="import-file" class="sr-only" accept="application/json,.json" tabindex="-1" aria-hidden="true" />
          </div>
        </div>
        ${backupReminder}
        ${listHtml}
      </section>

      <section class="home-section how-section" aria-labelledby="how-title">
        <div class="section-head">
          <div>
            <p class="eyebrow">사용 순서</p>
            <h2 id="how-title">세 단계면 충분해요</h2>
          </div>
        </div>
        <ol class="how-grid">
          <li class="how-step">
            <span class="how-num">1</span>
            <h3>조건 고르기</h3>
            <p>기간·인원·예산·출발 권역·이동 수단과 관심 스타일을 최대 2개까지 골라요.</p>
          </li>
          <li class="how-step">
            <span class="how-num">2</span>
            <h3>후보 3개 비교하기</h3>
            <p>1인 예상 경비, 이동 시간, 장소 수, 경고를 나란히 놓고 우리 모둠에 맞는 코스를 골라요.</p>
          </li>
          <li class="how-step">
            <span class="how-num">3</span>
            <h3>다듬고 인쇄하기</h3>
            <p>장소를 바꾸거나 빼고, 안전 체크리스트를 채운 뒤 계획서·요약본·비교표와 역할 카드를 인쇄해요.</p>
          </li>
        </ol>
        <p class="sample-note">${icon('info')}<span>${placePack.isSample ? '지금은 예시 장소 데이터로 동작해요. 모든 장소 이름에 "예시"가 붙어 있고 실제 장소 정보가 아니에요.' : '검증된 장소 데이터 팩을 사용하고 있어요. 방문 전 공식 안내를 다시 확인하세요.'}</span></p>
      </section>
    </div>`;

  root.innerHTML = renderShell({ route: 'home', content });
  bindHome(root);
}

function bindHome(root: HTMLElement): void {
  const runLoadExample = async () => {
    const state = store.getState();
    const limit = store.getPlanLimit();
    const hasExample = state.plans.some((p) => p.id === 'example-plan');
    let removeOldest = false;
    if (!hasExample && state.plans.length >= limit) {
      const oldest = state.plans[state.plans.length - 1];
      const ok = await confirmDialog({
        title: '가장 오래된 계획을 지우고 예시 계획을 불러올까요?',
        message: `계획이 이미 ${limit}개예요. 가장 오래된 "${planTitle(oldest)}" 계획을 삭제하고 예시 계획을 추가해요.`,
        detail: '삭제한 계획은 되돌릴 수 없어요. 필요하면 먼저 전체 내보내기로 백업해 주세요.',
        confirmLabel: '지우고 불러오기',
        danger: true,
      });
      if (!ok) return;
      removeOldest = true;
    }
    const result = store.loadExamplePlan({ removeOldest });
    if (!result.ok) {
      showToast('계획 자리를 만들지 못했어요. 하나를 삭제한 뒤 다시 시도해 주세요.', 'error');
      return;
    }
    showToast(result.openedExisting ? '예시 계획을 열었어요.' : '예시 계획을 불러왔어요.', 'success');
    navigateTo(result.plan.selected ? 'plan' : 'candidates');
  };

  const openPlan = (planId: string) => {
    const plan = store.getPlanById(planId);
    if (!plan) return;
    store.openPlan(planId);
    navigateTo(plan.selected ? 'plan' : 'candidates');
  };

  const exportAll = () => {
    const text = store.exportAllPlans();
    if (!text) {
      showToast('내보낼 계획이 없어요.', 'error');
      return;
    }
    const count = store.getState().plans.length;
    downloadText(`trip-planner-backup-${formatDate(new Date())}.json`, text);
    store.markBackupDone();
    showToast(`계획 ${count}개를 한 파일로 백업했어요. API 키는 포함되지 않아요.`, 'success');
    focusSelector('.saved-plans [data-action="export-all"]');
  };

  root.querySelectorAll<HTMLButtonElement>('[data-action="new-plan"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.beginNewPlanInput();
      navigateTo('input');
    });
  });

  qs<HTMLButtonElement>(root, '[data-action="load-example"]')?.addEventListener('click', () => {
    void runLoadExample();
  });

  root.querySelectorAll<HTMLButtonElement>('[data-action="export-all"]').forEach((btn) => {
    btn.addEventListener('click', exportAll);
  });

  qs<HTMLButtonElement>(root, '[data-action="import-plan"]')?.addEventListener('click', () => {
    qs<HTMLInputElement>(root, '#import-file')?.click();
  });

  qs<HTMLButtonElement>(root, '[data-action="import-share"]')?.addEventListener('click', () => {
    openImportShareDialog();
  });

  qs<HTMLButtonElement>(root, '[data-action="print-compare"]')?.addEventListener('click', () => {
    store.setPrintTemplate('compare');
    navigateTo('print');
  });

  qs<HTMLInputElement>(root, '#import-file')?.addEventListener('change', (event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      let kind: unknown;
      try {
        kind = (JSON.parse(text) as { kind?: unknown }).kind;
      } catch {
        kind = undefined;
      }
      if (kind === 'bundle') {
        const bundle = store.importPlanBundle(text);
        if (bundle.ok) {
          const extra = [
            bundle.skipped > 0 ? `자리가 부족해 ${bundle.skipped}개는 건너뛰었어요.` : '',
            bundle.renamed > 0 ? `ID가 겹친 ${bundle.renamed}개는 새 ID로 저장했어요.` : '',
          ]
            .filter(Boolean)
            .join(' ');
          showToast(`전체 백업에서 계획 ${bundle.added}개를 가져왔어요.${extra ? ` ${extra}` : ''}`, 'success');
          focusSelector('.plan-card [data-action="open-plan"]');
        } else {
          showToast(bundle.reason, 'error');
        }
      } else {
        const result = store.importPlan(text);
        if (result.ok) {
          showToast(`"${result.plan.input.groupAlias || '이름 없는 모둠'}" 계획을 가져왔어요.`, 'success');
          focusSelector('.plan-card [data-action="open-plan"]');
        } else {
          showToast(result.reason, 'error');
        }
      }
      input.value = '';
    };
    reader.onerror = () => {
      showToast('파일을 읽지 못했어요. 다시 시도해 주세요.', 'error');
      input.value = '';
    };
    reader.readAsText(file);
  });

  root.querySelectorAll<HTMLButtonElement>('[data-action="open-plan"]').forEach((btn) => {
    btn.addEventListener('click', () => openPlan(btn.dataset.planId ?? ''));
  });

  root.querySelectorAll<HTMLButtonElement>('[data-action="rename-plan"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const planId = btn.dataset.planId ?? '';
      const plan = store.getPlanById(planId);
      if (!plan) return;
      void promptDialog({
        title: '계획 이름 바꾸기',
        message: '모둠 별칭이나 계획 이름으로 쓸 수 있어요.',
        label: '모둠 별칭 / 계획 이름',
        value: plan.input.groupAlias,
        placeholder: '예: 2학년 3반 2모둠',
        maxLength: 20,
        helper: '20자까지 쓸 수 있어요. 학생 이름·연락처는 넣지 마세요.',
        confirmLabel: '이름 저장',
      }).then((value) => {
        if (value === null) return;
        const result = store.renamePlan(planId, value);
        if (result.ok) {
          showToast('계획 이름을 바꿨어요.', 'success');
          focusSelector('.plan-card [data-action="rename-plan"]');
        } else if (result.reason === 'empty') showToast('이름을 한 글자 이상 입력해 주세요.', 'error');
      });
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-action="duplicate-plan"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const result = store.duplicatePlan(btn.dataset.planId ?? '');
      if (result.ok) {
        showToast('계획을 복제했어요. 복제본은 "작성 중"으로 표시돼요.', 'success');
        focusSelector('.plan-card [data-action="open-plan"]');
      } else if (result.reason === 'limit') {
        const limit = store.getPlanLimit();
        const note = store.getState().plans.length > limit ? ` 교실 모드를 끄면 새 계획은 ${limit}개 이하일 때만 추가할 수 있어요.` : '';
        showToast(`계획은 최대 ${limit}개까지 저장할 수 있어요. 하나를 삭제한 뒤 복제해 주세요.${note}`, 'error');
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-action="export-plan"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const planId = btn.dataset.planId ?? '';
      const plan = store.getPlanById(planId);
      const text = store.exportPlan(planId);
      if (!plan || !text) return;
      downloadText(exportFilename(plan), text);
      showToast('계획 파일을 내보냈어요. API 키는 포함되지 않아요.', 'success');
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-action="delete-plan"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const planId = btn.dataset.planId ?? '';
      const plan = store.getPlanById(planId);
      if (!plan) return;
      void confirmDialog({
        title: '계획을 삭제할까요?',
        message: `"${planTitle(plan)}" 계획을 이 기기에서 지워요.`,
        detail: '삭제한 계획은 되돌릴 수 없어요. 필요하면 먼저 전체 내보내기로 백업해 주세요.',
        confirmLabel: '삭제하기',
        danger: true,
      }).then((ok) => {
        if (!ok) return;
        if (store.deletePlan(planId)) {
          showToast('계획을 삭제했어요.', 'success');
          if (!focusSelector('.plan-card [data-action="open-plan"]')) focusSelector('[data-action="new-plan"]');
        }
      });
    });
  });
}
