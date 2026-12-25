import { expect, test, type Page } from '@playwright/test';

const API_KEY = 'AIzaTESTKEY123456';
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

async function resetApp(page: Page): Promise<void> {
  await page.goto('/#/home');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await expect(page.locator('#hero-title')).toContainText('우리 모둠만의 하루를');
}

async function loadExamplePlan(page: Page): Promise<void> {
  await resetApp(page);
  await page.getByRole('button', { name: '예시 계획 불러오기' }).click();
  await expect(page).toHaveURL(/#\/plan$/);
  await expect(page.locator('#plan-title')).toHaveText('예시 모둠');
}

type FormOptions = {
  alias?: string;
  days?: '1' | '2' | '3';
  region?: string;
  budgetMan?: string;
  bus?: boolean;
  styles?: string[];
};

async function createPlanViaForm(page: Page, options: FormOptions = {}): Promise<void> {
  await resetApp(page);
  await page.getByRole('button', { name: '새 여행 계획 만들기' }).click();
  await expect(page).toHaveURL(/#\/input$/);

  if (options.alias) await page.fill('#group-alias', options.alias);
  if (options.days) {
    await page.locator(`label.seg-option:has(input[name="days"][value="${options.days}"])`).click();
  }
  if (options.bus) {
    await page.locator('label.choice-card').filter({ hasText: '버스(전세버스 가정)' }).click();
  }
  if (options.region) await page.selectOption('#departure-region', { label: options.region });
  if (options.budgetMan) await page.fill('#budget-input', options.budgetMan);
  for (const style of options.styles ?? []) {
    await page.locator('label.chip').filter({ hasText: style }).click();
  }

  await page.getByRole('button', { name: '일정 만들기' }).click();
  await expect(page).toHaveURL(/#\/candidates$/);
  await expect(page.locator('h1')).toContainText('세 가지 코스');
}

async function openBudgetCourse(page: Page): Promise<void> {
  await page.locator('.candidate-card--budget').getByRole('button', { name: /이 코스 자세히 보기/ }).click();
  await expect(page).toHaveURL(/#\/plan$/);
  await expect(page.locator('#plan-title')).toBeVisible();
}

test.describe('기본 흐름', () => {
  test('홈 → 조건 입력 → 후보 3개 → 일정 상세 → 저장·새로고침 유지', async ({ page }) => {
    await resetApp(page);
    await expect(page.locator('.pack-banner')).toContainText('예시 장소 데이터 · 실제 장소 정보가 아님');
    await expect(page.getByRole('button', { name: '새 여행 계획 만들기' })).toBeVisible();
    await expect(page.getByRole('button', { name: '예시 계획 불러오기' })).toBeVisible();

    await page.getByRole('button', { name: '새 여행 계획 만들기' }).click();
    await expect(page).toHaveURL(/#\/input$/);
    await page.fill('#group-alias', '2학년 3반 2모둠');
    await page.locator('label.chip').filter({ hasText: '역사·문화' }).click();
    await page.locator('label.chip').filter({ hasText: '자연·체험' }).click();
    await expect(page.locator('#style-help-text')).toContainText('2개 선택됨');

    await page.getByRole('button', { name: '일정 만들기' }).click();
    await expect(page).toHaveURL(/#\/candidates$/);
    await expect(page.locator('.candidate-card')).toHaveCount(3);
    await expect(page.locator('.candidate-title')).toHaveText(['핵심 알찬 코스', '여유 감성 코스', '알뜰 도보 코스']);
    await expect(page.locator('.candidate-footnote')).toContainText('직선거리');

    await openBudgetCourse(page);
    await expect(page.locator('#plan-title')).toHaveText('2학년 3반 2모둠');
    await expect(page.locator('.day-card')).toHaveCount(1);
    await expect(page.locator('.stop-row:not(.meal-row)')).toHaveCount(3);
    await expect(page.locator('.cost-total-row td')).toContainText('원');
    await expect(page.locator('.sources-card')).toContainText('예시 장소 데이터');
    await expect(page.locator('.sources-card')).toContainText('공식 현장체험학습 기안서가 아니며');
    await expect(page.locator('.sources-card')).toContainText('직선거리');

    await page.getByRole('button', { name: '계획 저장' }).click();
    await expect(page.locator('[data-action="save-plan"]')).toContainText('저장됨');
    await page.locator('.safety-list li').nth(0).click();
    await expect(page.locator('#safety-count')).toHaveText('1/10');

    await page.reload();
    await expect(page.locator('#plan-title')).toHaveText('2학년 3반 2모둠');
    await expect(page.locator('#safety-count')).toHaveText('1/10');
    await expect(page.locator('.stop-row:not(.meal-row)')).toHaveCount(3);
    await expect(page.locator('[data-action="save-plan"]')).toContainText('저장됨');
  });

  test('다른 조합 보기는 시드를 바꿔 후보 3개를 다시 만든다', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('.plan-topbar a', { hasText: '후보 비교' }).click();
    await expect(page).toHaveURL(/#\/candidates$/);
    const before = (await page.locator('.route-stops').allTextContents()).join('|');
    await page.locator('[data-action="regenerate-candidates"]').click();
    await expect(page.locator('.candidate-card')).toHaveCount(3);
    await expect
      .poll(async () => (await page.locator('.route-stops').allTextContents()).join('|'))
      .not.toBe(before);
  });
});

test.describe('일정 편집·가정값·경고', () => {
  test('장소 추가·교체·이동·빼기와 숙박비 0원 경고가 즉시 반영된다', async ({ page }) => {
    await createPlanViaForm(page, {
      alias: '수학여행 A모둠',
      days: '2',
      region: '강원',
      budgetMan: '12',
      bus: true,
      styles: ['과학·기술', '활동·레포츠'],
    });
    await openBudgetCourse(page);
    await expect(page.locator('#plan-title')).toHaveText('수학여행 A모둠');
    await expect(page.locator('.day-card')).toHaveCount(2);
    const day2 = page.locator('.day-card').nth(1);
    await expect(day2.locator('.stop-row:not(.meal-row)')).toHaveCount(3);

    // 장소 추가 → 4곳, 추가 버튼 비활성
    await day2.locator('[data-action="open-add-stop"]').click();
    const addDialog = page.locator('dialog[data-dialog="add-stop"]');
    await expect(addDialog).toBeVisible();
    await addDialog.locator('.replace-option button:not([disabled])').first().click();
    await expect(addDialog).toHaveCount(0);
    await expect(day2.locator('.stop-row:not(.meal-row)')).toHaveCount(4);
    await expect(day2.locator('.day-foot button')).toBeDisabled();
    await expect(day2.locator('.day-foot .small-note')).toContainText('하루 최대 4곳');

    // 장소 교체 → 비용 변화
    const totalBeforeReplace = (await page.locator('.cost-total-row td').textContent()) ?? '';
    await day2.locator('.stop-row:not(.meal-row)').nth(1).locator('[data-action="open-replace-stop"]').click();
    const replaceDialog = page.locator('dialog[data-dialog="replace-stop"]');
    await expect(replaceDialog).toBeVisible();
    await expect(replaceDialog.locator('.replace-option')).toHaveCount(2);
    await replaceDialog.locator('.replace-option').first().locator('button').click();
    await expect(replaceDialog).toHaveCount(0);
    await expect(day2.locator('.stop-row:not(.meal-row) h3').nth(1)).toContainText('레포츠');
    await expect(page.locator('.cost-total-row td')).not.toHaveText(totalBeforeReplace);

    // 위로 이동
    const namesBeforeMove = await day2.locator('.stop-row:not(.meal-row) h3').allTextContents();
    await day2.locator('.stop-row:not(.meal-row)').nth(2).locator('[data-action="move-stop-up"]').click();
    await expect(day2.locator('.stop-row:not(.meal-row) h3').nth(1)).toHaveText(namesBeforeMove[2]);
    await expect(day2.locator('.stop-row:not(.meal-row) h3').nth(2)).toHaveText(namesBeforeMove[1]);

    // 빼기 → 3곳, 추가 버튼 다시 활성
    await day2.locator('.stop-row[data-place-id="sample-capital-03"] [data-action="remove-stop"]').click();
    await expect(day2.locator('.stop-row:not(.meal-row)')).toHaveCount(3);
    await expect(day2.locator('.day-foot button')).toBeEnabled();

    // 가정값: 숙박비 0원 → lodging-zero 경고, 50,000원 복구 → 경고 사라짐
    await page.locator('.plan-toolbar [data-action="toggle-assumptions"]').click();
    await expect(page.locator('#assumptions-panel')).toBeVisible();
    const totalBeforeLodging = (await page.locator('.cost-total-row td').textContent()) ?? '';
    await page.fill('#assumption-lodgingPerNight', '0');
    await expect(page.locator('.warning-item', { hasText: '숙박비 가정이 0원이에요' })).toBeVisible();
    await expect(page.locator('.cost-table tbody tr').filter({ hasText: '숙박비' })).toContainText('0원');
    await expect(page.locator('.cost-total-row td')).not.toHaveText(totalBeforeLodging);
    await expect(page.locator('#assumptions-panel')).toBeVisible();

    await page.fill('#assumption-lodgingPerNight', '50000');
    await expect(page.locator('.warning-item', { hasText: '숙박비 가정이 0원이에요' })).toHaveCount(0);
    await expect(page.locator('.cost-total-row td')).toHaveText(totalBeforeLodging);
  });
});

test.describe('지도', () => {
  test('지도 보기: Leaflet 동적 로드, 번호 마커·직선·출처, 일정 목록 유지', async ({ page }) => {
    await page.route('https://tile.openstreetmap.org/**', (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG }),
    );
    await loadExamplePlan(page);
    await page.locator('.plan-toolbar [data-action="toggle-map"]').click();
    await expect(page.locator('.map-canvas .leaflet-container')).toBeVisible();
    await expect(page.locator('.trip-marker')).toHaveCount(3);
    await expect(page.locator('.trip-marker').first()).toHaveText('1');
    await expect(page.locator('.leaflet-overlay-pane path')).toHaveCount(1);
    await expect(page.locator('.leaflet-control-attribution')).toContainText('OpenStreetMap');
    await expect(page.locator('.map-legend')).toContainText('실제 도로나 길찾기 경로가 아니에요');
    await expect(page.locator('.map-host')).toHaveAttribute('aria-label', '일정 장소 지도(시각 정보, 아래 목록과 동일)');
    await expect(page.locator('.stop-row:not(.meal-row)')).toHaveCount(3);
  });

  test('타일 실패 3회 이상이면 폴백 메시지와 일정 목록을 보여 준다', async ({ page }) => {
    await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
    await loadExamplePlan(page);
    await page.locator('.plan-toolbar [data-action="toggle-map"]').click();
    await expect(page.locator('.map-fallback')).toContainText('지도를 불러올 수 없어요. 아래 일정 목록을 확인하세요.');
    await expect(page.locator('.map-canvas')).toHaveCount(0);
    await expect(page.locator('.stop-row:not(.meal-row)')).toHaveCount(3);
  });

  test('오프라인에서는 AI 버튼이 비활성화되고 지도는 목록 폴백을 보여 준다', async ({ page, context }) => {
    await loadExamplePlan(page);
    await expect(page.locator('[data-action="open-ai"]')).toBeDisabled();
    await expect(page.locator('#ai-disabled-reason')).toContainText('Gemini API 키');
    await context.setOffline(true);
    await expect(page.locator('#ai-disabled-reason')).toContainText('온라인 연결');
    await expect(page.locator('[data-action="open-ai"]')).toBeDisabled();
    await page.locator('.plan-toolbar [data-action="toggle-map"]').click();
    await expect(page.locator('.map-fallback')).toContainText('지도를 불러올 수 없어요. 아래 일정 목록을 확인하세요.');
    await expect(page.locator('.offline-map-svg')).toBeVisible();
    await expect(page.locator('.offline-map-marker')).toHaveCount(3);
    await expect(page.locator('.offline-map-svg polyline')).toHaveCount(1);
    await expect(page.locator('.offline-map-caption')).toContainText('오프라인 약도');
    await expect(page.locator('.stop-row:not(.meal-row)')).toHaveCount(3);
    await context.setOffline(false);
  });
});

test.describe('AI 일정 조정', () => {
  test('요청 전송 동의·미리보기·취소·적용과 요청 데이터 보호', async ({ page }) => {
    await page.addInitScript((key) => {
      sessionStorage.setItem('trip-planner:v1:apiKey', key);
    }, API_KEY);
    await loadExamplePlan(page);
    await expect(page.locator('[data-action="open-ai"]')).toBeEnabled();

    const requests: { url: string; headers: Record<string, string>; body: string }[] = [];
    const aiText = JSON.stringify({
      days: [{ day: 1, placeIds: ['sample-capital-02', 'sample-capital-04', 'sample-capital-05'] }],
      note: '점심은 시장에서, 오후는 미술관 실내로 바꿨어요.',
    });
    await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      const req = route.request();
      requests.push({ url: req.url(), headers: req.headers(), body: req.postData() ?? '' });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ candidates: [{ content: { parts: [{ text: aiText }] } }] }),
      });
    });

    await page.locator('[data-action="open-ai"]').click();
    const dialog = page.locator('dialog[data-dialog="ai-adjust"]');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-ai-submit]')).toBeDisabled();
    await page.fill('#ai-request', '점심은 시장에서 먹고 오후는 실내로 바꿔 줘');
    await page.locator('#ai-consent').check();
    await expect(dialog.locator('[data-ai-submit]')).toBeEnabled();
    await dialog.locator('[data-ai-submit]').click();

    await expect(dialog.locator('.ai-preview')).toBeVisible();
    await expect(dialog.locator('.ai-note')).toContainText('점심은 시장에서, 오후는 미술관 실내로 바꿨어요.');
    await expect(dialog.locator('.ai-cost-compare')).toContainText('19,250원');
    await expect(dialog.locator('.ai-cost-compare')).toContainText('25,300원');
    await expect(dialog.locator('.ai-warning-box')).toContainText('긴 이동');
    await expect(dialog.locator('[data-ai-preview-heading]')).toBeFocused();

    // 요청 데이터: 키는 헤더로만, 별칭·키는 본문에 없음
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toContain('/models/gemini-2.5-flash:generateContent');
    expect(requests[0].headers['x-goog-api-key']).toBe(API_KEY);
    expect(requests[0].body).not.toContain(API_KEY);
    expect(requests[0].body).not.toContain('예시 모둠');
    const geminiBody = JSON.parse(requests[0].body) as {
      contents: { parts: { text: string }[] }[];
      systemInstruction: { parts: { text: string }[] };
    };
    expect(geminiBody.systemInstruction.parts[0].text).toContain('using ONLY the provided candidate places');
    const payload = JSON.parse(geminiBody.contents[0].parts[0].text) as {
      input: { groupAlias: string };
      candidates: unknown[];
    };
    expect(payload.input.groupAlias).toBe('');
    expect(payload.candidates.length).toBeLessThanOrEqual(24);

    // 취소하면 원래 일정 유지
    await dialog.locator('[data-ai-cancel-preview]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.stop-row:not(.meal-row) h3')).toHaveText([
      '예시 공원 산책길 (서울)',
      '예시 전통시장 (서울)',
      '예시 역사관 (서울)',
    ]);
    await expect(page.locator('.plan-ai-note')).toHaveCount(0);

    // 다시 요청 → 적용하기
    await page.locator('[data-action="open-ai"]').click();
    await expect(dialog).toBeVisible();
    await page.fill('#ai-request', '점심은 시장에서 먹고 오후는 실내로 바꿔 줘');
    await page.locator('#ai-consent').check();
    await dialog.locator('[data-ai-submit]').click();
    await expect(dialog.locator('.ai-preview')).toBeVisible();
    await dialog.locator('[data-ai-apply]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.plan-ai-note')).toContainText('점심은 시장에서, 오후는 미술관 실내로 바꿨어요.');
    await expect(page.locator('.stop-row:not(.meal-row) h3')).toHaveText([
      '예시 공원 산책길 (서울)',
      '예시 전통시장 (서울)',
      '예시 미술관 (인천)',
    ]);
    await expect(page.locator('.cost-total-row td')).toHaveText('25,300원');
    await expect(page.locator('.warning-item', { hasText: '긴 이동' })).toBeVisible();
    expect(requests).toHaveLength(2);
  });

  test('후보 밖 장소 ID 응답은 1회 재요청 후 거부하고 원래 일정을 유지한다', async ({ page }) => {
    await page.addInitScript((key) => {
      sessionStorage.setItem('trip-planner:v1:apiKey', key);
    }, API_KEY);
    await loadExamplePlan(page);

    let calls = 0;
    const badText = JSON.stringify({ days: [{ day: 1, placeIds: ['invented-place'] }], note: 'bad' });
    await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
      calls += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ candidates: [{ content: { parts: [{ text: badText }] } }] }),
      });
    });

    await page.locator('[data-action="open-ai"]').click();
    const dialog = page.locator('dialog[data-dialog="ai-adjust"]');
    await page.fill('#ai-request', '아무거나 바꿔 줘');
    await page.locator('#ai-consent').check();
    await dialog.locator('[data-ai-submit]').click();

    await expect(dialog.locator('#ai-error')).toBeVisible();
    await expect(dialog.locator('#ai-error')).toHaveText('AI 제안을 정리하지 못했어요. 직접 장소를 바꿔 보세요.');
    expect(calls).toBe(2);
    await expect(dialog.locator('[data-ai-submit]')).toContainText('다시 시도');
    await expect(dialog.locator('.ai-preview')).toHaveCount(0);
    await dialog.locator('.icon-btn[data-ai-close]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.stop-row:not(.meal-row) h3')).toHaveText([
      '예시 공원 산책길 (서울)',
      '예시 전통시장 (서울)',
      '예시 역사관 (서울)',
    ]);
    await expect(page.locator('.cost-total-row td')).toHaveText('19,250원');
  });
});

