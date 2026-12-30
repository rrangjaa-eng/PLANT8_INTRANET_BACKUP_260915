/** 화면·인쇄물에 보일 회사 로고. 업로드한 것이 없으면 기본 로고(src/assets/logo.png) */
import basic from "@/assets/logo.png";
import { readLogoKey } from "./logoRules";
import type { Settings } from "./settingsRules";

/** name: 이미지를 불러오지 못했을 때 대신 보이고 화면 읽기가 읽는 이름 */
export type Logo = { src: string; width: number; height: number; name: string };
export const BASIC_LOGO = basic.src;
export function logoOf(st: Pick<Settings, "logo" | "siteName">): Logo {
  const k = readLogoKey(st.logo);
  // v 가 바뀌면 다른 주소라, 오래 보관해 둔 예전 로고가 보이지 않는다(app/logo/route.ts)
  return k ? { src: `/logo?v=${k.hash}`, width: k.w, height: k.h, name: st.siteName } : { src: basic.src, width: basic.width, height: basic.height, name: st.siteName };
}
