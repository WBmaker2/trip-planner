import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];

// 모달이 열릴 때의 짧은 페이드 인 애니메이션 중에는 색 대비가 일시적으로 낮게 계산될 수 있어
// 접근성 검사는 모션 줄이기 설정으로 애니메이션을 즉시 끝낸 뒤 측정한다.
test.use({ reducedMotion: 'reduce' });

async function expectNoAxeViolations(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.slice(0, 3).map((n) => n.target),
  }));
  expect(summary, `${label} 접근성 위반`).toEqual([]);
}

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

test.describe('접근성 자동 검사 (axe, WCAG 2.1 AA)', () => {
  test('홈·조건 입력 화면', async ({ page }) => {
    await resetApp(page);
    await expectNoAxeViolations(page, '홈');
    await page.getByRole('button', { name: '새 여행 계획 만들기' }).click();
    await expect(page).toHaveURL(/#\/input$/);
    await expectNoAxeViolations(page, '조건 입력');
  });

  test('후보 비교·일정 상세·교체 모달·단축키 모달', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('.plan-topbar a', { hasText: '후보 비교' }).click();
    await expect(page).toHaveURL(/#\/candidates$/);
    await expect(page.locator('.candidate-card')).toHaveCount(3);
    await expectNoAxeViolations(page, '후보 비교');

    await page.locator('.candidate-card--budget [data-action="select-candidate"]').click();
    await expect(page).toHaveURL(/#\/plan$/);
    await expectNoAxeViolations(page, '일정 상세');

    await page.locator('.timeline > li:nth-child(3) [data-action="open-replace-stop"]').click();
    await expect(page.locator('dialog[data-dialog="replace-stop"]')).toBeVisible();
    await expectNoAxeViolations(page, '장소 바꾸기 모달');
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[data-dialog="replace-stop"]')).toHaveCount(0);

    await page.keyboard.press('?');
    await expect(page.locator('dialog[data-dialog="shortcuts"]')).toBeVisible();
    await expectNoAxeViolations(page, '단축키 모달');
    await page.keyboard.press('Escape');
  });

  test('설정·인쇄 템플릿', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('a[aria-label="설정"]').click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expectNoAxeViolations(page, '설정');

    await page.goto('/#/print');
    await expect(page.locator('.print-sheet')).toBeVisible();
    await expectNoAxeViolations(page, '표준 인쇄 미리보기');
    await page.locator('[data-print-template="summary"]').click();
    await expect(page.locator('.print-sheet--summary')).toBeVisible();
    await expectNoAxeViolations(page, '1장 요약본');
    await page.locator('[data-print-template="compare"]').click();
    await expect(page.locator('.print-sheet--compare')).toBeVisible();
    await expectNoAxeViolations(page, '비교표·루브릭');
  });

  test('고대비 테마 홈·일정', async ({ page }) => {
    await loadExamplePlan(page);
    await page.locator('a[aria-label="설정"]').click();
    await page.locator('label.switch-row:has(#setting-high-contrast)').click();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
    await expectNoAxeViolations(page, '고대비 설정');
    await page.locator('a.brand').click();
    await expect(page).toHaveURL(/#\/home$/);
    await expectNoAxeViolations(page, '고대비 홈');
  });
});