test.describe('인쇄·역할 카드', () => {
  test('계획서 미리보기와 인쇄용 미디어에서 UI 숨김', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('.safety-list li').nth(0).click();
    await expect(page.locator('#safety-count')).toHaveText('1/10');
    await page.locator('[data-action="open-print"]').click();
    await expect(page).toHaveURL(/#\/print$/);
    const sheet = page.locator('.print-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('모둠 여행 계획서');
    await expect(sheet).toContainText('일자별 일정표');
    await expect(sheet).toContainText('예상 경비');
    await expect(sheet).toContainText('경고 요약');
    await expect(sheet).toContainText('안전 체크리스트');
    await expect(sheet).toContainText('1/10 확인 · 미확인 9개');
    await expect(sheet).toContainText('출처 · 기준일 · 안내');
    await expect(sheet).toContainText('교사 확인');
    await expect(sheet).toContainText('공식 현장체험학습 기안서가 아닙니다');
    await expect(page.locator('#print-now')).toBeVisible();

    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.app-header')).toBeHidden();
    await expect(page.locator('.app-footer')).toBeHidden();
    await expect(page.locator('.print-toolbar')).toBeHidden();
    await expect(sheet).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
  });

  test('역할 카드 4장 미리보기와 닫기', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('[data-action="open-role-cards"]').click();
    const dialog = page.locator('dialog[data-dialog="role-cards"]');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.role-card')).toHaveCount(4);
    await expect(dialog.locator('.role-card h3')).toHaveText(['길잡이', '예산 담당', '기록 담당', '안전 담당']);
    await expect(dialog.locator('.role-blank')).toHaveCount(8);
    await expect(dialog.locator('[data-print]')).toBeVisible();
    await dialog.getByRole('button', { name: '닫기' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('body')).not.toHaveClass(/print-role-cards/);
  });
});

test.describe('홈 관리·설정·접근성', () => {
  test('복제·이름 변경·삭제 2차 확인·내보내기·가져오기', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('a.brand').click();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator('.plan-card')).toHaveCount(1);

    await page.locator('.plan-card [data-action="duplicate-plan"]').first().click();
    await expect(page.locator('.plan-card')).toHaveCount(2);
    await expect(page.locator('.plan-card').first().locator('h3')).toHaveText('예시 모둠 복사본');

    await page.locator('.plan-card [data-action="rename-plan"]').first().click();
    const prompt = page.locator('dialog.prompt-dialog');
    await expect(prompt).toBeVisible();
    await page.fill('#prompt-input', '  우리 모둠 최종 계획  ');
    await prompt.getByRole('button', { name: '이름 저장' }).click();
    await expect(prompt).toHaveCount(0);
    await expect(page.locator('.plan-card').first().locator('h3')).toHaveText('우리 모둠 최종 계획');

    // 삭제 취소 → 유지
    await page.locator('.plan-card [data-action="delete-plan"]').first().click();
    const confirm = page.locator('dialog.confirm-dialog');
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: '취소' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.locator('.plan-card')).toHaveCount(2);

    // 내보내기 → API 키 없음
    const downloadPromise = page.waitForEvent('download');
    await page.locator('.plan-card [data-action="export-plan"]').first().click();
    const download = await downloadPromise;
    const filePath = await download.path();
    const fs = await import('node:fs/promises');
    const exported = await fs.readFile(filePath!, 'utf8');
    expect(exported).not.toContain('apiKey');
    expect(JSON.parse(exported)).toMatchObject({ app: 'trip-planner', version: 1 });

    // 가져오기 → 3번째 계획
    await page.setInputFiles('#import-file', {
      name: 'trip-plan.json',
      mimeType: 'application/json',
      buffer: Buffer.from(exported, 'utf8'),
    });
    await expect(page.locator('.plan-card')).toHaveCount(3);
    await expect(page.locator('#toast-region')).toContainText('가져왔어요');

    // 삭제 확인 → 2개
    await page.locator('.plan-card [data-action="delete-plan"]').first().click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: '삭제하기' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.locator('.plan-card')).toHaveCount(2);
  });

  test('설정: 테마·글자 크기·모션 줄이기·AI 키 저장과 삭제, 계획 5개 상한', async ({ page }) => {
    await resetApp(page);
    await page.locator('a[aria-label="설정"]').click();
    await expect(page).toHaveURL(/#\/settings$/);

    await page.locator('label.seg-option:has(input[name="theme"][value="dark"])').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.locator('label.seg-option:has(input[name="fontSize"][value="large"])').click();
    await expect(page.locator('html')).toHaveAttribute('data-font-size', 'large');
    await page.locator('label.switch-row:has(#setting-reduced-motion)').click();
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');

    await page.fill('#api-key-input', API_KEY);
    await page.locator('#api-key-form button[type="submit"]').click();
    await expect(page.locator('.key-status')).toContainText('AIza••••••••3456');
    await expect(page.locator('#api-key-input')).toHaveValue('');
    expect(await page.evaluate(() => sessionStorage.getItem('trip-planner:v1:apiKey'))).toBe(API_KEY);
    expect(await page.evaluate(() => localStorage.getItem('trip-planner:v1:apiKey'))).toBeNull();

    await page.locator('#api-key-clear').click();
    await expect(page.locator('.key-status')).toContainText('저장된 AI 키가 없어요');
    expect(await page.evaluate(() => sessionStorage.getItem('trip-planner:v1:apiKey'))).toBeNull();

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-font-size', 'large');
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');

    // 계획 5개 상한: 예시 계획 + 복제 4번 = 5개, 6번째 복제는 거부
    await page.goto('/#/home');
    await page.getByRole('button', { name: '예시 계획 불러오기' }).click();
    await expect(page.locator('#plan-title')).toBeVisible();
    await page.locator('a.brand').click();
    for (let i = 0; i < 4; i += 1) {
      await page.locator('.plan-card [data-action="duplicate-plan"]').first().click();
      await expect(page.locator('.plan-card')).toHaveCount(i + 2);
    }
    await expect(page.locator('.count-badge')).toHaveText('5/5');
    await page.locator('.plan-card [data-action="duplicate-plan"]').first().click();
    await expect(page.locator('.plan-card')).toHaveCount(5);
    await expect(page.locator('#toast-region')).toContainText('최대 5개');
  });

  test('모달은 Esc로 닫히고 원래 버튼으로 포커스가 돌아온다', async ({ page }) => {
    await loadExamplePlan(page);
    const dataInfoBtn = page.locator('header [data-shell-action="data-info"]');
    await dataInfoBtn.focus();
    await page.keyboard.press('Enter');
    const dialog = page.locator('dialog[data-dialog="data-info"]');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('예시 장소 데이터 · 실제 장소 정보가 아님');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(dataInfoBtn).toBeFocused();

    // 업데이트 내역 모달
    await page.getByRole('button', { name: '업데이트 내역' }).first().click();
    const logDialog = page.locator('dialog[data-dialog="update-log"]');
    await expect(logDialog).toBeVisible();
    await expect(logDialog.locator('.log-entry').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(logDialog).toHaveCount(0);
  });

  test('320px 폭에서도 가로 스크롤 없이 일정을 볼 수 있다', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await loadExamplePlan(page);
    await expect(page.locator('#plan-title')).toHaveText('예시 모둠');
    const widths = await page.evaluate(() => ({
      inner: window.innerWidth,
      doc: document.documentElement.scrollWidth,
    }));
    expect(widths.doc).toBeLessThanOrEqual(widths.inner + 1);
    await expect(page.locator('.cost-table')).toBeVisible();
    await expect(page.locator('.day-card')).toBeVisible();
  });
});

