/**
 * 견적서 화면의 두 표(위 입력 표·아래 목록 표)가 함께 쓰는 칸 폭(균형-15).
 * 예전엔 두 표가 칸 폭을 따로 정해(단가 150px/60px, 시작점 204px/193px) 같은 이름의 세로선이 하나도 맞지 않았다.
 * 입력 표에는 「상태」 칸이 없어 비고가 비고+상태 폭을 쓴다: 그래야 두 표의 오른쪽 끝이 함께 상자 끝에 닿는다(12-24 사용자 지적, 짧은 표가 오른쪽이 비면 더 어색하다).
 * 상태 칸은 인쇄 때 빠지므로(print-drop) 그 칸 폭도 함께 빠진다.
 */
export const QUOTE_COLS = [
  { k: "cate1", w: 18 },
  { k: "cate2", w: 22 },
  { k: "price", w: 10 },
  { k: "qty", w: 7 },
  { k: "day", w: 6 },
  { k: "expect", w: 11 },
  { k: "remark", w: 16 },
  { k: "status", w: 10 },
] as const;

export function QuoteCols({ entry = false }: { entry?: boolean }) {
  const cols = entry ? QUOTE_COLS.filter((c) => c.k !== "status") : QUOTE_COLS;
  const statusW = QUOTE_COLS.find((c) => c.k === "status")!.w;
  return (
    <colgroup>
      {cols.map((c) => (
        <col key={c.k} className={c.k === "status" ? "print-drop" : undefined} style={{ width: `${entry && c.k === "remark" ? c.w + statusW : c.w}%` }} />
      ))}
    </colgroup>
  );
}
