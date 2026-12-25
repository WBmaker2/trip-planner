import updateLogRaw from '../../docs/UPDATELOG.md?raw';
import { overlayRoot } from './dialogs';
import { escapeHtml } from './dom';
import { icon } from './icons';

function inlineMarkdown(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

type LogBlock = { date: string | null; body: string };

function splitLogBlocks(markdown: string): LogBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: LogBlock[] = [];
  let current: LogBlock = { date: null, body: '' };
  let hasContent = false;
  for (const line of lines) {
    if (/^#\s+/.test(line)) continue; // 문서 제목은 모달 제목으로 대체
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      if (hasContent) blocks.push(current);
      current = { date: heading[1].trim(), body: '' };
      hasContent = true;
      continue;
    }
    current.body += `${line}\n`;
    if (line.trim()) hasContent = true;
  }
  if (hasContent) blocks.push(current);
  return blocks;
}

/** 업데이트 내역 마크다운을 안전한 HTML로 바꾼다. 날짜 섹션은 오래된 날짜부터(제작일 → 최신) 보여 준다. */
export function renderUpdateLogMarkdown(markdown: string): string {
  const blocks = splitLogBlocks(markdown);
  const allDates = blocks.length > 0 && blocks.every((b) => b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date));
  if (allDates) blocks.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));

  return blocks
    .map((block) => {
      const lines = block.body.split('\n');
      let html = '';
      let inList = false;
      let paragraph: string[] = [];

      const flushParagraph = () => {
        if (paragraph.length === 0) return;
        html += `<p>${inlineMarkdown(paragraph.join(' '))}</p>`;
        paragraph = [];
      };
      const closeList = () => {
        if (!inList) return;
        html += '</ul>';
        inList = false;
      };

      for (const rawLine of lines) {
        const line = rawLine.replace(/\s+$/, '');
        if (!line.trim()) {
          flushParagraph();
          continue;
        }
        const nested = /^\s{2,}-\s+(.*)$/.exec(line);
        if (nested) {
          flushParagraph();
          if (!inList) {
            html += '<ul class="log-list">';
            inList = true;
          }
          html += `<li class="log-subitem">${inlineMarkdown(nested[1])}</li>`;
          continue;
        }
        const bullet = /^-\s+(.*)$/.exec(line);
        if (bullet) {
          flushParagraph();
          if (!inList) {
            html += '<ul class="log-list">';
            inList = true;
          }
          html += `<li>${inlineMarkdown(bullet[1])}</li>`;
          continue;
        }
        closeList();
        paragraph.push(line.trim());
      }
      flushParagraph();
      closeList();

      const dateLabel = block.date ? inlineMarkdown(block.date) : '';
      return `<section class="log-entry">${dateLabel ? `<h3 class="log-date">${dateLabel}</h3>` : ''}${html}</section>`;
    })
    .join('');
}

/** 업데이트 내역 모달: 처음 만든 날부터 지금까지의 과정을 날짜순으로 보여 준다. */
export function openUpdateLogDialog(): void {
  const existing = document.querySelector<HTMLDialogElement>('dialog[data-dialog="update-log"]');
  if (existing) {
    existing.focus();
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'modal update-log-dialog';
  dialog.dataset.dialog = 'update-log';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'update-log-title');
  dialog.innerHTML = `
    <div class="modal-card modal-card--wide">
      <header class="modal-head">
        <div>
          <p class="eyebrow">만들어 온 과정</p>
          <h2 id="update-log-title">업데이트 내역</h2>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="업데이트 내역 닫기">${icon('x')}</button>
      </header>
      <p class="modal-sub">처음 만든 날부터 지금까지 어떤 점이 바뀌었는지 날짜순으로 정리했어요.</p>
      <div class="modal-scroll updatelog-body">
        ${renderUpdateLogMarkdown(updateLogRaw)}
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" data-close>닫기</button>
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
