/** 실행가·페이먼트 등록 화면의 견적 항목 한 줄로 바로 가는 주소와, 그 줄에 붙는 id. 링크와 표가 이 한 곳을 쓴다 */
export const lineAnchor = (num: number) => `line-${num}`;
export const lineHref = (proNum: number, num: number) => `/projects/${proNum}/lines#${lineAnchor(num)}`;
