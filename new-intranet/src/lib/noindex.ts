/**
 * 검색 엔진 막기(다른 분야 S-06, 사용자 결정 12-17 「검색엔진만 막기」): 이 회사 인트라넷은 어떤 화면도 검색 결과에 나오면 안 된다.
 * 값은 이 한 곳. 웹(next.config.ts 응답 머리글·src/app/robots.ts)과 예전 서버 업로드 통로(scripts/sync-upload.ts)가 함께 쓴다.
 * 새 응답 길이 생겨도 next.config.ts 의 머리글이 모든 주소(/:path*)에 붙으므로 따로 챙길 것이 없다(tests/noindex.test.ts).
 */
export const NOINDEX = "noindex, nofollow, noarchive, nosnippet";
