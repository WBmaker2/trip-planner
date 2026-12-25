export const ROUTES = ['home', 'input', 'candidates', 'plan', 'print', 'settings'] as const;
export type RouteName = (typeof ROUTES)[number];

export type Route = {
  name: RouteName;
  hash: string;
};

export function parseRoute(hash: string = window.location.hash): Route {
  const cleaned = hash.replace(/^#\/?/, '').split('?')[0].trim().toLowerCase();
  const name = (ROUTES as readonly string[]).includes(cleaned) ? (cleaned as RouteName) : 'home';
  return { name, hash: `#/${name}` };
}

export function routeHref(name: RouteName): string {
  return `#/${name}`;
}

/**
 * 해시 라우터. 같은 경로로 다시 이동하면 hashchange가 발생하지 않으므로
 * 직접 hashchange 이벤트를 보내 화면을 다시 그린다.
 */
export function navigateTo(name: RouteName): void {
  const target = `#/${name}`;
  if (window.location.hash === target) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = target;
}

export function routeTitle(name: RouteName): string {
  switch (name) {
    case 'input':
      return '여행 조건 입력';
    case 'candidates':
      return '추천 후보 3개';
    case 'plan':
      return '일정 상세';
    case 'print':
      return '인쇄 계획서';
    case 'settings':
      return '설정';
    default:
      return '모둠 여행 플래너';
  }
}
