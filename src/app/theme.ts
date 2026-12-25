import type { Settings } from '../domain/types';

/** 설정(테마·글자 크기·모션 줄이기)을 문서 루트에 반영한다. */
export function applyDocumentSettings(settings: Settings): void {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.fontSize = settings.fontSize;
  root.dataset.reducedMotion = settings.reducedMotion ? 'true' : 'false';
  root.dataset.contrast = settings.highContrast ? 'high' : 'normal';
  const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.content = settings.highContrast ? '#000000' : settings.theme === 'dark' ? '#1b241e' : '#2f3d2f';
  }
}
