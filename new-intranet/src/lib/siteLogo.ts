/** 화면·인쇄물에 보일 회사 로고. 업로드한 것이 없으면 기본 로고(src/assets/logo.png) */
import basic from "@/assets/logo.png";
import basicLight from "@/assets/logo-light.png";
import { readLogoKey } from "./logoRules";
import type { Settings } from "./settingsRules";

/** light: 진한 바탕(왼쪽 메뉴 위)에 놓는 밝은 로고의 주소. name: 이미지를 불러오지 못했을 때 대신 보이고 화면 읽기가 읽는 이름 */
export type Logo = { src: string; light: string; width: number; height: number; name: string };
export const BASIC_LOGO = basic.src, BASIC_LIGHT = basicLight.src;
/** 밝은 로고를 만드는 법(repo/logoLight.ts)의 차례 번호 */
const LIGHT_VER = 3;
export function logoOf(st: Pick<Settings, "logo" | "siteName">): Logo {
  const k = readLogoKey(st.logo);
  // v 가 바뀌면 다른 주소라, 오래 보관해 둔 예전 로고가 보이지 않는다(app/logo/route.ts)
  return k ? { src: `/logo?v=${k.hash}`, light: `/logo?v=${k.hash}&on=dark&m=${LIGHT_VER}`, width: k.w, height: k.h, name: st.siteName } : { src: basic.src, light: basicLight.src, width: basic.width, height: basic.height, name: st.siteName };
}
