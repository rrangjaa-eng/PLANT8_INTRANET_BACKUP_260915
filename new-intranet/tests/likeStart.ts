/**
 * 시험이 만든 자료를 LIKE 로 고를 때, 이름을 글자 그대로 찾게 한다. LIKE 에서 _ 는 「아무 글자 하나」라, 그대로 쓰면 '__r%' 가 셋째 글자가 r 인 남의 자료까지 지운다.
 * DELETE 에 LIKE 를 쓰면 늘 이것을 거친다(tests/test-cleanup.test.ts 가 본다).
 */
export const likeText = (s: string) => s.replace(/[\\%_]/g, "\\$&");
/** 이 글자로 시작하는 것 */
export const likeStart = (s: string) => `${likeText(s)}%`;
