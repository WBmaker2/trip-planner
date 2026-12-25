import { overlayRoot } from './dialogs';
import { escapeHtml } from './dom';
import { icon } from './icons';

export type RoleCard = {
  id: string;
  title: string;
  mission: string;
  duties: string[];
  iconName: string;
};

export const ROLE_CARDS: RoleCard[] = [
  {
    id: 'guide',
    title: '길잡이',
    mission: '시간과 길을 확인해요',
    iconName: 'compass',
    duties: [
      '출발 전 날짜·시간·만날 곳을 확인해요.',
      '이동할 때 다음 장소와 가는 길을 확인해요.',
      '일정이 늦어지면 모둠에게 바로 알려요.',
    ],
  },
  {
    id: 'budget',
    title: '예산 담당',
    mission: '돈을 아껴 쓰고 지출을 기록해요',
    iconName: 'wallet',
    duties: [
      '출발 전 현금·교통카드와 예산을 확인해요.',
      '돈을 쓸 때마다 금액과 내용을 메모해요.',
      '영수증을 모아 모둠 예산과 비교해요.',
    ],
  },
  {
    id: 'recorder',
    title: '기록 담당',
    mission: '사진과 메모로 여행을 남겨요',
    iconName: 'camera',
    duties: [
      '장소에서 본 것과 배운 점을 짧게 메모해요.',
      '모둠이 함께 나온 사진을 남겨요.',
      '발표에 쓸 내용을 순서대로 정리해요.',
    ],
  },
  {
    id: 'safety',
    title: '안전 담당',
    mission: '인원을 세고 비상연락을 챙겨요',
    iconName: 'shield',
    duties: [
      '이동하기 전후로 모둠 인원을 세요.',
      '비상 연락처와 상비약 담당을 확인해요.',
      '화장실·휴식 때 함께 움직이자고 알려요.',
    ],
  },
];

function roleCardHtml(card: RoleCard, index: number): string {
  return `
    <article class="role-card role-card--${card.id}" aria-labelledby="role-title-${card.id}">
      <div class="role-card-top">
        <span class="role-card-brand">모둠 여행 플래너 · 역할 카드</span>
        <span class="role-card-num">${String(index + 1).padStart(2, '0')} / 04</span>
      </div>
      <div class="role-card-icon" aria-hidden="true">${icon(card.iconName)}</div>
      <p class="role-card-kicker">모둠 역할</p>
      <h3 id="role-title-${card.id}">${escapeHtml(card.title)}</h3>
      <p class="role-card-mission">${escapeHtml(card.mission)}</p>
      <h4>내가 할 일</h4>
      <ul class="role-duties">
        ${card.duties.map((duty) => `<li>${escapeHtml(duty)}</li>`).join('')}
      </ul>
      <div class="role-card-lines">
        <p><span>모둠 이름</span><span class="role-blank" aria-hidden="true"></span></p>
        <p><span>역할을 맡은 사람</span><span class="role-blank" aria-hidden="true"></span></p>
      </div>
      <p class="role-card-foot">여행 전에 모둠이 함께 읽고, 이름은 손으로 적어요.</p>
    </article>`;
}

/**
 * 모둠 역할 카드 4장(A4 4페이지) 미리보기 + 인쇄 모달.
 * 인쇄 중에는 body.print-role-cards 클래스로 앱 화면을 숨기고 카드만 출력한다.
 */
export function openRoleCardsDialog(): void {
  const existing = document.querySelector<HTMLDialogElement>('dialog[data-dialog="role-cards"]');
  if (existing) {
    existing.focus();
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'modal role-cards-dialog';
  dialog.dataset.dialog = 'role-cards';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'role-cards-title');
  dialog.innerHTML = `
    <div class="role-cards-toolbar no-print">
      <div>
        <p class="eyebrow">모둠 역할 카드</p>
        <h2 id="role-cards-title">역할 카드 4장 인쇄</h2>
        <p class="modal-sub">길잡이·예산 담당·기록 담당·안전 담당, A4 4장이에요. 이름은 손으로 적어요.</p>
      </div>
      <div class="role-cards-toolbar-actions">
        <button type="button" class="btn btn-primary" data-print>${icon('printer')}인쇄하기</button>
        <button type="button" class="btn btn-ghost" data-close>닫기</button>
      </div>
    </div>
    <div class="role-cards-sheet">
      ${ROLE_CARDS.map(roleCardHtml).join('')}
    </div>
  `;

  const close = () => {
    if (dialog.open) dialog.close();
  };
  dialog.querySelectorAll<HTMLElement>('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  dialog.querySelector<HTMLButtonElement>('[data-print]')?.addEventListener('click', () => {
    window.print();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener('close', () => {
    document.body.classList.remove('print-role-cards');
    dialog.remove();
  });

  document.body.classList.add('print-role-cards');
  overlayRoot().appendChild(dialog);
  dialog.showModal();
  dialog.querySelector<HTMLButtonElement>('[data-print]')?.focus();
}
