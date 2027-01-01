/**
 * 쪽이나 연도를 넘겨 보는 목록 표의 칸 차례. 폭은 globals.css 「목록 칸 폭」 한 곳이 칸 이름으로 정한다.
 * 예전엔 브라우저가 그 쪽에 나온 글자(특히 합계의 자릿수)에 맞춰 폭을 나눠, 연도나 쪽을 넘기면 칸이 움직이고
 * 합계가 십억대인 해에는 표가 상자보다 넓어져 가로 스크롤이 생겼다(2026-12-29).
 * 표에 칸을 더하거나 빼면 여기와 CSS 폭을 같이 고친다(tests/list-cols-1229.test.ts 가 본다).
 */
export const LIST_COLS = {
  projects: ["no", "client", "date", "name", "team", "amt", "amt", "amt", "amt", "rate", "step", "step", "step", "step", "now", "go", "del"],
  payments: ["no", "name", "co", "date", "date", "amt", "date", "due", "writer", "step", "step", "step", "del"],
  cards: ["no", "kind", "cate", "cate2", "used", "co", "card", "writer", "writer", "date", "name", "amt", "memo", "del"],
  carry: ["no", "name", "date", "amt", "amt", "amt", "why", "amt", "acts"],
  partners: ["no", "name", "person", "tel", "tel", "bank", "acc", "holder", "biz", "count", "acts"],
  clients: ["no", "name", "code", "count", "acts"],
  ledger: ["no", "name", "date", "amt", "fill", "amt", "amt", "fill", "amt", "why"],
  gaps: ["no", "name", "year", "kind", "detail", "amt"],
  mismatch: ["no", "name", "amt", "amt", "amt"],
  // 결재 대기의 묶음들
  inleave: ["writer", "date", "kind", "amt", "amt", "detail", "next", "act"],
  inpay: ["no", "name", "co", "date", "date", "amt", "date", "due", "writer", "act"],
  inpro: ["no", "client", "date", "name", "date", "team", "writer", "amt", "amt", "amt", "rate", "go", "act"],
  stuckpro: ["no", "date", "name", "team", "writer", "act"],
  stuckpay: ["no", "name", "co", "date", "date", "amt", "writer", "team", "act"],
  backpay: ["no", "name", "co", "date", "date", "amt", "act", "why"],
  draftpay: ["no", "name", "co", "date", "date", "amt", "act"],
  backpro: ["no", "date", "name", "act", "why"],
  backleave: ["date", "kind", "amt", "act", "why"],
  draftpro: ["no", "client", "date", "name", "act"],
  gonepay: ["no", "name", "co", "amt", "writer", "act", "why"],
  gonepro: ["no", "date", "name", "team", "writer", "act", "why"],
  minepay: ["no", "name", "co", "date", "date", "amt", "due", "act"],
  minepro: ["no", "date", "name", "date", "act"],
  mineleave: ["date", "kind", "amt", "act", "why"],
  audit: ["at", "who", "kind", "act", "target", "detail"],
  // 내 연차의 신청 내역과 부여 내역
  myleave: ["span", "kind", "days", "days", "why", "state", "sign", "act"],
  lots: ["date", "detail", "days", "date"],
  // 전체 신청과 직원 한 명의 신청 내역, 직원별 연차, 직원 한 명의 부여 내역
  leaves: ["who", "team", "span", "kind", "days", "days", "state", "sign", "why", "act"],
  leavepeople: ["name", "team", "date", "days", "days", "days", "days", "until", "days", "days", "days", "act"],
  leavelots: ["date", "kind", "days", "date", "why", "by", "why"],
  // 사용촉진의 보낸 문서
  leavedocs: ["who", "team", "name", "sent", "got", "plan", "next", "act"],
  // 실행가·페이먼트 등록
  lines: ["pick", "cate", "cate2", "price", "few", "day", "sum", "exe", "gain", "co", "memo", "acts", "pay"],
} as const;
export type ListName = keyof typeof LIST_COLS;

/** 인쇄 때 칸째 빠지는 것(.print-drop)은 폭 정의도 함께 뺀다 */
const DROP: Partial<Record<ListName, readonly string[]>> = { projects: ["go", "del"], payments: ["del"], cards: ["del"], inpro: ["go"], draftpay: ["act"] };
/** 프로젝트 승인은 PC 화면에서 「결재 차례」 한 칸, 휴대폰과 인쇄에서 4칸이다. 폭 정의도 같이 숨긴다 */
const SWAP: Record<string, string> = { step: "step-all", now: "step-now" };

/** 표 바로 안 첫머리에 넣는다: <table className="cols-projects"><ListCols of="projects" />. skip: 그 화면에서 그리지 않는 칸.
 *  own: 결재 칸(step) 셋 가운데 보는 사람이 결재하는 칸. 승인·반려가 나란히 들게 조금 넓다(.c-own). 그 쪽에 단추가 있는지가 아니라 사람으로 정해, 쪽을 넘겨도 폭이 같다 */
export function ListCols({ of, skip = [], own = [] }: { of: ListName; skip?: readonly string[]; own?: readonly boolean[] }) {
  const firstStep = (LIST_COLS[of] as readonly string[]).indexOf("step");
  return (
    <colgroup className="list-cols">
      {LIST_COLS[of].filter((k) => !skip.includes(k)).map((k, i) => (
        <col key={i} className={[`c-${k}`, k === "step" && own[i - firstStep] ? "c-own" : "", of === "projects" ? SWAP[k] : "", DROP[of]?.includes(k) ? "print-drop" : ""].filter(Boolean).join(" ")} />
      ))}
    </colgroup>
  );
}