test.describe('PWA 오프라인', () => {
  test('서비스 워커 등록 후 오프라인 새로고침해도 계획이 유지된다', async ({ page, context }) => {
    await loadExamplePlan(page);
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page.locator('#plan-title')).toHaveText('예시 모둠');
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#plan-title')).toHaveText('예시 모둠');
    await expect(page.locator('.stop-row:not(.meal-row)')).toHaveCount(3);
    await expect(page.locator('.cost-total-row td')).toHaveText('19,250원');
    await expect(page.locator('[data-action="open-ai"]')).toBeDisabled();
    await context.setOffline(false);
  });
});


test.describe('v1.1 개선 기능', () => {
  test('하루 시작 시각 변경·실행 취소·다시 실행과 교체 전 차이 미리보기', async ({ page }) => {
    await loadExamplePlan(page);
    const undo = page.locator('[data-action="undo-plan"]');
    const redo = page.locator('[data-action="redo-plan"]');
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();

    await page.locator('[data-day-start]').fill('11:00');
    await page.locator('#plan-title').click();
    await expect(page.locator('.stop-row:not(.meal-row) .stop-time').first()).toHaveText('11:00');
    await expect(undo).toBeEnabled();
    await expect(page.locator('.day-meta')).toContainText('15:25');

    await undo.click();
    await expect(page.locator('[data-day-start]')).toHaveValue('09:30');
    await expect(page.locator('.stop-row:not(.meal-row) .stop-time').first()).toHaveText('09:30');
    await expect(redo).toBeEnabled();
    await redo.click();
    await expect(page.locator('[data-day-start]')).toHaveValue('11:00');
    await undo.click();
    await expect(page.locator('[data-day-start]')).toHaveValue('09:30');

    // 장소 바꾸기: 비용·경고 변화량과 운영 정보를 적용 전에 보여 준다
    await page.locator('.timeline > li:nth-child(3) [data-action="open-replace-stop"]').click();
    const dialog = page.locator('dialog[data-dialog="replace-stop"]');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.replace-delta').first()).toContainText('1인 비용');
    await expect(dialog.locator('.replace-hours').first()).toContainText('운영');
    await dialog.locator('.replace-option').first().locator('button').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.stop-row:not(.meal-row) h3').nth(1)).toContainText('과학관');
    await expect(undo).toBeEnabled();
  });

  test('공유 코드로 계획을 내보내고 다른 홈에서 가져온다', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('[data-action="share-plan"]').click();
    const dialog = page.locator('dialog[data-dialog="share-code"]');
    await expect(dialog).toBeVisible();
    const code = await page.locator('#share-code-output').inputValue();
    expect(code.startsWith('TP1.')).toBe(true);
    expect(code).not.toContain('apiKey');
    await dialog.locator('.icon-btn[data-close]').click();
    await expect(dialog).toHaveCount(0);

    await page.locator('a.brand').click();
    await expect(page).toHaveURL(/#\/home$/);
    await page.locator('[data-action="import-share"]').click();
    const importDialog = page.locator('dialog[data-dialog="import-share"]');
    await expect(importDialog).toBeVisible();
    await page.fill('#share-code-input', code);
    await importDialog.locator('button[type="submit"]').click();
    await expect(importDialog).toHaveCount(0);
    await expect(page.locator('.plan-card')).toHaveCount(2);
    await expect(page.locator('#toast-region')).toContainText('공유 코드로 가져왔어요');

    // 잘못된 코드는 오류를 보여 주고 계획 수를 늘리지 않는다
    await page.locator('[data-action="import-share"]').click();
    await page.fill('#share-code-input', 'TP1.broken');
    await importDialog.locator('button[type="submit"]').click();
    await expect(importDialog.locator('#share-import-error')).toBeVisible();
    await expect(page.locator('.plan-card')).toHaveCount(2);
    await page.keyboard.press('Escape');
  });

  test('전체 백업 내보내기·가져오기와 백업 알림', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('a.brand').click();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator('.backup-reminder')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.locator('.saved-plans .section-actions [data-action="export-all"]').click();
    const download = await downloadPromise;
    const filePath = await download.path();
    const fs = await import('node:fs/promises');
    const backupText = await fs.readFile(filePath!, 'utf8');
    const backup = JSON.parse(backupText) as { kind: string; plans: unknown[] };
    expect(backup.kind).toBe('bundle');
    expect(backup.plans).toHaveLength(1);
    expect(backupText).not.toContain('apiKey');
    await expect(page.locator('.backup-reminder')).toHaveCount(0);
    await expect(page.locator('#toast-region')).toContainText('한 파일로 백업했어요');

    // 같은 백업을 다시 가져오면 ID가 겹쳐 새 ID로 추가된다
    await page.setInputFiles('#import-file', {
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backupText, 'utf8'),
    });
    await expect(page.locator('.plan-card')).toHaveCount(2);
    await expect(page.locator('#toast-region')).toContainText('전체 백업에서 계획 1개를 가져왔어요');
  });

  test('설정: 고대비·교실 모드(12개)·AI 모델 선택', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('a[aria-label="설정"]').click();
    await expect(page).toHaveURL(/#\/settings$/);

    await page.locator('label.switch-row:has(#setting-high-contrast)').click();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
    await page.locator('label.switch-row:has(#setting-classroom-mode)').click();
    await expect(page.locator('#settings-data-title')).toBeVisible();
    await page.selectOption('#ai-model-select', 'gemini-2.5-pro');
    await expect(page.locator('#ai-model-select')).toHaveValue('gemini-2.5-pro');

    await page.locator('a.brand').click();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator('.count-badge')).toHaveText('1/12');
    await expect(page.locator('.saved-plans .eyebrow')).toContainText('교실 모드');
    await page.locator('a[aria-label="설정"]').click();
    await expect(page.locator('.info-grid--settings')).toContainText('최대 12개');
    await expect(page.locator('.info-grid--settings')).toContainText('계획 저장량');
  });

  test('인쇄 템플릿 3종 전환과 비교표', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('a.brand').click();
    await page.locator('.plan-card [data-action="duplicate-plan"]').first().click();
    await expect(page.locator('.plan-card')).toHaveCount(2);
    await page.locator('.saved-plans .section-actions [data-action="print-compare"]').click();
    await expect(page).toHaveURL(/#\/print$/);
    const compareSheet = page.locator('.print-sheet--compare');
    await expect(compareSheet).toBeVisible();
    await expect(compareSheet.locator('.compare-table tbody tr')).toHaveCount(2);
    await expect(compareSheet.locator('.rubric-table tbody tr')).toHaveCount(3);
    await expect(compareSheet).toContainText('교사 총평');
    await expect(page.locator('[data-print-template="compare"]')).toHaveAttribute('aria-pressed', 'true');

    await page.locator('[data-print-template="summary"]').click();
    const summarySheet = page.locator('.print-sheet--summary');
    await expect(summarySheet).toBeVisible();
    await expect(summarySheet).toContainText('1인 예상 합계');
    await expect(summarySheet.locator('.print-checklist li')).toHaveCount(10);
    await expect(page.locator('[data-print-template="summary"]')).toHaveAttribute('aria-pressed', 'true');

    await page.locator('[data-print-template="standard"]').click();
    await expect(page.locator('.print-sheet:not(.print-sheet--summary):not(.print-sheet--compare)')).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.print-toolbar')).toBeHidden();
    await expect(page.locator('.print-sheet')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
  });

  test('키보드 단축키: ? 도움말, N 새 계획, M 지도, Ctrl+Z 실행 취소', async ({ page }) => {
    await loadExamplePlan(page);
    await page.keyboard.press('?');
    const shortcuts = page.locator('dialog[data-dialog="shortcuts"]');
    await expect(shortcuts).toBeVisible();
    await expect(shortcuts.locator('.shortcut-row')).toHaveCount(8);
    await page.keyboard.press('Escape');
    await expect(shortcuts).toHaveCount(0);

    await page.keyboard.press('m');
    await expect(page.locator('#map-panel')).toBeVisible();
    await page.keyboard.press('m');
    await expect(page.locator('#map-panel')).toHaveCount(0);

    // 입력 칸 밖에서 Ctrl+Z → 하루 시작 시각 변경 취소
    await page.locator('[data-day-start]').fill('10:00');
    await page.locator('#plan-title').click();
    await expect(page.locator('.stop-row:not(.meal-row) .stop-time').first()).toHaveText('10:00');
    await page.locator('#plan-title').click();
    await page.keyboard.press('Control+z');
    await expect(page.locator('.stop-row:not(.meal-row) .stop-time').first()).toHaveText('09:30');

    await page.locator('a.brand').click();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator('#hero-title')).toContainText('우리 모둠만의 하루를');
    await page.keyboard.press('n');
    await expect(page).toHaveURL(/#\/input$/);
  });
});
