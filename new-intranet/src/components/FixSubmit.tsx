"use client";
import { typedAmount, won } from "@/lib/money";
import { ConfirmButton } from "./Confirm";

/** 리저브 「금액 정정」의 저장 단추: 누르면 어느 프로젝트의 어느 해 매출이 얼마에서 얼마로 바뀌는지 보이고 확인을 받는다(12-31 사용자 결정) */
export function FixSubmit({ form, now, head, tail }: { form: string; /** 지금 금액 */ now: number; /** 프로젝트와 매출 연도 */ head: string; tail: string }) {
  const ask = () => {
    const f = document.getElementById(form) as HTMLFormElement | null;
    const next = typedAmount((f?.elements.namedItem("fix_amount") as HTMLInputElement | null)?.value ?? "");
    const gap = Number(next) - now;
    return `${head}\n${won(now)}원 → ${won(Number(next))}원 (${gap < 0 ? "-" : "+"}${won(Math.abs(gap))}원)\n${tail}\n정정하시겠습니까?`;
  };
  return <ConfirmButton message={ask} className="btn primary">금액 정정</ConfirmButton>;
}
