/**
 * 완료 안내(연두색)를 얼마나 보일지 정하는 한 곳. 화면 위 안내(DoneNote)·실행가 화면 아래 자리(RowToasts)·팝업이 넘긴 안내(Pop)가 함께 쓴다.
 * 재는 일(가려 있거나 읽는 중이면 멈춤)은 components/useNoticeLife 가 한다.
 *
 * 모든 문장이 아래의 「시킨 대로 됐다는 말」일 때만 스스로 사라진다. 모르는 문장이 하나라도 있으면 남긴다:
 * 거꾸로 「놓치면 안 되는 말」을 골라내면, 새로 쓴 안내나 빠뜨린 말투(「눌러야 결재가 시작됩니다」)가 말없이 사라진다.
 */
const PLAIN = [
  /(했|됐|되었|바꿨|지웠|뺐|더했|보냈|되돌렸|풀었|열었|닫았|끝났|풀렸|늘었|줄었)습니다$/,
  /(적용됩|보입|빠집|나옵|진행합|보게 됩)니다$/,
  /^이미 .*(입|있습)니다$/,
  /(내용이 없|아래에 있|다시 로그인할 수 있)습니다$/,
  /그대로입니다$/,
  /^담당자가 고쳐 다시 승인요청합니다$/,
  /^(번호|지급예정일)$/,
];
/** 위의 말투로 끝나도 더 할 일이 있거나, 하지 못했거나, 다른 사람 때문에 달라졌거나, 시키지 않은 것까지 바뀐 말 */
const NOT_PLAIN = /그사이|예전|못|않|없는|없어|다만|아직|실패|오류|[가-힣]야 |일부|이월 표시/;

/** 이름(「」·[]·괄호 안)과 날짜는 사람이 적은 글이라 빼고 문장만 본다 */
function sentences(text: string): string[] {
  let s = text.replace(/「[^」]*」|\[[^\]]*\]/g, "").replace(/:?\s*\d{4}\.\d{1,2}\.\d{1,2}/g, "");
  for (let was = ""; was !== s; ) s = (was = s).replace(/\([^()]*\)/g, "");
  return s.split(".").map((x) => x.trim()).filter(Boolean);
}

/** 몇 ms 보일까. 짧은 안내는 6초, 길면 읽을 수 있게 더 오래. 사람이 닫을 때까지 남길 안내는 null */
export function noticeMs(text: string): number | null {
  const plain = sentences(text).every((s) => !NOT_PLAIN.test(s) && PLAIN.some((p) => p.test(s)));
  return plain ? Math.max(6000, 3000 + text.length * 120) : null;
}
