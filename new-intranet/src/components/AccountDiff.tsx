import { Why } from "@/components/Why";
import type { AccountMatch } from "@/lib/bankAccount";

/** 입금 계좌가 업체 등록 계좌와 다를 때의 이름 (판단은 bankAccount.matchAccount). 요청서·페이먼트 목록·결재 대기가 같은 이름을 쓴다 */
export const ACCOUNT_DIFF: Record<Exclude<AccountMatch, "same">, { label: string; title: string }> = {
  differs: { label: "등록 계좌와 다름", title: "받을 은행·계좌번호가 업체 등록 계좌와 다릅니다. 페이먼트를 열어 확인해 주세요" },
  holder: { label: "예금주 다름", title: "은행·계좌번호는 업체 등록 계좌와 같은데 예금주가 다릅니다. 페이먼트를 열어 확인해 주세요" },
};

/** 목록 금액 칸 밑의 작은 표시. 표시만 하고 승인은 막지 않는다 */
export function AccountDiff({ kind }: { kind: AccountMatch | null | undefined }) {
  if (!kind || kind === "same") return null;
  const d = ACCOUNT_DIFF[kind];
  return <Why className="sub gap" text={d.title}>{d.label}</Why>;
}
