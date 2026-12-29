/**
 * 바로 보기(FileViewer)에서 마지막으로 본 결재 지문(페이먼트 번호 → verOf(PAYMENT_BODY)). 이 창에서만 기억한다.
 * 승인 양식(FilesHold)이 자기 지문과 견준다: 증빙을 본 뒤 화면만 새로 그려지면(다른 건을 승인하면 목록 전체가 새로 온다) 승인 단추는 그사이 바뀐 새 내용의 지문을 보내,
 * 옛 증빙만 본 결재자의 승인이 서버의 견주기를 지나간다. 바로 보기를 열지 않은 건은 막지 않는다(예전처럼 서버가 화면의 지문만 본다).
 */
const seen = new Map<number, string>();
const subs = new Set<() => void>();
export const LOOK_AGAIN = "본 뒤에 내용이나 증빙이 바뀌었습니다. 「첨부」를 다시 열어 지금 증빙을 확인해 주세요. 그래도 이 안내가 표시되면 화면을 새로 불러와 주세요.";
export const viewed = {
  note(num: number, ver: string) {
    if (seen.get(num) === ver) return;
    seen.set(num, ver);
    subs.forEach((f) => f());
  },
  /** 승인 양식의 지문 ver 가 마지막으로 본 것과 다르면 막는 말, 아니면 "" */
  block: (num?: number, ver?: string) => {
    const was = num === undefined ? undefined : seen.get(num);
    return was === undefined || was === ver ? "" : LOOK_AGAIN;
  },
  on(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
};
