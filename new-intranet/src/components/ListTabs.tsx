import Link from "next/link";
import { qs } from "@/lib/form";
import { SegTabs } from "./SegTabs";
import { LinkWait } from "./LinkWait";

export type ListView = "all" | "mine" | "turn";

/**
 * 목록 위의 「전체 / 내 것 / 내 차례」. 연도는 보던 대로 두고 나머지 검색 조건은 비운다(조건이 남아 「내 것」이 비어 보이지 않게).
 * 「내 차례」(view=turn)는 결재 대기 화면처럼 모든 해에서 찾는다: 해가 바뀌어도 지난 해에 올라온 건이 빠지지 않게.
 * mine: 「내 것」을 나타내는 검색 조건. turn: 이 목록에 내 차례가 있을 수 있는 사람만 「내 차례」를 보인다.
 */
export function ListTabs({ base, view, year, mine, turn = false }: { base: string; view: ListView; year: Record<string, string | undefined>; mine: Record<string, string>; turn?: boolean }) {
  const tab = (v: ListView, label: string, params: Record<string, string | undefined>) => (
    <Link href={base + qs(params)} aria-current={view === v ? "page" : undefined}>{label}<LinkWait /></Link>
  );
  return (
    <SegTabs>
      {tab("all", "전체", year)}
      {tab("mine", "내 것", { ...year, ...mine })}
      {turn && tab("turn", "내 차례", { view: "turn" })}
    </SegTabs>
  );
}
