/**
 * PC 화면의 배율: globals.css 의 --big(breakpoints.ts pcZoom·pcZoomWide, 「크게 보기」는 한 단계 더). 휴대폰과 좁은 창은 1.
 * 배율이 걸린 것의 자리를 스크립트로 적을 때 쓴다: getBoundingClientRect·innerWidth·마우스 자리는 화면 좌표, offsetWidth 와 적는 top·left 는 배율 전 좌표다.
 */
export const pageZoom = () => Number(getComputedStyle(document.documentElement).getPropertyValue("--big")) || 1;
