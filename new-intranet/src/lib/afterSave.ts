import { withMsg } from "./form";

/**
 * 저장한 뒤 이어서 할 일. 저장마다 글과 갈 곳을 따로 적어, 등록 → 견적 → 실행가 사이를 매번 목록에서 다시 찾았다.
 * 주소에는 정해 둔 종류와 번호만 싣고(next=quote-123) 단추의 글과 주소는 여기 표에서 찾는다: 주소로 아무 단추나 띄울 수 없게.
 * 단추는 안내 줄에 나온다(components/Flash). 권한은 옮겨 간 화면이 다시 본다.
 */
const NEXT = {
  quote: { label: "견적서 입력", href: (id: number) => `/projects/${id}/quotation` },
  lines: { label: "실행가 입력", href: (id: number) => `/projects/${id}/lines` },
  account: { label: "계좌 입력", href: (id: number) => `/partners?edit=${id}&at=bank` },
  /** id: 견적 항목 번호(payments/newRequest.nextToRequest 가 고른다) */
  more: { label: "다음 항목 올리기", href: (id: number) => `/payments/request?line=${id}` },
} as const;
export type NextKind = keyof typeof NEXT;

/** 안내와, 있으면 다음에 할 일을 붙인 주소 */
export const afterSave = (back: string, msg: string, next?: { kind: NextKind; id: number }) =>
  withMsg(back, msg) + (next ? `&next=${next.kind}-${next.id}` : "");

/** 주소의 next 를 단추로. 모르는 종류나 번호면 없다 */
export function nextOf(v: string | undefined): { label: string; href: string } | null {
  const m = /^([a-z]+)-([1-9]\d{0,8})$/.exec(v ?? "");
  if (!m || !Object.hasOwn(NEXT, m[1])) return null;
  const n = NEXT[m[1] as NextKind];
  return { label: n.label, href: n.href(Number(m[2])) };
}
