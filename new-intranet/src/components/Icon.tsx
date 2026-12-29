import { ICON } from "@/lib/icons";

/** 메뉴 그림. 그리는 방법(선 굵기·끝 모양)은 globals.css 의 .icon 한 곳이고, 크기만 놓인 자리가 정한다 */
export function Icon({ of }: { of: keyof typeof ICON }) {
  return <svg className="icon" viewBox="0 0 20 20" aria-hidden="true"><path d={ICON[of]} /></svg>;
}
