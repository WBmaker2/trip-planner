import './styles/main.css';
import './styles/print.css';
import { registerSW } from 'virtual:pwa-register';
import { navigateTo, parseRoute, routeTitle, type RouteName } from './app/router';
import * as store from './app/store';
import { applyDocumentSettings } from './app/theme';
import { renderCandidates } from './ui/candidates';
import { openDataInfoDialog } from './ui/data-info';
import { showToast } from './ui/dom';
import { renderHome } from './ui/home';
import { ICON_SPRITE } from './ui/icons';
import { renderInput } from './ui/input-form';
import { disposePlanView, renderPlan } from './ui/plan-view';
import { renderPrint } from './ui/print-plan';
import { renderSettings } from './ui/settings';
import { openShortcutsDialog } from './ui/shortcuts-dialog';
import { closeStopEditorDialogs } from './ui/stop-editor';
import { openUpdateLogDialog } from './ui/update-log';

const appRootEl = document.getElementById('app');
if (!appRootEl) throw new Error('#app 요소를 찾을 수 없습니다.');
const appRoot: HTMLElement = appRootEl;

// 아이콘 심볼은 한 번만 주입하고 모든 화면에서 <use href="#icon-...">로 참조한다.
document.body.insertAdjacentHTML('afterbegin', `<div class="icon-sprite-host">${ICON_SPRITE}</div>`);

let currentRoute: RouteName | null = null;

function closeDialogsForRouteChange(): void {
  document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach((dialog) => {
    document.body.classList.remove('print-role-cards');
    dialog.close();
  });
}

function pageTitle(route: RouteName): string {
  return route === 'home' ? '모둠 여행 플래너' : `${routeTitle(route)} · 모둠 여행 플래너`;
}

function renderRoute(focusMain: boolean): void {
  const route = parseRoute();
  const routeChanged = route.name !== currentRoute;

  if (routeChanged) {
    disposePlanView();
    closeStopEditorDialogs();
    closeDialogsForRouteChange();
  }
  currentRoute = route.name;
  document.title = pageTitle(route.name);
  applyDocumentSettings(store.getState().settings);

  switch (route.name) {
    case 'input':
      renderInput(appRoot);
      break;
    case 'candidates':
      renderCandidates(appRoot);
      break;
    case 'plan':
      renderPlan(appRoot);
      break;
    case 'print':
      renderPrint(appRoot);
      break;
    case 'settings':
      renderSettings(appRoot);
      break;
    case 'home':
    default:
      renderHome(appRoot);
      break;
  }

  if (routeChanged && focusMain) {
    window.scrollTo(0, 0);
    // 화면이 바뀌면 본문 랜드마크로 포커스를 옮겨 스크린리더가 새 화면을 바로 읽게 한다.
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }
}

// 헤더·푸터의 공통 모달 버튼은 #app에 이벤트 위임으로 한 번만 연결한다.
appRoot.addEventListener('click', (event) => {
  const target = (event.target as Element | null)?.closest<HTMLElement>('[data-shell-action]');
  if (!target) return;
  const action = target.dataset.shellAction;
  if (action === 'data-info') openDataInfoDialog();
  else if (action === 'update-log') openUpdateLogDialog();
  else if (action === 'shortcuts') openShortcutsDialog();
});

// 해시 라우터: 경로가 바뀌면 지도·모달을 정리하고 새 화면을 그린 뒤 본문으로 포커스를 옮긴다.
window.addEventListener('hashchange', () => {
  renderRoute(true);
});

// 상태가 바뀌면 현재 화면을 다시 그린다. 입력 폼은 작성 중인 값을 지키기 위해 구독 재렌더를 하지 않는다.
store.subscribe(() => {
  applyDocumentSettings(store.getState().settings);
  if (currentRoute === 'input') return;
  renderRoute(false);
});

window.addEventListener('online', () => {
  if (currentRoute !== 'input' && currentRoute !== 'settings') store.refresh();
});
window.addEventListener('offline', () => {
  if (currentRoute !== 'input' && currentRoute !== 'settings') store.refresh();
});

// ───────────────────────── 키보드 단축키 ─────────────────────────

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function hasOpenDialog(): boolean {
  return Boolean(document.querySelector('dialog[open]'));
}

window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.altKey) return;
  if (isTypingTarget(event.target)) return;
  const dialogOpen = hasOpenDialog();
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key;

  if (key === '?' && !mod && !dialogOpen) {
    event.preventDefault();
    openShortcutsDialog();
    return;
  }
  if (dialogOpen) return;

  if (mod && key.toLowerCase() === 'z' && currentRoute === 'plan') {
    event.preventDefault();
    const action = event.shiftKey ? 'redo-plan' : 'undo-plan';
    const button = document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (button && !button.disabled) button.click();
    return;
  }
  if (mod) return;

  const lower = key.toLowerCase();
  if (lower === 'n' && currentRoute === 'home') {
    event.preventDefault();
    store.beginNewPlanInput();
    navigateTo('input');
    return;
  }
  if (currentRoute === 'plan') {
    if (lower === 'm') {
      event.preventDefault();
      document.querySelector<HTMLButtonElement>('.plan-toolbar [data-action="toggle-map"]')?.click();
    } else if (lower === 's') {
      event.preventDefault();
      document.querySelector<HTMLButtonElement>('[data-action="save-plan"]')?.click();
    } else if (lower === 'p') {
      event.preventDefault();
      const button = document.querySelector<HTMLButtonElement>('[data-action="open-print"]');
      if (button && !button.disabled) button.click();
    }
  }
});

const initialHash = window.location.hash;
if (!initialHash || initialHash === '#' || initialHash === '#/') {
  // 첫 진입도 #/home 주소로 맞춰 새로고침·뒤로가기 동작을 일관되게 한다.
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/home`);
}
renderRoute(false);

// ───────────────────────── PWA 서비스 워커 ─────────────────────────

function showUpdateBanner(onReload: () => void): void {
  const banner = document.getElementById('update-banner');
  if (!banner) return;
  banner.hidden = false;
  const reloadBtn = document.getElementById('update-reload');
  const dismissBtn = document.getElementById('update-dismiss');
  const onReloadClick = () => {
    if (reloadBtn instanceof HTMLButtonElement) {
      reloadBtn.disabled = true;
      reloadBtn.textContent = '새로고침 중…';
    }
    onReload();
  };
  if (reloadBtn) {
    reloadBtn.onclick = onReloadClick;
  }
  if (dismissBtn) {
    dismissBtn.onclick = () => {
      banner.hidden = true;
    };
  }
}

// 빌드된 앱에서만 서비스 워커를 등록한다. 지도 타일과 AI 요청은 캐시하지 않는다.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  try {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        showUpdateBanner(() => {
          void updateSW(true);
        });
      },
      onOfflineReady() {
        showToast('오프라인에서도 사용할 수 있도록 준비했어요. 지도와 AI만 인터넷이 필요해요.', 'success');
      },
    });
  } catch {
    // 서비스 워커 등록 실패는 앱 사용을 막지 않는다.
  }
}
